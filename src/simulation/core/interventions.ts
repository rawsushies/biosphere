import { Kind, KIND_NAMES, TICKS_PER_DAY } from './constants';
import { clamp } from './math';
import { DEFAULT_LAB, DeathCause, type Intervention, type LabParams } from './types';
import { EVENT_SPECS, startEvent } from '../events/events';
import { createOrganism, randomLandPoint, templateGenome, varyGenome } from '../organisms/factory';
import { cellIndex } from '../environment/world';
import type { Simulation } from './simulation';

export const LAB_LIMITS: Record<keyof LabParams, { min: number; max: number; step: number; label: string; unit: string }> = {
  temperatureOffset: { min: -20, max: 20, step: 0.5, label: 'Temperature offset', unit: '°C' },
  waterLevelOffset: { min: -0.2, max: 0.2, step: 0.005, label: 'Water level offset', unit: '' },
  vegetationGrowth: { min: 0, max: 3, step: 0.05, label: 'Vegetation growth', unit: '×' },
  nutrientAvailability: { min: 0.1, max: 3, step: 0.05, label: 'Soil nutrients', unit: '×' },
  mutationRate: { min: 0, max: 8, step: 0.1, label: 'Mutation rate', unit: '×' },
  reproductionCost: { min: 0.4, max: 3, step: 0.05, label: 'Reproductive cost', unit: '×' },
  naturalEvents: { min: 0, max: 1, step: 1, label: 'Natural events', unit: '' },
  eventFrequency: { min: 0, max: 5, step: 0.1, label: 'Event frequency', unit: '×' },
};

/** Validate and clamp an intervention; throws on malformed input. */
export function sanitizeIntervention(cmd: Intervention, worldSize: number): Intervention {
  const pos = (v: number) => clamp(Number.isFinite(v) ? v : worldSize / 2, 0, worldSize);
  const rad = (v: number) => clamp(Number.isFinite(v) ? v : 5, 0.5, worldSize);
  switch (cmd.type) {
    case 'setLab': {
      const lim = LAB_LIMITS[cmd.key];
      if (!lim) throw new Error(`Unknown lab parameter ${String(cmd.key)}`);
      const v = Number.isFinite(cmd.value) ? cmd.value : DEFAULT_LAB[cmd.key];
      return { ...cmd, value: clamp(v, lim.min, lim.max) };
    }
    case 'water':
    case 'fertilize':
      return { ...cmd, x: pos(cmd.x), z: pos(cmd.z), radius: rad(cmd.radius), amount: clamp(cmd.amount, -1, 1) };
    case 'vegetation':
      return { ...cmd, x: pos(cmd.x), z: pos(cmd.z), radius: rad(cmd.radius), density: clamp(cmd.density, 0, 1) };
    case 'event':
      if (!EVENT_SPECS[cmd.event]) throw new Error(`Unknown event ${cmd.event}`);
      return { ...cmd, x: pos(cmd.x), z: pos(cmd.z), radius: rad(cmd.radius), intensity: clamp(cmd.intensity, 0.05, 1), duration: clamp(Math.round(cmd.duration), 1, 2000) };
    case 'introduce':
      if (cmd.kind !== Kind.Plant && cmd.kind !== Kind.Herbivore && cmd.kind !== Kind.Predator) throw new Error('Bad kind');
      return { ...cmd, x: pos(cmd.x), z: pos(cmd.z), count: clamp(Math.round(cmd.count), 1, 200) };
    case 'cull':
      return { ...cmd, x: pos(cmd.x), z: pos(cmd.z), radius: rad(cmd.radius) };
    default:
      throw new Error('Unknown intervention');
  }
}

function forCells(sim: Simulation, x: number, z: number, r: number, fn: (i: number, w: number) => void): void {
  const n = sim.env.size;
  const x0 = Math.max(0, Math.floor(x - r)), x1 = Math.min(n - 1, Math.ceil(x + r));
  const z0 = Math.max(0, Math.floor(z - r)), z1 = Math.min(n - 1, Math.ceil(z + r));
  for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
    const dx = cx + 0.5 - x, dz = cz + 0.5 - z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d <= r) fn(cz * n + cx, 1 - (d / r) * 0.5);
  }
}

/** Apply a (sanitised) intervention. Returns a human-readable summary. */
export function applyIntervention(sim: Simulation, raw: Intervention): string {
  const cmd = sanitizeIntervention(raw, sim.config.size);
  switch (cmd.type) {
    case 'setLab': {
      const old = sim.lab[cmd.key];
      sim.lab[cmd.key] = cmd.value;
      if (cmd.key === 'temperatureOffset' || cmd.key === 'waterLevelOffset') sim.refreshClimate(0);
      return `${LAB_LIMITS[cmd.key].label}: ${fmt(old)} → ${fmt(cmd.value)}${LAB_LIMITS[cmd.key].unit}`;
    }
    case 'water': {
      // Raise (or lower) the local water table relative to terrain.
      forCells(sim, cmd.x, cmd.z, cmd.radius, (i, w) => {
        sim.env.waterBoost[i] = clamp(sim.env.waterBoost[i] + cmd.amount * 0.12 * w, -0.4, 0.4);
      });
      sim.refreshClimate(0);
      return `${cmd.amount >= 0 ? 'Added' : 'Drained'} water at (${cmd.x.toFixed(0)}, ${cmd.z.toFixed(0)}) r=${cmd.radius.toFixed(0)}`;
    }
    case 'fertilize': {
      forCells(sim, cmd.x, cmd.z, cmd.radius, (i, w) => {
        sim.env.nutrients[i] = clamp(sim.env.nutrients[i] + cmd.amount * w, 0, 3);
      });
      return `${cmd.amount >= 0 ? 'Fertilised' : 'Depleted'} soil at (${cmd.x.toFixed(0)}, ${cmd.z.toFixed(0)}) r=${cmd.radius.toFixed(0)}`;
    }
    case 'vegetation': {
      let added = 0, removed = 0;
      // Template: the most abundant extant plant species' centroid.
      const plantSpecies = sim.species.extant(Kind.Plant).sort((a, b) => b.population - a.population || a.id - b.id)[0];
      forCells(sim, cmd.x, cmd.z, cmd.radius, (i) => {
        const pid = sim.plantAt[i];
        const has = pid !== 0;
        const roll = sim.rng.next();
        if (has && roll > cmd.density) {
          const p = sim.byId.get(pid);
          if (p && p.alive) { sim.kill(p, DeathCause.Culled); removed++; }
        } else if (!has && roll < cmd.density && !sim.env.isWater[i] && plantSpecies) {
          const n = sim.env.size;
          const x = (i % n) + 0.5, z = Math.floor(i / n) + 0.5;
          const g = varyGenome(sim, plantSpecies.centroid, 0.01);
          const o = createOrganism(sim, Kind.Plant, g, x, z, { speciesId: plantSpecies.id, generation: Math.round(plantSpecies.meanGeneration) });
          o.energy = o.ph.maxEnergy * 0.3;
          sim.ledger.introduced += o.energy;
          sim.register(o);
          added++;
        }
      });
      return `Vegetation density set to ${(cmd.density * 100).toFixed(0)}% at (${cmd.x.toFixed(0)}, ${cmd.z.toFixed(0)}): +${added} / −${removed} producers`;
    }
    case 'event': {
      startEvent(sim, cmd.event, cmd.intensity, cmd.duration * TICKS_PER_DAY, cmd.x, cmd.z, cmd.radius, 'user');
      return `Triggered ${EVENT_SPECS[cmd.event].label.toLowerCase()} for ${cmd.duration} days`;
    }
    case 'introduce': {
      let base: Float32Array;
      let speciesId = 0;
      const src = cmd.fromSpeciesId ? sim.species.get(cmd.fromSpeciesId) : undefined;
      if (src && src.kind === cmd.kind) {
        base = src.centroid.slice();
        speciesId = src.id;
      } else base = templateGenome(cmd.traits ?? {});
      let placed = 0;
      for (let k = 0; k < cmd.count; k++) {
        if (cmd.kind !== Kind.Plant && sim.animalCount >= sim.config.maxAnimals) break;
        const pt = randomLandPoint(sim, cmd.x, cmd.z, 4 + Math.sqrt(cmd.count));
        if (!pt) continue;
        const g = varyGenome(sim, base, 0.015);
        let [x, z] = pt;
        if (cmd.kind === Kind.Plant) {
          const ci = cellIndex(sim.env, x, z);
          if (sim.plantAt[ci]) continue;
          x = Math.floor(x) + 0.5; z = Math.floor(z) + 0.5;
        }
        const o = createOrganism(sim, cmd.kind, g, x, z, { speciesId });
        if (!speciesId) {
          // A novel founder lineage: create a new root species.
          const sp = sim.species.create(cmd.kind, o, 0, sim.tick, sim.rng);
          speciesId = sp.id;
          o.speciesId = sp.id;
          sim.addLog('speciation', `Introduced founder species ${sp.name} (${KIND_NAMES[cmd.kind]})`, sp.id);
        }
        o.energy = cmd.kind === Kind.Plant ? o.ph.maxEnergy * 0.4 : o.ph.maxEnergy * 0.7;
        o.age = cmd.kind === Kind.Plant ? 0 : o.ph.maturityAge;
        o.cooldown = 0;
        sim.ledger.introduced += o.energy + o.ph.structure;
        sim.register(o);
        placed++;
      }
      return `Introduced ${placed} ${KIND_NAMES[cmd.kind].toLowerCase()}${placed === 1 ? '' : 's'} near (${cmd.x.toFixed(0)}, ${cmd.z.toFixed(0)})`;
    }
    case 'cull': {
      let removed = 0;
      for (const o of sim.organisms) {
        if (!o.alive) continue;
        if (cmd.kind !== undefined && o.kind !== cmd.kind) continue;
        if (cmd.speciesId && o.speciesId !== cmd.speciesId) continue;
        const dx = o.x - cmd.x, dz = o.z - cmd.z;
        if (dx * dx + dz * dz > cmd.radius * cmd.radius) continue;
        sim.remove(o);
        removed++;
      }
      return `Removed ${removed} organisms within r=${cmd.radius.toFixed(0)} of (${cmd.x.toFixed(0)}, ${cmd.z.toFixed(0)})`;
    }
  }
}

function fmt(v: number): string {
  return Math.abs(v) < 1 && v !== 0 ? v.toFixed(3) : v.toFixed(2);
}
