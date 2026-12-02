import { Kind } from '../core/constants';
import type { KindSample, StatsSample } from '../core/types';
import { GENE_COUNT, GENES, TRAIT_COUNT, traitVector } from '../evolution/genome';
import type { Simulation } from '../core/simulation';

const TRAIT_GENE_IDX = GENES.map((g, i) => (g.neutral ? -1 : i)).filter((i) => i >= 0);

/**
 * Build one statistics sample. Definitions (also in SIMULATION_RULES.md §8):
 *  - population: living organisms of the kind at sample time.
 *  - species: extant species records of the kind (population > 0).
 *  - births / deaths: events since the previous sample (exact counters).
 *  - biomass: Σ(stored energy + body structure) of living organisms, in E.
 *  - meanAgeAtDeath: mean age (ticks) of organisms that died in the interval.
 *  - diversity: mean over trait genes of the population standard deviation
 *    of the normalised gene value (0 = clonal).
 *  - traitMeans: mean phenotype values in TRAIT_KEYS order.
 */
export function collectSample(sim: Simulation): StatsSample {
  const sums: number[][] = [0, 1, 2].map(() => new Array(TRAIT_COUNT).fill(0));
  const geneSum = [0, 1, 2].map(() => new Float64Array(GENE_COUNT));
  const geneSq = [0, 1, 2].map(() => new Float64Array(GENE_COUNT));
  const pop = [0, 0, 0];
  const biomass = [0, 0, 0];
  for (const o of sim.organisms) {
    if (!o.alive) continue;
    const k = o.kind;
    pop[k]++;
    biomass[k] += o.energy + o.ph.structure;
    const tv = traitVector(o.ph, o.genome);
    const s = sums[k];
    for (let i = 0; i < TRAIT_COUNT; i++) s[i] += tv[i];
    const gs = geneSum[k], gq = geneSq[k];
    for (const gi of TRAIT_GENE_IDX) {
      const v = o.genome[gi];
      gs[gi] += v;
      gq[gi] += v * v;
    }
  }
  const species = [0, 0, 0];
  for (const r of sim.species.records.values()) if (r.extinctTick < 0 && r.population > 0) species[r.kind]++;

  const c = sim.counters;
  const kinds: KindSample[] = [Kind.Plant, Kind.Herbivore, Kind.Predator].map((k) => {
    let div = 0;
    if (pop[k] > 1) {
      for (const gi of TRAIT_GENE_IDX) {
        const m = geneSum[k][gi] / pop[k];
        div += Math.sqrt(Math.max(0, geneSq[k][gi] / pop[k] - m * m));
      }
      div /= TRAIT_GENE_IDX.length;
    }
    return {
      population: pop[k],
      species: species[k],
      births: c.births[k],
      deaths: c.deaths[k],
      biomass: biomass[k],
      meanAgeAtDeath: c.deaths[k] > 0 ? c.ageAtDeathSum[k] / c.deaths[k] : NaN,
      diversity: div,
      traitMeans: pop[k] > 0 ? sums[k].map((v) => v / pop[k]) : new Array(TRAIT_COUNT).fill(NaN),
    };
  });

  // Environment means over all cells (temperature/moisture over land only).
  const env = sim.env;
  const N = env.size * env.size;
  let tSum = 0, mSum = 0, land = 0, water = 0, det = 0, nut = 0, covered = 0;
  for (let i = 0; i < N; i++) {
    det += env.detritus[i];
    if (env.isWater[i]) { water++; continue; }
    land++;
    tSum += env.temperature[i];
    mSum += env.moisture[i];
    nut += env.nutrients[i];
    if (sim.plantAt[i]) covered++;
  }
  const sample: StatsSample = {
    tick: sim.tick,
    interval: sim.tick - c.lastSampleTick,
    kinds,
    deathCauses: c.deathCauses.slice(),
    meanTemperature: land ? tSum / land : NaN,
    meanMoisture: land ? mSum / land : NaN,
    waterFraction: water / N,
    detritus: det,
    meanNutrients: land ? nut / land : NaN,
    vegetationCover: land ? covered / land : 0,
    predatorPreyRatio: pop[Kind.Herbivore] > 0 ? pop[Kind.Predator] / pop[Kind.Herbivore] : NaN,
  };
  // Reset interval counters.
  c.births = [0, 0, 0];
  c.deaths = [0, 0, 0];
  c.ageAtDeathSum = [0, 0, 0];
  c.deathCauses = new Array(c.deathCauses.length).fill(0);
  return sample;
}
