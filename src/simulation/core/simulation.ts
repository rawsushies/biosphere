import {
  EVENT_LOG_CAPACITY, HISTORY_CAPACITY, Kind, KIND_NAMES, SAVE_FORMAT_VERSION, SPATIAL_CELL,
  STATS_BASE_INTERVAL, TICKS_PER_DAY, TICKS_PER_YEAR,
} from './constants';
import { Hasher } from './math';
import { Rng } from './rng';
import {
  DEFAULT_LAB, DeathCause, type CounterState, type EnergyLedger, type EnvEvent, type EnvironmentState,
  type Intervention, type InterventionRecord, type LabParams, type LogCategory, type LogEntry, type Organism,
  type SimSnapshot, type StatsSample, type WorldConfig,
} from './types';
import { generateEnvironment, updateClimate, updateSoil, cellIndex } from '../environment/world';
import { climateModifiers, updateEvents } from '../events/events';
import { SpatialGrid } from '../spatial/grid';
import { SpeciesRegistry } from '../evolution/species';
import { express, normalizeGenome } from '../evolution/genome';
import { seedInitialPopulation } from '../organisms/factory';
import { updateProducers } from '../ecology/producers';
import { updateAnimals } from '../behavior/animals';
import { collectSample } from '../ecology/census';
import { applyIntervention } from './interventions';

const emptyCounters = (): CounterState => ({
  births: [0, 0, 0],
  deaths: [0, 0, 0],
  ageAtDeathSum: [0, 0, 0],
  deathCauses: new Array(13).fill(0),
  totalBirths: [0, 0, 0],
  totalDeaths: [0, 0, 0],
  peakPopulation: [0, 0, 0],
  lastSampleTick: 0,
  recentPeak: [0, 0, 0],
  bottleneckFlag: [0, 0, 0],
});

/**
 * The deterministic simulation engine. Owns all simulation state.
 *
 * Update order per tick (see SIMULATION_RULES.md §2):
 *  1. Apply interventions queued for this tick (recorded with tick + seq).
 *  2. Events: natural spawning, direct effects (fire, disease), retirement.
 *  3. Climate (daily): water level, water cells, temperature, sunlight,
 *     moisture, biomes.
 *  4. Spatial index rebuild for animals.
 *  5. Producers: photosynthesis, respiration, ageing, seeding, death.
 *  6. Animals (ascending id order): sense → decide → act → physiology.
 *  7. Commit births, compact dead organisms.
 *  8. Soil: decomposition, nutrient return, weathering, water evaporation.
 *  9. Species census (daily) and statistics sampling.
 * 10. tick += 1
 */
export class Simulation {
  config: WorldConfig;
  lab: LabParams;
  tick = 0;
  rng: Rng;
  env: EnvironmentState;
  organisms: Organism[] = [];
  byId = new Map<number, Organism>();
  /** cell index → plant organism id (0 = empty). One producer per cell. */
  plantAt: Int32Array;
  species = new SpeciesRegistry();
  activeEvents: EnvEvent[] = [];
  eventHistory: EnvEvent[] = [];
  log: LogEntry[] = [];
  history: StatsSample[] = [];
  statsInterval = STATS_BASE_INTERVAL;
  interventions: InterventionRecord[] = [];
  ledger: EnergyLedger = { photosynthesis: 0, respiration: 0, decomposition: 0, introduced: 0, removed: 0 };
  counters: CounterState = emptyCounters();
  nextOrganismId = 1;
  nextEventId = 1;
  interventionSeq = 0;
  animalCount = 0;
  /** Commands waiting for the next tick boundary (not part of saved state). */
  private pending: Intervention[] = [];
  /** Commands scheduled for exact ticks (replay). */
  private scheduled: InterventionRecord[] = [];
  newborns: Organism[] = [];

  // Spatial index of living animals (rebuilt each tick).
  grid: SpatialGrid;
  animalList: Organism[] = [];
  private ax = new Float32Array(1024);
  private az = new Float32Array(1024);

  constructor(config: WorldConfig, opts: { skipSeeding?: boolean } = {}) {
    this.config = { ...config };
    this.lab = { ...DEFAULT_LAB };
    this.rng = Rng.fromSeed(`sim:${config.seed}`);
    this.env = generateEnvironment(this.config);
    this.plantAt = new Int32Array(config.size * config.size);
    this.grid = new SpatialGrid(config.size, SPATIAL_CELL);
    updateClimate(this.env, this.config, this.lab, climateModifiers([], 0), 0, 1);
    if (!opts.skipSeeding) {
      seedInitialPopulation(this);
      this.species.census(this.organisms);
      this.addLog('system', `World "${config.name}" created from seed "${config.seed}"`);
      this.rebuildSpatial();
      this.sample();
    }
  }

  // ------------------------------------------------------------------ time
  step(): void {
    // 1. Interventions
    while (this.scheduled.length && this.scheduled[0].tick <= this.tick) {
      const rec = this.scheduled.shift()!;
      this.applyCommand(rec.command);
    }
    if (this.pending.length) {
      const cmds = this.pending;
      this.pending = [];
      for (const c of cmds) this.applyCommand(c);
    }
    // 2. Events
    this.rebuildSpatial();
    updateEvents(this);
    // 3. Climate (daily)
    if (this.tick % TICKS_PER_DAY === 0) this.refreshClimate(0.25);
    // 4–5. Producers
    updateProducers(this);
    // 6. Animals
    this.rebuildSpatial();
    updateAnimals(this);
    // 7. Births and compaction
    this.commitBirths();
    this.compact();
    // 8. Soil
    this.ledger.decomposition += updateSoil(this.env, this.lab);
    // 9. Census & stats
    this.tick++;
    if (this.tick % TICKS_PER_DAY === 0) this.dailyCensus();
    if (this.tick - this.counters.lastSampleTick >= this.statsInterval) this.sample();
  }

  run(ticks: number): void {
    for (let i = 0; i < ticks; i++) this.step();
  }

  refreshClimate(relax: number): void {
    updateClimate(this.env, this.config, this.lab, climateModifiers(this.activeEvents, this.tick), this.tick, relax);
  }

  // -------------------------------------------------------------- commands
  /** Queue a user intervention for the next tick boundary. */
  enqueue(cmd: Intervention): void {
    this.pending.push(cmd);
  }

  /** Schedule recorded interventions for deterministic replay. */
  schedule(records: InterventionRecord[]): void {
    this.scheduled = [...records].sort((a, b) => a.tick - b.tick || a.seq - b.seq);
  }

  get pendingCount(): number {
    return this.pending.length + this.scheduled.length;
  }

  private applyCommand(cmd: Intervention): void {
    const rec: InterventionRecord = { tick: this.tick, seq: this.interventionSeq++, command: cmd };
    this.interventions.push(rec);
    const summary = applyIntervention(this, cmd);
    this.addLog('intervention', summary);
  }

  // ------------------------------------------------------------- organisms
  /** Register a new organism (already constructed) and its species membership. */
  register(o: Organism): void {
    this.organisms.push(o);
    this.byId.set(o.id, o);
    this.species.addMember(o.speciesId);
    if (o.kind === Kind.Plant) this.plantAt[cellIndex(this.env, o.x, o.z)] = o.id;
    else this.animalCount++;
  }

  /**
   * Kill an organism. Unless `bodyHandled` is set, its remaining energy and
   * body structure are deposited as detritus in its cell.
   */
  kill(o: Organism, cause: DeathCause, bodyHandled = false): void {
    if (!o.alive) return;
    o.alive = false;
    o.deathCause = cause;
    const cell = cellIndex(this.env, o.x, o.z);
    if (!bodyHandled) {
      this.env.detritus[cell] += Math.max(0, o.energy) + o.ph.structure;
    }
    o.energy = 0;
    if (o.kind === Kind.Plant) {
      if (this.plantAt[cell] === o.id) this.plantAt[cell] = 0;
    } else this.animalCount--;
    const k = o.kind;
    this.counters.deaths[k]++;
    this.counters.totalDeaths[k]++;
    this.counters.ageAtDeathSum[k] += o.age;
    this.counters.deathCauses[cause]++;
    if (this.species.removeMember(o.speciesId, this.tick)) {
      const s = this.species.get(o.speciesId)!;
      const years = ((this.tick - s.originTick) / TICKS_PER_YEAR).toFixed(1);
      this.addLog('extinction', `${s.name} (${KIND_NAMES[s.kind]}) went extinct after ${years} yr; last cause: ${causeName(cause)}`, s.id);
    }
  }

  /** Remove an organism from the world entirely (energy leaves the system). */
  remove(o: Organism): void {
    if (!o.alive) return;
    this.ledger.removed += Math.max(0, o.energy) + o.ph.structure;
    this.kill(o, DeathCause.Culled, true);
  }

  private commitBirths(): void {
    if (!this.newborns.length) return;
    for (const o of this.newborns) {
      this.register(o);
      this.counters.births[o.kind]++;
      this.counters.totalBirths[o.kind]++;
    }
    this.newborns.length = 0;
  }

  private compact(): void {
    let w = 0;
    const arr = this.organisms;
    for (let r = 0; r < arr.length; r++) {
      const o = arr[r];
      if (o.alive) arr[w++] = o;
      else this.byId.delete(o.id);
    }
    arr.length = w;
  }

  rebuildSpatial(): void {
    const list = this.animalList;
    list.length = 0;
    for (const o of this.organisms) if (o.alive && o.kind !== Kind.Plant) list.push(o);
    if (this.ax.length < list.length) {
      this.ax = new Float32Array(list.length * 2);
      this.az = new Float32Array(list.length * 2);
    }
    for (let i = 0; i < list.length; i++) {
      this.ax[i] = list[i].x;
      this.az[i] = list[i].z;
    }
    this.grid.rebuild(list.length, this.ax, this.az);
  }

  /** Visit living animals within radius r of (x,z), in deterministic order. */
  forEachAnimalNear(x: number, z: number, r: number, visit: (o: Organism, d2: number) => boolean | void): void {
    const r2 = r * r;
    const list = this.animalList;
    this.grid.query(x, z, r, (idx) => {
      const o = list[idx];
      if (!o.alive) return;
      const dx = o.x - x, dz = o.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= r2) return visit(o, d2);
    });
  }

  // ---------------------------------------------------------------- census
  private dailyCensus(): void {
    this.species.census(this.organisms);
    // Speciation test every 10 days.
    if (this.tick % (TICKS_PER_DAY * 10) === 0) {
      for (const sp of this.species.detectSplits(this.organisms, this.tick, this.rng)) {
        const parent = this.species.get(sp.parentId);
        this.addLog('speciation', `${sp.name} (${KIND_NAMES[sp.kind]}, ${sp.population} individuals) diverged from ${parent?.name ?? 'unknown'}`, sp.id);
      }
    }
    // Adaptive radiation: ≥3 daughter species founded within the last year.
    if (this.tick % (TICKS_PER_DAY * 10) === 0) {
      const counts = new Map<number, number>();
      for (const s of this.species.records.values()) {
        if (s.parentId && s.originTick > this.tick - TICKS_PER_YEAR) counts.set(s.parentId, (counts.get(s.parentId) ?? 0) + 1);
      }
      for (const [pid, c] of counts) {
        if (c < 3) continue;
        const recent = this.log.some((l) => l.category === 'radiation' && l.speciesId === pid && l.tick > this.tick - TICKS_PER_YEAR);
        if (recent) continue;
        const p = this.species.get(pid);
        if (p) this.addLog('radiation', `Adaptive radiation: ${c} daughter species of ${p.name} arose within one year`, pid);
      }
    }
    this.species.prune();
  }

  sample(): void {
    const s = collectSample(this);
    this.history.push(s);
    this.counters.lastSampleTick = this.tick;
    if (this.history.length > HISTORY_CAPACITY) {
      // Downsample: merge adjacent pairs so counters remain exact sums.
      const merged: StatsSample[] = [];
      for (let i = 0; i + 1 < this.history.length; i += 2) merged.push(mergeSamples(this.history[i], this.history[i + 1]));
      if (this.history.length % 2 === 1) merged.push(this.history[this.history.length - 1]);
      this.history = merged;
      this.statsInterval *= 2;
    }
    // Bottleneck detection per kind.
    for (const k of [Kind.Plant, Kind.Herbivore, Kind.Predator]) {
      const pop = s.kinds[k].population;
      this.counters.recentPeak[k] = Math.max(pop, this.counters.recentPeak[k] * 0.997);
      const peak = this.counters.recentPeak[k];
      if (pop > this.counters.peakPopulation[k]) this.counters.peakPopulation[k] = pop;
      if (!this.counters.bottleneckFlag[k] && peak >= 20 && pop > 0 && pop < peak * 0.25) {
        this.counters.bottleneckFlag[k] = 1;
        this.addLog('bottleneck', `${KIND_NAMES[k]} population bottleneck: ${pop} individuals (recent peak ${Math.round(peak)})`);
      } else if (this.counters.bottleneckFlag[k] && pop > peak * 0.5) {
        this.counters.bottleneckFlag[k] = 0;
      }
    }
  }

  addLog(category: LogCategory, message: string, speciesId?: number): void {
    this.log.push({ tick: this.tick, category, message, speciesId });
    if (this.log.length > EVENT_LOG_CAPACITY) this.log.splice(0, this.log.length - EVENT_LOG_CAPACITY);
  }

  // ---------------------------------------------------------- accounting
  /** Total energy stored in living organisms plus detritus. */
  totalEnergy(): number {
    let e = 0;
    for (const o of this.organisms) if (o.alive) e += o.energy + o.ph.structure;
    for (const o of this.newborns) e += o.energy + o.ph.structure;
    const det = this.env.detritus;
    for (let i = 0; i < det.length; i++) e += det[i];
    return e;
  }

  // ---------------------------------------------------------- snapshots
  snapshot(): SimSnapshot {
    return {
      version: SAVE_FORMAT_VERSION,
      config: { ...this.config },
      tick: this.tick,
      rng: this.rng.getState(),
      nextOrganismId: this.nextOrganismId,
      nextSpeciesId: this.species.nextId,
      nextEventId: this.nextEventId,
      interventionSeq: this.interventionSeq,
      lab: { ...this.lab },
      env: {
        elevation: this.env.elevation.slice(),
        baseFertility: this.env.baseFertility.slice(),
        river: this.env.river.slice(),
        moisture: this.env.moisture.slice(),
        nutrients: this.env.nutrients.slice(),
        detritus: this.env.detritus.slice(),
        waterBoost: this.env.waterBoost.slice(),
        temperature: this.env.temperature.slice(),
        sunlight: this.env.sunlight.slice(),
        waterDist: this.env.waterDist.slice(),
        isWater: this.env.isWater.slice(),
        biome: this.env.biome.slice(),
        waterLevel: this.env.waterLevel,
        rainfactor: this.env.rainfactor,
      },
      organisms: this.organisms.filter((o) => o.alive).map((o) => {
        const { ph: _ph, genome, ...rest } = o;
        return { ...rest, genome: Array.from(genome) };
      }),
      species: [...this.species.records.values()].map((s) => ({ ...s, centroid: Array.from(s.centroid) })),
      activeEvents: this.activeEvents.map((e) => ({ ...e })),
      eventHistory: this.eventHistory.map((e) => ({ ...e })),
      log: this.log.map((l) => ({ ...l })),
      history: structuredClone(this.history),
      statsInterval: this.statsInterval,
      interventions: structuredClone(this.interventions),
      ledger: { ...this.ledger },
      counters: structuredClone(this.counters),
    };
  }

  static fromSnapshot(s: SimSnapshot): Simulation {
    const sim = new Simulation(s.config, { skipSeeding: true });
    sim.tick = s.tick;
    sim.rng.setState(s.rng);
    sim.nextOrganismId = s.nextOrganismId;
    sim.species.nextId = s.nextSpeciesId;
    sim.nextEventId = s.nextEventId;
    sim.interventionSeq = s.interventionSeq;
    sim.lab = { ...DEFAULT_LAB, ...s.lab };
    sim.env.elevation.set(s.env.elevation);
    sim.env.baseFertility.set(s.env.baseFertility);
    sim.env.river.set(s.env.river);
    sim.env.moisture.set(s.env.moisture);
    sim.env.nutrients.set(s.env.nutrients);
    sim.env.detritus.set(s.env.detritus);
    sim.env.waterBoost.set(s.env.waterBoost);
    const N = sim.env.size * sim.env.size;
    const hasDerived = s.env.temperature.length === N;
    if (hasDerived) {
      sim.env.temperature.set(s.env.temperature);
      sim.env.sunlight.set(s.env.sunlight);
      sim.env.waterDist.set(s.env.waterDist);
      sim.env.isWater.set(s.env.isWater);
      sim.env.biome.set(s.env.biome);
      sim.env.waterLevel = s.env.waterLevel;
      sim.env.rainfactor = s.env.rainfactor;
    }
    for (const sp of s.species) {
      sim.species.records.set(sp.id, { ...sp, centroid: normalizeGenome(sp.centroid) });
    }
    for (const so of s.organisms) {
      const genome = normalizeGenome(so.genome);
      const o: Organism = { ...so, busy: so.busy ?? 0, genome, ph: express(genome, so.kind) };
      sim.organisms.push(o);
      sim.byId.set(o.id, o);
      if (o.kind === Kind.Plant) sim.plantAt[cellIndex(sim.env, o.x, o.z)] = o.id;
      else sim.animalCount++;
    }
    sim.activeEvents = s.activeEvents.map((e) => ({ ...e }));
    sim.eventHistory = s.eventHistory.map((e) => ({ ...e }));
    sim.log = s.log.map((l) => ({ ...l }));
    sim.history = structuredClone(s.history);
    sim.statsInterval = s.statsInterval;
    sim.interventions = structuredClone(s.interventions);
    sim.ledger = { ...s.ledger };
    sim.counters = structuredClone(s.counters);
    // Migrated saves without derived climate fields: recompute (moisture kept).
    if (!hasDerived) sim.refreshClimate(0);
    return sim;
  }

  /** Deterministic fingerprint of all state that influences the future. */
  hash(): string {
    const h = new Hasher();
    h.num(this.tick).arr(this.rng.getState()).num(this.nextOrganismId).num(this.species.nextId);
    for (const k of Object.keys(this.lab).sort()) h.num(this.lab[k as keyof LabParams]);
    h.arr(this.env.moisture).arr(this.env.temperature).arr(this.env.isWater).arr(this.env.nutrients).arr(this.env.detritus).arr(this.env.waterBoost);
    for (const o of this.organisms) {
      if (!o.alive) continue;
      h.num(o.id).num(o.kind).num(o.speciesId).num(o.x).num(o.z).num(o.energy).num(o.health)
        .num(o.hydration).num(o.age).num(o.cooldown).num(o.busy).num(o.heading).num(o.action).num(o.targetId).arr(o.genome);
    }
    for (const s of this.species.records.values()) h.num(s.id).num(s.population).num(s.extinctTick).arr(s.centroid);
    for (const e of this.activeEvents) h.num(e.id).num(e.endTick).num(e.intensity);
    return h.digest();
  }
}

export function causeName(c: DeathCause): string {
  return ['none', 'starvation', 'dehydration', 'old age', 'predation', 'heat stress', 'cold stress', 'grazing', 'drowning', 'fire', 'disease', 'injury', 'culling'][c] ?? 'unknown';
}

/** Merge two consecutive samples into one covering both intervals. */
export function mergeSamples(a: StatsSample, b: StatsSample): StatsSample {
  return {
    ...b,
    interval: a.interval + b.interval,
    kinds: b.kinds.map((kb, k) => {
      const ka = a.kinds[k];
      const deaths = ka.deaths + kb.deaths;
      const ageSumA = Number.isFinite(ka.meanAgeAtDeath) ? ka.meanAgeAtDeath * ka.deaths : 0;
      const ageSumB = Number.isFinite(kb.meanAgeAtDeath) ? kb.meanAgeAtDeath * kb.deaths : 0;
      return {
        ...kb,
        births: ka.births + kb.births,
        deaths,
        meanAgeAtDeath: deaths > 0 ? (ageSumA + ageSumB) / deaths : NaN,
      };
    }),
    deathCauses: b.deathCauses.map((v, i) => v + a.deathCauses[i]),
  };
}
