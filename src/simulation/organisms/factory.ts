import { Kind } from '../core/constants';
import { clamp01 } from '../core/math';
import { Action, DeathCause, type Organism } from '../core/types';
import { express, G, newGenome } from '../evolution/genome';
import { cellIndex } from '../environment/world';
import type { Simulation } from '../core/simulation';

export interface SpawnOptions {
  energy?: number;
  speciesId: number;
  generation?: number;
  parentA?: number;
  parentB?: number;
}

/** Construct an organism object. Does not register it with the simulation. */
export function createOrganism(sim: Simulation, kind: Kind, genome: Float32Array, x: number, z: number, opts: SpawnOptions): Organism {
  const ph = express(genome, kind);
  return {
    id: sim.nextOrganismId++,
    kind,
    speciesId: opts.speciesId,
    genome,
    generation: opts.generation ?? 0,
    parentA: opts.parentA ?? 0,
    parentB: opts.parentB ?? 0,
    birthTick: sim.tick,
    x,
    z,
    heading: sim.rng.next() * Math.PI * 2,
    energy: opts.energy ?? (kind === Kind.Plant ? ph.offspringEnergy : ph.offspringEnergy),
    hydration: 1,
    health: 1,
    age: 0,
    action: kind === Kind.Plant ? Action.Grow : Action.Idle,
    targetId: -1,
    targetX: x,
    targetZ: z,
    cooldown: kind === Kind.Plant ? 0 : ph.maturityAge,
    busy: 0,
    alive: true,
    deathCause: DeathCause.None,
    lastDamage: DeathCause.None,
    offspring: 0,
    kills: 0,
    eaten: 0,
    ph,
  };
}

/** Genome from a template of trait values (unspecified genes use defaults). */
export function templateGenome(traits: Partial<Record<string, number>>): Float32Array {
  const g = newGenome();
  for (const [k, v] of Object.entries(traits)) {
    if (G[k] !== undefined && v !== undefined && Number.isFinite(v)) g[G[k]] = clamp01(v);
  }
  return g;
}

/** Per-individual standing variation around a founder template. */
export function varyGenome(sim: Simulation, base: Float32Array, sigma: number): Float32Array {
  const g = base.slice();
  for (let i = 0; i < g.length; i++) g[i] = clamp01(g[i] + sim.rng.gaussian() * sigma);
  return g;
}

/** Find a random land cell; returns cell centre or null. */
export function randomLandPoint(sim: Simulation, cx?: number, cz?: number, radius?: number): [number, number] | null {
  const n = sim.config.size;
  for (let attempt = 0; attempt < 60; attempt++) {
    let x: number, z: number;
    if (cx !== undefined && cz !== undefined && radius !== undefined) {
      const a = sim.rng.next() * Math.PI * 2;
      const r = Math.sqrt(sim.rng.next()) * radius;
      x = cx + Math.cos(a) * r;
      z = cz + Math.sin(a) * r;
    } else {
      x = sim.rng.next() * n;
      z = sim.rng.next() * n;
    }
    if (x < 0.5 || z < 0.5 || x > n - 0.5 || z > n - 0.5) continue;
    const i = cellIndex(sim.env, x, z);
    if (!sim.env.isWater[i] && sim.env.elevation[i] - sim.env.waterLevel < 0.45) return [x, z];
  }
  return null;
}

interface Founder {
  kind: Kind;
  traits: Partial<Record<string, number>>;
  share: number;
}

const FOUNDERS: Founder[] = [
  { kind: Kind.Plant, share: 0.45, traits: { size: 0.45, metabolism: 0.55, thermalOptimum: 0.5, thermalTolerance: 0.5, reproduction: 0.55, lifespan: 0.4, camouflage: 0.15, speed: 0.4, storage: 0.4, hue: 0.33, pattern: 0.3, markerA: 0.3, markerB: 0.6 } },
  { kind: Kind.Plant, share: 0.3, traits: { size: 0.75, metabolism: 0.4, thermalOptimum: 0.38, thermalTolerance: 0.6, reproduction: 0.35, lifespan: 0.75, camouflage: 0.35, speed: 0.25, storage: 0.6, hue: 0.4, pattern: 0.7, markerA: 0.7, markerB: 0.3 } },
  { kind: Kind.Plant, share: 0.25, traits: { size: 0.3, metabolism: 0.65, thermalOptimum: 0.66, thermalTolerance: 0.45, reproduction: 0.75, lifespan: 0.25, camouflage: 0.05, speed: 0.7, storage: 0.3, hue: 0.22, pattern: 0.5, markerA: 0.5, markerB: 0.85 } },
  { kind: Kind.Herbivore, share: 0.6, traits: { size: 0.45, speed: 0.5, vision: 0.5, metabolism: 0.5, thermalOptimum: 0.55, thermalTolerance: 0.5, reproduction: 0.55, lifespan: 0.45, camouflage: 0.35, aggression: 0.2, storage: 0.5, hue: 0.12, pattern: 0.3, markerA: 0.25, markerB: 0.25 } },
  { kind: Kind.Herbivore, share: 0.4, traits: { size: 0.7, speed: 0.35, vision: 0.4, metabolism: 0.6, thermalOptimum: 0.45, thermalTolerance: 0.6, reproduction: 0.35, lifespan: 0.65, camouflage: 0.2, aggression: 0.55, storage: 0.65, hue: 0.58, pattern: 0.7, markerA: 0.75, markerB: 0.4 } },
  { kind: Kind.Predator, share: 1, traits: { size: 0.5, speed: 0.6, vision: 0.6, metabolism: 0.5, thermalOptimum: 0.52, thermalTolerance: 0.5, reproduction: 0.45, lifespan: 0.5, camouflage: 0.4, aggression: 0.65, storage: 0.55, hue: 0.98, pattern: 0.4, markerA: 0.6, markerB: 0.7 } },
];

export function seedInitialPopulation(sim: Simulation): void {
  const counts: Record<Kind, number> = {
    [Kind.Plant]: sim.config.initialPlants,
    [Kind.Herbivore]: sim.config.initialHerbivores,
    [Kind.Predator]: sim.config.initialPredators,
  };
  for (const f of FOUNDERS) {
    const base = templateGenome(f.traits);
    const proto = createOrganism(sim, f.kind, base, 0, 0, { speciesId: 0 });
    sim.nextOrganismId--; // prototype is not a real organism
    const sp = sim.species.create(f.kind, proto, 0, 0, sim.rng);
    sp.founderId = 0;
    const n = Math.round(counts[f.kind] * f.share);
    for (let i = 0; i < n; i++) {
      const pt = randomLandPoint(sim);
      if (!pt) continue;
      const genome = varyGenome(sim, base, 0.03);
      if (f.kind === Kind.Plant) {
        const cell = cellIndex(sim.env, pt[0], pt[1]);
        if (sim.plantAt[cell]) continue;
        const x = Math.floor(pt[0]) + 0.5, z = Math.floor(pt[1]) + 0.5;
        const o = createOrganism(sim, f.kind, genome, x, z, { speciesId: sp.id });
        o.energy = o.ph.maxEnergy * (0.3 + 0.5 * sim.rng.next());
        o.age = Math.floor(sim.rng.next() * o.ph.lifespan * 0.5);
        sim.ledger.introduced += o.energy + o.ph.structure;
        sim.register(o);
      } else {
        if (sim.animalCount >= sim.config.maxAnimals) continue;
        const o = createOrganism(sim, f.kind, genome, pt[0], pt[1], { speciesId: sp.id });
        o.energy = o.ph.maxEnergy * (0.55 + 0.3 * sim.rng.next());
        o.age = Math.floor(o.ph.maturityAge * (0.6 + sim.rng.next() * 1.5));
        o.cooldown = Math.floor(sim.rng.next() * o.ph.gestation * 0.6);
        sim.ledger.introduced += o.energy + o.ph.structure;
        sim.register(o);
      }
    }
  }
}
