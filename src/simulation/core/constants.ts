/**
 * Simulation time base and tunable ecological constants.
 *
 * One tick is the fixed simulation step. All rates below are per tick unless
 * stated otherwise. Units of energy are abstract "energy units" (E).
 */
export const SAVE_FORMAT_VERSION = 2;

export const TICKS_PER_DAY = 10;
export const DAYS_PER_SEASON = 20;
export const SEASONS_PER_YEAR = 4;
export const DAYS_PER_YEAR = DAYS_PER_SEASON * SEASONS_PER_YEAR; // 80
export const TICKS_PER_YEAR = TICKS_PER_DAY * DAYS_PER_YEAR; // 800

/** Statistics are sampled every N ticks (doubles when history is compacted). */
export const STATS_BASE_INTERVAL = TICKS_PER_DAY;
export const HISTORY_CAPACITY = 1200;
export const EVENT_LOG_CAPACITY = 500;
export const SPECIES_RECORD_CAPACITY = 1500;

export const SPATIAL_CELL = 4; // world units per spatial-hash bucket

export enum Kind {
  Plant = 0,
  Herbivore = 1,
  Predator = 2,
}
export const KIND_NAMES = ['Producer', 'Herbivore', 'Predator'] as const;
export const ANIMAL_KINDS = [Kind.Herbivore, Kind.Predator] as const;
export const ALL_KINDS = [Kind.Plant, Kind.Herbivore, Kind.Predator] as const;

export const P = {
  // --- Producers -----------------------------------------------------------
  plantPhotoRate: 0.055, // logistic growth rate at ideal conditions
  plantSeedlingEnergy: 2.2,
  plantMinViable: 0.4,
  plantRespiration: 0.004, // fraction of biomass per tick
  plantNutrientPerE: 0.006, // soil nutrient consumed per E fixed
  plantSeedCost: 2.6, // energy cost per seed attempt (seedling energy + overhead)
  plantSeedChance: 0.012,

  // --- Animals -------------------------------------------------------------
  basalRate: 0.04, // × mass^0.75
  fixedUpkeep: 0.02, // E per tick regardless of size
  moveCost: 0.8, // × mass^0.75 × v²
  energyPerMass: 24, // max energy = energyPerMass × mass × storage multiplier
  structurePerMass: 6, // non-metabolisable body energy built at birth
  herbivoreAssimilation: 0.62, // at mid size; larger guts digest better (Jarman–Bell)
  predatorAssimilation: 0.85,
  herbivoreBite: 1.15, // × mass^0.75 E per feeding tick
  predatorGulp: 6.0, // × mass^0.75 E per feeding tick
  thirstRate: 0.0019,
  drinkRate: 0.12,
  dehydrationDamage: 0.012,
  thermalDamage: 0.0006,
  drowningDamage: 0.08,
  healthRegen: 0.0015,
  restMetabolism: 0.65,
  reproductionReserve: 0.22, // fraction of max energy a parent must retain
  offspringStartFraction: 0.32, // of child's max energy
  decisionInterval: 3,

  // --- Speciation ----------------------------------------------------------
  speciationThreshold: 0.06, // min centroid distance for a split
  mateCompatibility: 0.12, // max individual distance for fertile mating

  // --- Mutation ------------------------------------------------------------
  mutationProbability: 0.09, // per gene per birth at lab multiplier 1
  mutationSigma: 0.055,

  // --- Soil & decomposition -----------------------------------------------
  decompositionRate: 0.006, // fraction of detritus per tick at ideal conditions
  nutrientReturn: 0.02, // nutrient per E decomposed
  nutrientWeathering: 0.0005, // passive fertility regeneration per tick
  nutrientCap: 1.6,
} as const;
