import { DeathCause, type EnvEvent, type EventType } from '../core/types';
import { Kind, TICKS_PER_DAY } from '../core/constants';
import type { ClimateModifiers } from '../environment/world';
import type { Simulation } from '../core/simulation';

export interface EventSpec {
  type: EventType;
  label: string;
  description: string;
  regional: boolean;
  /** Natural occurrence probability per day at frequency multiplier 1. */
  dailyChance: number;
  durationDays: [number, number];
}

export const EVENT_SPECS: Record<EventType, EventSpec> = {
  drought: { type: 'drought', label: 'Drought', description: 'Water level falls, rainfall collapses; moisture and plant growth decline.', regional: false, dailyChance: 0.002, durationDays: [25, 60] },
  flood: { type: 'flood', label: 'Flood', description: 'Water level rises; low-lying plants drown and animals are displaced.', regional: false, dailyChance: 0.0015, durationDays: [6, 18] },
  heatwave: { type: 'heatwave', label: 'Heatwave', description: 'Global temperature rises sharply, stressing cold-adapted organisms.', regional: false, dailyChance: 0.0018, durationDays: [8, 24] },
  coldsnap: { type: 'coldsnap', label: 'Cold snap', description: 'Global temperature drops sharply, stressing warm-adapted organisms.', regional: false, dailyChance: 0.0018, durationDays: [8, 24] },
  wildfire: { type: 'wildfire', label: 'Wildfire', description: 'A fire front spreads from an ignition point, burning dry vegetation into detritus.', regional: true, dailyChance: 0.003, durationDays: [3, 8] },
  blight: { type: 'blight', label: 'Plant blight', description: 'A pathogen suppresses producer growth and raises plant mortality regionally.', regional: true, dailyChance: 0.002, durationDays: [20, 45] },
  epidemic: { type: 'epidemic', label: 'Epidemic', description: 'Density-dependent disease targeting the most abundant animal species.', regional: false, dailyChance: 0.0015, durationDays: [15, 35] },
};
export const EVENT_TYPES = Object.keys(EVENT_SPECS) as EventType[];

/** Smooth 0→1→0 envelope over an event's lifetime. */
function envelope(e: EnvEvent, tick: number): number {
  const len = Math.max(1, e.endTick - e.startTick);
  const t = (tick - e.startTick) / len;
  if (t < 0 || t > 1) return 0;
  const ramp = Math.min(1, t / 0.15, (1 - t) / 0.15);
  return Math.max(0, ramp) * e.intensity;
}

export function climateModifiers(events: EnvEvent[], tick: number): ClimateModifiers {
  const m: ClimateModifiers = { temperatureOffset: 0, waterLevelOffset: 0, rainMultiplier: 1 };
  for (const e of events) {
    const k = envelope(e, tick);
    switch (e.type) {
      case 'drought':
        m.waterLevelOffset -= 0.05 * k;
        m.rainMultiplier *= 1 - 0.75 * k;
        m.temperatureOffset += 2 * k;
        break;
      case 'flood':
        m.waterLevelOffset += 0.06 * k;
        m.rainMultiplier *= 1 + 1.5 * k;
        break;
      case 'heatwave':
        m.temperatureOffset += 8 * k;
        break;
      case 'coldsnap':
        m.temperatureOffset -= 9 * k;
        break;
      default:
        break;
    }
  }
  return m;
}

/** Growth multiplier for a producer at (x,z) due to regional blights. */
export function blightFactor(events: EnvEvent[], tick: number, x: number, z: number): number {
  let f = 1;
  for (const e of events) {
    if (e.type !== 'blight') continue;
    const dx = x - e.x, dz = z - e.z;
    if (dx * dx + dz * dz > e.radius * e.radius) continue;
    f *= 1 - 0.75 * envelope(e, tick);
  }
  return f;
}

export function startEvent(
  sim: Simulation,
  type: EventType,
  intensity: number,
  durationTicks: number,
  x: number,
  z: number,
  radius: number,
  source: 'natural' | 'user',
): EnvEvent {
  const e: EnvEvent = {
    id: sim.nextEventId++,
    type,
    startTick: sim.tick,
    endTick: sim.tick + Math.max(1, Math.round(durationTicks)),
    intensity: Math.max(0.05, Math.min(1, intensity)),
    x,
    z,
    radius,
    source,
    targetSpeciesId: 0,
  };
  if (type === 'epidemic') {
    // Target the most abundant extant animal species (ties: lowest id).
    let best = 0, bestPop = 0;
    for (const s of sim.species.extant()) {
      if (s.kind === Kind.Plant) continue;
      if (s.population > bestPop) { best = s.id; bestPop = s.population; }
    }
    e.targetSpeciesId = best;
  }
  sim.activeEvents.push(e);
  const where = EVENT_SPECS[type].regional ? ` at (${x.toFixed(0)}, ${z.toFixed(0)}) r=${radius.toFixed(0)}` : '';
  const target = e.targetSpeciesId ? ` targeting ${sim.species.get(e.targetSpeciesId)?.name ?? '?'}` : '';
  sim.addLog('event', `${EVENT_SPECS[type].label} began (${source}, intensity ${(e.intensity * 100).toFixed(0)}%)${where}${target}`);
  return e;
}

/**
 * Natural event spawning (seeded) and per-tick direct effects on organisms
 * (fire, flood drowning handled by physiology via isWater, blight, disease).
 */
export function updateEvents(sim: Simulation): void {
  const { rng, lab } = sim;
  // Spawn once per day.
  if (sim.tick % TICKS_PER_DAY === 0 && lab.naturalEvents > 0) {
    for (const type of EVENT_TYPES) {
      const spec = EVENT_SPECS[type];
      const roll = rng.next();
      if (roll >= spec.dailyChance * lab.eventFrequency) continue;
      if (sim.activeEvents.some((e) => e.type === type)) continue;
      const days = rng.range(spec.durationDays[0], spec.durationDays[1]);
      const n = sim.config.size;
      let x = n / 2, z = n / 2, radius = n;
      if (spec.regional) {
        // Pick a land cell for regional events.
        for (let a = 0; a < 20; a++) {
          const cx = rng.int(n), cz = rng.int(n);
          if (!sim.env.isWater[cz * n + cx]) { x = cx + 0.5; z = cz + 0.5; break; }
        }
        radius = rng.range(8, 20);
      }
      startEvent(sim, type, rng.range(0.4, 1), days * TICKS_PER_DAY, x, z, radius, 'natural');
    }
  }

  for (const e of sim.activeEvents) {
    const k = envelope(e, sim.tick);
    if (e.type === 'wildfire') applyFire(sim, e, k);
    else if (e.type === 'epidemic') applyEpidemic(sim, e, k);
  }

  // Retire finished events.
  if (sim.activeEvents.some((e) => sim.tick >= e.endTick)) {
    const still: EnvEvent[] = [];
    for (const e of sim.activeEvents) {
      if (sim.tick >= e.endTick) {
        sim.eventHistory.push(e);
        if (sim.eventHistory.length > 300) sim.eventHistory.shift();
        sim.addLog('event', `${EVENT_SPECS[e.type].label} ended`);
      } else still.push(e);
    }
    sim.activeEvents = still;
  }
}

function applyFire(sim: Simulation, e: EnvEvent, k: number): void {
  if (k <= 0) return;
  const progress = Math.min(1, (sim.tick - e.startTick) / Math.max(1, (e.endTick - e.startTick) * 0.7));
  const r = e.radius * (0.25 + 0.75 * progress);
  const n = sim.env.size;
  const x0 = Math.max(0, Math.floor(e.x - r)), x1 = Math.min(n - 1, Math.ceil(e.x + r));
  const z0 = Math.max(0, Math.floor(e.z - r)), z1 = Math.min(n - 1, Math.ceil(e.z + r));
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - e.x, dz = z + 0.5 - e.z;
      if (dx * dx + dz * dz > r * r) continue;
      const i = z * n + x;
      const pid = sim.plantAt[i];
      if (!pid) continue;
      const dryness = 1 - sim.env.moisture[i];
      if (sim.rng.next() < 0.05 * k * (0.2 + dryness)) {
        const p = sim.byId.get(pid);
        if (p && p.alive) sim.kill(p, DeathCause.Fire);
      }
    }
  }
  sim.forEachAnimalNear(e.x, e.z, r, (a) => {
    a.health -= 0.01 * k;
    a.lastDamage = DeathCause.Fire;
  });
}

function applyEpidemic(sim: Simulation, e: EnvEvent, k: number): void {
  if (k <= 0 || !e.targetSpeciesId) return;
  for (const a of sim.organisms) {
    if (!a.alive || a.speciesId !== e.targetSpeciesId) continue;
    // Density dependence: count conspecific neighbours within 4 units.
    let neighbours = 0;
    sim.forEachAnimalNear(a.x, a.z, 4, (b) => {
      if (b !== a && b.speciesId === a.speciesId) neighbours++;
    });
    const pInfect = 0.002 * k * neighbours * (1.2 - a.health * 0.4);
    if (sim.rng.next() < pInfect) {
      a.health -= 0.08 + 0.12 * k;
      a.lastDamage = DeathCause.Disease;
    }
  }
}
