import { Kind, P } from '../core/constants';
import { smoothstep } from '../core/math';
import { DeathCause, type Organism } from '../core/types';
import { G, mutate } from '../evolution/genome';
import { blightFactor } from '../events/events';
import { createOrganism } from '../organisms/factory';
import type { Simulation } from '../core/simulation';

/** Thermal performance curve in [0,1]: Gaussian around the optimum. */
export function thermalFit(t: number, optimum: number, tolerance: number): number {
  const d = (t - optimum) / tolerance;
  return Math.exp(-0.5 * d * d);
}

/** Soil-water availability for producers (waterlogging penalised). */
export function waterFit(m: number): number {
  return smoothstep(0.06, 0.55, m) * (m > 0.9 ? 0.75 : 1);
}

/**
 * Producers: photosynthesis (energy enters the system here), respiration,
 * nutrient uptake, ageing, seed dispersal and death.
 */
export function updateProducers(sim: Simulation): void {
  const { env, lab, rng } = sim;
  const hasBlight = sim.activeEvents.some((e) => e.type === 'blight');
  const list = sim.organisms;
  const len = list.length; // seedlings appended this tick are processed next tick
  for (let idx = 0; idx < len; idx++) {
    const p = list[idx];
    if (!p.alive || p.kind !== Kind.Plant) continue;
    const ph = p.ph;
    const i = Math.floor(p.z) * env.size + Math.floor(p.x);
    p.age++;
    if (env.isWater[i]) {
      sim.kill(p, DeathCause.Drowned);
      continue;
    }
    if (p.age > ph.lifespan) {
      sim.kill(p, DeathCause.OldAge);
      continue;
    }
    const g = p.genome;
    const tf = thermalFit(env.temperature[i], ph.thermalOptimum, ph.thermalTolerance);
    const wf = waterFit(env.moisture[i]);
    const nutr = env.nutrients[i];
    const nf = nutr / (nutr + 0.25);
    const traitCost =
      (1 - 0.35 * ph.defense) * (1 - 0.22 * g[G.thermalTolerance]) * (1 - 0.1 * g[G.speed]);
    let potential = P.plantPhotoRate * (0.6 + 0.8 * ph.metabolicEfficiency) * env.sunlight[i] * tf * wf * nf * traitCost * lab.vegetationGrowth;
    if (hasBlight) potential *= blightFactor(sim.activeEvents, sim.tick, p.x, p.z);
    const room = Math.max(0, 1 - p.energy / ph.maxEnergy);
    let growth = potential * (p.energy + 1) * room;
    const need = growth * P.plantNutrientPerE;
    if (need > nutr) growth = nutr / P.plantNutrientPerE;
    env.nutrients[i] = Math.max(0, nutr - growth * P.plantNutrientPerE);

    const stress = tf < 0.25 ? (0.25 - tf) * 4 : 0;
    const drought = wf < 0.2 ? (0.2 - wf) * 5 : 0;
    const resp = Math.min(p.energy, P.plantRespiration * p.energy * (1.2 - 0.4 * ph.metabolicEfficiency) * (1 + 0.3 * g[G.lifespan]) * (1 + 2 * stress + 1.5 * drought));
    p.energy += growth - resp;
    sim.ledger.photosynthesis += growth;
    sim.ledger.respiration += resp;

    if (p.energy < P.plantMinViable) {
      const t = env.temperature[i];
      const cause = stress > drought ? (t > ph.thermalOptimum ? DeathCause.Heat : DeathCause.Cold) : drought > 0 ? DeathCause.Dehydration : DeathCause.Starvation;
      sim.kill(p, cause);
      continue;
    }

    // Seed dispersal.
    if (p.cooldown > 0) p.cooldown--;
    else if (p.age >= ph.maturityAge && p.energy > ph.maxEnergy * (0.75 - 0.35 * ph.reproductionDrive) && p.energy > P.plantSeedCost * 2) {
      if (rng.next() < P.plantSeedChance * (0.5 + ph.reproductionDrive) * 3) {
        disperseSeed(sim, p, i);
        p.cooldown = ph.gestation;
      }
    }
  }
}

function disperseSeed(sim: Simulation, p: Organism, cell: number): void {
  const { env, rng } = sim;
  const cost = P.plantSeedCost * sim.lab.reproductionCost;
  p.energy -= cost;
  const a = rng.next() * Math.PI * 2;
  const r = 1 + rng.next() * p.ph.dispersal;
  const x = Math.floor(p.x + Math.cos(a) * r) + 0.5;
  const z = Math.floor(p.z + Math.sin(a) * r) + 0.5;
  const n = env.size;
  let established = false;
  if (x > 0 && z > 0 && x < n && z < n) {
    const ci = Math.floor(z) * n + Math.floor(x);
    if (!env.isWater[ci] && !sim.plantAt[ci]) {
      const genome = p.genome.slice();
      mutate(genome, rng, sim.lab.mutationRate);
      const child = createOrganism(sim, Kind.Plant, genome, x, z, {
        speciesId: p.speciesId,
        generation: p.generation + 1,
        parentA: p.id,
        energy: Math.min(P.plantSeedlingEnergy, cost),
      });
      // Reserve the cell immediately so two seeds cannot share it.
      sim.plantAt[ci] = child.id;
      sim.newborns.push(child);
      p.offspring++;
      env.detritus[cell] += cost - child.energy;
      established = true;
    }
  }
  if (!established) env.detritus[cell] += cost;
}
