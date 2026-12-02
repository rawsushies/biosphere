import { Kind, P, TICKS_PER_YEAR } from '../core/constants';
import { clamp01, lerp } from '../core/math';
import type { Rng } from '../core/rng';
import type { Phenotype } from '../core/types';

/**
 * Genome layout. Every gene is a normalised value in [0, 1] stored in a
 * Float32Array. Expression into phenotype values happens in `express()`.
 *
 * To add a trait: append a GeneDef (never reorder), give it a default for
 * migrations, and read it in `express()`. Saved genomes shorter than
 * GENE_COUNT are padded with defaults by `normalizeGenome()`.
 */
export interface GeneDef {
  key: string;
  label: string;
  /** Neutral markers do not affect fitness; they record drift & ancestry. */
  neutral: boolean;
  /** Weight in genetic distance (species clustering, mate compatibility). */
  weight: number;
  defaultValue: number;
}

export const GENES: readonly GeneDef[] = [
  { key: 'size', label: 'Body size', neutral: false, weight: 1, defaultValue: 0.5 },
  { key: 'speed', label: 'Movement speed', neutral: false, weight: 1, defaultValue: 0.5 },
  { key: 'vision', label: 'Vision range', neutral: false, weight: 1, defaultValue: 0.5 },
  { key: 'metabolism', label: 'Metabolic efficiency', neutral: false, weight: 1, defaultValue: 0.5 },
  { key: 'thermalOptimum', label: 'Temperature optimum', neutral: false, weight: 1, defaultValue: 0.5 },
  { key: 'thermalTolerance', label: 'Temperature tolerance', neutral: false, weight: 1, defaultValue: 0.5 },
  { key: 'reproduction', label: 'Reproduction rate', neutral: false, weight: 1, defaultValue: 0.5 },
  { key: 'lifespan', label: 'Lifespan', neutral: false, weight: 1, defaultValue: 0.5 },
  { key: 'camouflage', label: 'Camouflage', neutral: false, weight: 1, defaultValue: 0.3 },
  { key: 'aggression', label: 'Aggression', neutral: false, weight: 1, defaultValue: 0.4 },
  { key: 'storage', label: 'Energy storage', neutral: false, weight: 1, defaultValue: 0.5 },
  { key: 'hue', label: 'Pigment hue (marker)', neutral: true, weight: 0.8, defaultValue: 0.5 },
  { key: 'pattern', label: 'Pattern (marker)', neutral: true, weight: 0.6, defaultValue: 0.5 },
  { key: 'markerA', label: 'Neutral marker A', neutral: true, weight: 0.6, defaultValue: 0.5 },
  { key: 'markerB', label: 'Neutral marker B', neutral: true, weight: 0.6, defaultValue: 0.5 },
];

export const GENE_COUNT = GENES.length;
export const G = Object.fromEntries(GENES.map((g, i) => [g.key, i])) as Record<string, number>;
/** The ten fitness-relevant traits, in display order. */
export const TRAIT_KEYS = GENES.filter((g) => !g.neutral).map((g) => g.key);
export const TRAIT_COUNT = TRAIT_KEYS.length;
const WEIGHT_SUM = GENES.reduce((s, g) => s + g.weight, 0);

export function newGenome(): Float32Array {
  const g = new Float32Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) g[i] = GENES[i].defaultValue;
  return g;
}

export function normalizeGenome(src: ArrayLike<number>): Float32Array {
  const g = newGenome();
  const n = Math.min(src.length, GENE_COUNT);
  for (let i = 0; i < n; i++) {
    const v = Number(src[i]);
    g[i] = Number.isFinite(v) ? clamp01(v) : GENES[i].defaultValue;
  }
  return g;
}

/** Reflect into [0,1] so that boundaries do not accumulate probability mass. */
function reflect01(v: number): number {
  if (v < 0) v = -v;
  if (v > 1) v = 2 - v;
  return clamp01(v);
}

/**
 * Apply mutation in place. Each gene mutates independently with probability
 * `P.mutationProbability × rateMultiplier`, by a Gaussian step of
 * `P.mutationSigma`. Returns the number of genes mutated.
 */
export function mutate(genome: Float32Array, rng: Rng, rateMultiplier: number): number {
  const p = Math.min(1, P.mutationProbability * Math.max(0, rateMultiplier));
  let count = 0;
  for (let i = 0; i < genome.length; i++) {
    if (rng.next() < p) {
      genome[i] = reflect01(genome[i] + rng.gaussian() * P.mutationSigma);
      count++;
    }
  }
  return count;
}

/** Uniform crossover: each gene copied from parent A or B with p = 0.5. */
export function crossover(a: Float32Array, b: Float32Array, rng: Rng): Float32Array {
  const child = new Float32Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) child[i] = rng.next() < 0.5 ? a[i] : b[i];
  return child;
}

/** Weighted RMS distance between genomes, in [0, 1]. */
export function geneticDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < GENE_COUNT; i++) {
    const d = a[i] - b[i];
    s += GENES[i].weight * d * d;
  }
  return Math.sqrt(s / WEIGHT_SUM);
}

/**
 * Gene → phenotype expression. Producers reuse the same genome but express a
 * subset differently (speed → seed dispersal, camouflage → chemical defence).
 */
export function express(g: Float32Array, kind: Kind): Phenotype {
  const gv = (k: string) => g[G[k]];
  if (kind === Kind.Plant) {
    const size = lerp(0.5, 1.8, gv('size'));
    const storage = lerp(0.7, 1.4, gv('storage'));
    const maxEnergy = 22 * size * size * storage;
    const eff = gv('metabolism');
    return {
      size,
      mass: size * size,
      maxSpeed: 0,
      vision: 0,
      metabolicEfficiency: eff,
      thermalOptimum: lerp(-5, 38, gv('thermalOptimum')),
      thermalTolerance: lerp(4, 16, gv('thermalTolerance')),
      reproductionDrive: gv('reproduction'),
      litterSize: 1,
      gestation: Math.round(lerp(140, 40, gv('reproduction'))),
      maturityAge: Math.round(lerp(60, 200, gv('size'))),
      lifespan: Math.round(lerp(0.8, 4.5, gv('lifespan')) * TICKS_PER_YEAR),
      camouflage: 0,
      aggression: 0,
      maxEnergy,
      structure: 0,
      basalCost: 0,
      offspringEnergy: P.plantSeedlingEnergy,
      dispersal: lerp(1.5, 7, gv('speed')),
      defense: gv('camouflage') * 0.9,
      hue: gv('hue'),
      pattern: gv('pattern'),
    };
  }

  const isPred = kind === Kind.Predator;
  const size = isPred ? lerp(0.6, 2.1, gv('size')) : lerp(0.6, 2.0, gv('size'));
  const mass = size * size * size;
  const eff = gv('metabolism');
  const storageMult = lerp(0.6, 1.8, gv('storage'));
  const maxEnergy = P.energyPerMass * mass * storageMult;
  const vision = lerp(isPred ? 4 : 3, isPred ? 16 : 13, gv('vision'));
  const tol = lerp(3, 15, gv('thermalTolerance'));
  const lifespanYears = isPred ? lerp(1.0, 4.2, gv('lifespan')) : lerp(0.8, 3.6, gv('lifespan'));
  // Efficiency trades against peak locomotor output.
  const maxSpeed = lerp(0.08, isPred ? 0.42 : 0.36, gv('speed')) * (1 - 0.22 * eff) / Math.pow(size, 0.15);
  const repro = gv('reproduction');

  // Maintenance costs: bigger, keener, tougher, longer-lived bodies cost more.
  const upkeep =
    1 +
    0.35 * gv('vision') +
    0.25 * gv('thermalTolerance') +
    0.22 * gv('lifespan') +
    0.2 * gv('aggression') +
    0.12 * gv('camouflage') +
    0.1 * (storageMult - 0.6);
  // Allometric maintenance plus a fixed per-individual overhead (nervous system,
  // immune function) that penalises very small bodies.
  const basalCost = (P.basalRate * Math.pow(mass, 0.75) * (1.25 - 0.55 * eff) * upkeep + P.fixedUpkeep) * (isPred ? 0.62 : 1);

  const offspringMax = maxEnergy; // child has same expression scale as parent
  return {
    size,
    mass,
    maxSpeed,
    vision,
    metabolicEfficiency: eff,
    // Larger bodies retain heat: optimum shifts cooler (Bergmann-style trade-off).
    thermalOptimum: lerp(-8, 38, gv('thermalOptimum')) - 4 * (size - 1),
    thermalTolerance: tol,
    reproductionDrive: repro,
    litterSize: isPred ? (repro > 0.75 ? 3 : repro > 0.35 ? 2 : 1) : repro > 0.75 ? 3 : repro > 0.4 ? 2 : 1,
    gestation: Math.round(lerp(isPred ? 320 : 380, isPred ? 100 : 100, repro)),
    maturityAge: Math.round(lerp(0.16, 0.26, gv('size')) * TICKS_PER_YEAR * (isPred ? 1.2 : 1)),
    lifespan: Math.round(lifespanYears * TICKS_PER_YEAR),
    camouflage: gv('camouflage'),
    aggression: gv('aggression'),
    maxEnergy,
    structure: P.structurePerMass * mass,
    basalCost,
    // Predator young are altricial: born smaller in reserves, provisioned later by hunting.
    offspringEnergy: offspringMax * P.offspringStartFraction * lerp(1.25, 0.8, repro) * (isPred ? 0.5 : 1),
    dispersal: 0,
    defense: 0,
    hue: gv('hue'),
    pattern: gv('pattern'),
  };
}

/** Trait value in phenotype units, for statistics (same order as TRAIT_KEYS). */
export function traitVector(ph: Phenotype, g: Float32Array): number[] {
  if (ph.maxSpeed === 0 && ph.vision === 0) {
    // Producer expression: speed → seed dispersal (cells), camouflage → defence.
    return [ph.size, ph.dispersal, NaN, ph.metabolicEfficiency, ph.thermalOptimum, ph.thermalTolerance, g[G.reproduction], ph.lifespan / TICKS_PER_YEAR, ph.defense, NaN, ph.maxEnergy];
  }
  return [
    ph.size,
    ph.maxSpeed,
    ph.vision,
    ph.metabolicEfficiency,
    ph.thermalOptimum,
    ph.thermalTolerance,
    g[G.reproduction],
    ph.lifespan / TICKS_PER_YEAR,
    g[G.camouflage],
    g[G.aggression],
    ph.maxEnergy,
  ];
}

export const TRAIT_UNITS = ['', 'u/tick', 'u', '', '°C', '±°C', '', 'yr', '', '', 'E'];

/** Display label of trait i for a kind (producers express some genes differently). */
export function traitLabel(kind: Kind, i: number): string {
  if (kind === Kind.Plant) {
    if (i === 1) return 'Seed dispersal';
    if (i === 8) return 'Chemical defence';
    if (i === 10) return 'Max biomass';
  }
  return GENES[i].label;
}

export function traitUnit(kind: Kind, i: number): string {
  if (kind === Kind.Plant && i === 1) return 'cells';
  return TRAIT_UNITS[i];
}
