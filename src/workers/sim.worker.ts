/// <reference lib="webworker" />
import { Simulation } from '../simulation/core/simulation';
import { Kind, TICKS_PER_DAY } from '../simulation/core/constants';
import type { InterventionRecord, SimSnapshot, WorldConfig } from '../simulation/core/types';
import { traitVector } from '../simulation/evolution/genome';
import { sanitizeIntervention } from '../simulation/core/interventions';
import { validateSnapshot } from '../persistence/saveFormat';
import {
  BASE_TPS, ORG_STRIDE, O, type CellInfo, type EnvFrame, type FromWorker, type OrganismDetail, type SpeciesSummary,
  type StatsPayload, type ToWorker,
} from './protocol';

/**
 * Simulation host. Runs the deterministic engine off the UI thread, at a
 * target tick rate (BASE_TPS × speed). Each slice runs as many ticks as the
 * schedule calls for within a 30 ms budget; if the engine cannot keep up,
 * the backlog is dropped (graceful degradation) and the measured rate is
 * reported, so the UI never blocks and outcomes stay frame-rate independent.
 */
const ctx = self as unknown as DedicatedWorkerGlobalScope;

let sim: Simulation | null = null;
let running = false;
let speed = 1;
let selectedId: number | null = null;
let lastFrame = 0;
let lastStats = 0;
let lastStatus = 0;
let sentHistoryLen = 0;
let sentStatsInterval = 0;
let envDirty = true;
let lastEnvDay = -1;
let tickDebt = 0;
let lastSlice = 0;
let tpsWindow: { t: number; ticks: number; ms: number }[] = [];
let replayTarget = -1;
let buffer = new Float32Array(1024 * ORG_STRIDE);
let density = new Uint16Array(0);

function post(msg: FromWorker, transfer: Transferable[] = []): void {
  ctx.postMessage(msg, transfer);
}

function fail(e: unknown): void {
  post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
}

function announce(): void {
  if (!sim) return;
  sentHistoryLen = 0;
  envDirty = true;
  post({
    type: 'ready',
    config: sim.config,
    tick: sim.tick,
    world: {
      size: sim.env.size,
      elevation: sim.env.elevation.slice(),
      river: sim.env.river.slice(),
      baseFertility: sim.env.baseFertility.slice(),
    },
  });
  sendFrame(true);
  sendStats();
  sendStatus();
}

function sendFrame(force = false): void {
  if (!sim) return;
  const now = performance.now();
  if (!force && now - lastFrame < 33) return;
  lastFrame = now;
  const orgs = sim.organisms;
  const need = orgs.length * ORG_STRIDE;
  if (buffer.length < need) buffer = new Float32Array(need * 1.5);
  const cols = Math.ceil(sim.env.size / 2);
  if (density.length !== cols * cols) density = new Uint16Array(cols * cols);
  density.fill(0);
  let c = 0;
  for (const o of orgs) {
    if (!o.alive) continue;
    const b = c * ORG_STRIDE;
    buffer[b + O.id] = o.id;
    buffer[b + O.kind] = o.kind;
    buffer[b + O.x] = o.x;
    buffer[b + O.z] = o.z;
    buffer[b + O.heading] = o.heading;
    buffer[b + O.size] = o.kind === Kind.Plant ? Math.sqrt(o.energy / o.ph.maxEnergy) * o.ph.size : o.ph.size;
    buffer[b + O.hue] = o.ph.hue;
    buffer[b + O.pattern] = o.ph.pattern;
    buffer[b + O.camouflage] = o.kind === Kind.Plant ? o.ph.defense : o.ph.camouflage;
    buffer[b + O.aggression] = o.ph.aggression;
    buffer[b + O.energy] = o.energy / o.ph.maxEnergy;
    buffer[b + O.action] = o.action;
    buffer[b + O.species] = o.speciesId;
    buffer[b + O.speed] = o.genome[1];
    if (o.kind !== Kind.Plant) {
      const di = Math.floor(o.z / 2) * cols + Math.floor(o.x / 2);
      if (density[di] < 65535) density[di]++;
    }
    c++;
  }
  const data = buffer.slice(0, c * ORG_STRIDE);
  const dens = density.slice();
  const day = Math.floor(sim.tick / TICKS_PER_DAY);
  let env: EnvFrame | undefined;
  if (envDirty || day !== lastEnvDay) {
    envDirty = false;
    lastEnvDay = day;
    env = {
      tick: sim.tick,
      waterLevel: sim.env.waterLevel,
      isWater: sim.env.isWater.slice(),
      biome: sim.env.biome.slice(),
      moisture: sim.env.moisture.slice(),
      temperature: sim.env.temperature.slice(),
      nutrients: sim.env.nutrients.slice(),
      waterBoost: sim.env.waterBoost.slice(),
    };
  }
  const transfer: Transferable[] = [data.buffer, dens.buffer];
  if (env) transfer.push(env.isWater.buffer, env.biome.buffer, env.moisture.buffer, env.temperature.buffer, env.nutrients.buffer, env.waterBoost.buffer);
  post({ type: 'frame', tick: sim.tick, count: c, data, density: dens, densityCols: cols, env }, transfer);
  if (selectedId !== null) sendDetail();
}

function speciesSummaries(): SpeciesSummary[] {
  if (!sim) return [];
  return [...sim.species.records.values()].map((s) => ({
    id: s.id,
    kind: s.kind,
    name: s.name,
    parentId: s.parentId,
    originTick: s.originTick,
    extinctTick: s.extinctTick,
    population: s.population,
    peakPopulation: s.peakPopulation,
    totalBorn: s.totalBorn,
    hue: s.hue,
    meanGeneration: s.meanGeneration,
    centroid: Array.from(s.centroid),
  }));
}

function sendStats(): void {
  if (!sim) return;
  lastStats = performance.now();
  // History is compacted occasionally; resend in full when that happens.
  const full = sim.statsInterval !== sentStatsInterval || sim.history.length < sentHistoryLen || sentHistoryLen === 0;
  const history = full ? sim.history.slice() : sim.history.slice(sentHistoryLen);
  sentHistoryLen = sim.history.length;
  sentStatsInterval = sim.statsInterval;
  const payload: StatsPayload = {
    tick: sim.tick,
    history,
    fullHistory: full,
    species: speciesSummaries(),
    log: sim.log.slice(-200),
    activeEvents: sim.activeEvents.slice(),
    eventHistory: sim.eventHistory.slice(-100),
    lab: { ...sim.lab },
    ledger: { ...sim.ledger },
    totalEnergy: sim.totalEnergy(),
    interventions: sim.interventions.slice(),
    totals: { births: sim.counters.totalBirths.slice(), deaths: sim.counters.totalDeaths.slice(), peak: sim.counters.peakPopulation.slice() },
    config: { ...sim.config },
    statsInterval: sim.statsInterval,
  };
  post({ type: 'stats', payload });
}

function sendStatus(): void {
  lastStatus = performance.now();
  const ticks = tpsWindow.reduce((s, w) => s + w.ticks, 0);
  const ms = tpsWindow.reduce((s, w) => s + w.ms, 0);
  const span = tpsWindow.length ? (performance.now() - tpsWindow[0].t) / 1000 : 0;
  post({
    type: 'status',
    running,
    speed,
    actualTps: span > 0.2 ? ticks / span : 0,
    msPerTick: ticks ? ms / ticks : 0,
    replaying: replayTarget >= 0,
    replayTarget,
  });
}

function sendDetail(): void {
  if (!sim || selectedId === null) return;
  const o = sim.byId.get(selectedId);
  if (!o) {
    post({ type: 'detail', detail: null });
    return;
  }
  const ancestry: OrganismDetail['ancestry'] = [];
  let cur = o.parentA;
  for (let k = 0; k < 8 && cur; k++) {
    const p = sim.byId.get(cur);
    if (!p) break;
    ancestry.push({ id: p.id, generation: p.generation, speciesId: p.speciesId });
    cur = p.parentA;
  }
  const n = sim.env.size;
  const ci = Math.min(n - 1, Math.floor(o.z)) * n + Math.min(n - 1, Math.floor(o.x));
  const detail: OrganismDetail = {
    id: o.id,
    kind: o.kind,
    speciesId: o.speciesId,
    speciesName: sim.species.get(o.speciesId)?.name ?? '—',
    genome: Array.from(o.genome),
    traits: traitVector(o.ph, o.genome),
    generation: o.generation,
    parentA: o.parentA,
    parentB: o.parentB,
    birthTick: o.birthTick,
    x: o.x,
    z: o.z,
    energy: o.energy,
    maxEnergy: o.ph.maxEnergy,
    structure: o.ph.structure,
    hydration: o.hydration,
    health: o.health,
    age: o.age,
    lifespan: o.ph.lifespan,
    maturityAge: o.ph.maturityAge,
    action: o.action,
    cooldown: o.cooldown,
    offspring: o.offspring,
    kills: o.kills,
    eaten: o.eaten,
    basalCost: o.ph.basalCost,
    alive: o.alive,
    deathCause: o.deathCause,
    cellTemperature: sim.env.temperature[ci],
    thermalOptimum: o.ph.thermalOptimum,
    thermalTolerance: o.ph.thermalTolerance,
    ancestry,
  };
  post({ type: 'detail', detail });
}

function cellInfo(x: number, z: number): CellInfo | null {
  if (!sim) return null;
  const n = sim.env.size;
  const cx = Math.max(0, Math.min(n - 1, Math.floor(x)));
  const cz = Math.max(0, Math.min(n - 1, Math.floor(z)));
  const i = cz * n + cx;
  const pid = sim.plantAt[i];
  const plant = pid ? sim.byId.get(pid) : undefined;
  let animals = 0;
  sim.rebuildSpatial();
  sim.forEachAnimalNear(cx + 0.5, cz + 0.5, 3, () => { animals++; });
  return {
    x: cx, z: cz,
    elevation: sim.env.elevation[i],
    isWater: sim.env.isWater[i] === 1,
    river: sim.env.river[i] === 1,
    biome: sim.env.biome[i],
    temperature: sim.env.temperature[i],
    moisture: sim.env.moisture[i],
    sunlight: sim.env.sunlight[i],
    nutrients: sim.env.nutrients[i],
    detritus: sim.env.detritus[i],
    plantId: plant ? plant.id : 0,
    plantEnergy: plant ? plant.energy : 0,
    animalsNearby: animals,
  };
}

function loop(): void {
  const now = performance.now();
  const dt = Math.min(250, now - (lastSlice || now));
  lastSlice = now;
  if (sim && (running || replayTarget >= 0)) {
    try {
      const budget = 30;
      const t0 = performance.now();
      let ticks = 0;
      if (replayTarget >= 0) {
        // Replay runs as fast as possible within the budget.
        while (sim.tick < replayTarget && performance.now() - t0 < budget) { sim.step(); ticks++; }
        if (sim.tick >= replayTarget) {
          replayTarget = -1;
          running = false;
          sim.addLog('system', `Replay complete at tick ${sim.tick}; state hash ${sim.hash()}`);
          envDirty = true;
          sendStats();
        }
      } else {
        tickDebt += (dt / 1000) * BASE_TPS * speed;
        while (tickDebt >= 1 && performance.now() - t0 < budget) {
          sim.step();
          tickDebt -= 1;
          ticks++;
        }
        if (tickDebt > BASE_TPS * speed * 0.5) tickDebt = 0; // drop backlog: cannot keep up
      }
      const ms = performance.now() - t0;
      if (ticks > 0) {
        tpsWindow.push({ t: now, ticks, ms });
        while (tpsWindow.length && now - tpsWindow[0].t > 2000) tpsWindow.shift();
        sendFrame();
      }
    } catch (e) {
      running = false;
      replayTarget = -1;
      fail(e);
    }
  }
  if (sim && now - lastStats > 500) sendStats();
  if (now - lastStatus > 400) sendStatus();
  setTimeout(loop, running || replayTarget >= 0 ? 4 : 50);
}

function startReplay(config: WorldConfig, interventions: InterventionRecord[], untilTick: number): void {
  sim = new Simulation(config);
  sim.schedule(interventions);
  sim.addLog('system', `Replaying experiment: ${interventions.length} recorded interventions to tick ${untilTick}`);
  replayTarget = Math.max(0, untilTick);
  running = false;
  announce();
}

ctx.onmessage = (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'create':
        sim = new Simulation(msg.config);
        running = false;
        replayTarget = -1;
        selectedId = null;
        tickDebt = 0;
        announce();
        break;
      case 'load': {
        const snap: SimSnapshot = validateSnapshot(msg.snapshot);
        sim = Simulation.fromSnapshot(snap);
        sim.addLog('system', `Loaded snapshot at tick ${sim.tick}`);
        running = false;
        replayTarget = -1;
        selectedId = null;
        announce();
        break;
      }
      case 'replay':
        startReplay(msg.config, msg.interventions, msg.untilTick);
        break;
      case 'play':
        running = true;
        lastSlice = performance.now();
        sendStatus();
        break;
      case 'pause':
        running = false;
        tickDebt = 0;
        sendStatus();
        break;
      case 'step':
        if (sim) {
          for (let i = 0; i < Math.max(1, Math.min(10000, msg.ticks)); i++) sim.step();
          sendFrame(true);
          sendStats();
        }
        break;
      case 'speed':
        speed = Math.max(0.05, Math.min(64, msg.multiplier));
        sendStatus();
        break;
      case 'command':
        if (sim) {
          sim.enqueue(sanitizeIntervention(msg.command, sim.config.size));
          envDirty = true;
          if (!running) {
            // Apply immediately when paused so the user sees the effect.
            sim.step();
            sendFrame(true);
            sendStats();
          }
        }
        break;
      case 'select':
        selectedId = msg.id;
        if (msg.id === null) post({ type: 'detail', detail: null });
        else sendDetail();
        break;
      case 'cell': {
        const info = cellInfo(msg.x, msg.z);
        if (info) post({ type: 'cell', info });
        break;
      }
      case 'snapshot':
        if (sim) post({ type: 'snapshot', requestId: msg.requestId, snapshot: sim.snapshot() });
        break;
      case 'hash':
        if (sim) post({ type: 'hash', requestId: msg.requestId, hash: sim.hash(), tick: sim.tick });
        break;
    }
  } catch (e) {
    fail(e);
  }
};

loop();
