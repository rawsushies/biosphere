import type { Kind } from './constants';
import type { RngState } from './rng';

export interface WorldConfig {
  name: string;
  seed: string;
  /** Cells per side. The world is size × size cells; one cell = 1 world unit. */
  size: number;
  /** Fraction of elevation range submerged at baseline (0.15–0.6). */
  seaLevel: number;
  /** Mean annual temperature at sea level and mid-latitude, °C. */
  baseTemperature: number;
  /** Seasonal temperature amplitude, °C. */
  seasonality: number;
  /** Rainfall multiplier (0.2–2). */
  rainfall: number;
  initialPlants: number;
  initialHerbivores: number;
  initialPredators: number;
  /** Hard cap on living animals (graceful degradation: births blocked at cap). */
  maxAnimals: number;
}

export const DEFAULT_CONFIG: WorldConfig = {
  name: 'Genesis Basin',
  seed: 'biosphere-zero',
  size: 96,
  seaLevel: 0.34,
  baseTemperature: 17,
  seasonality: 7,
  rainfall: 1,
  initialPlants: 2600,
  initialHerbivores: 260,
  initialPredators: 30,
  maxAnimals: 2500,
};

/** Experiment parameters that interventions can change at runtime. */
export interface LabParams {
  temperatureOffset: number; // °C added globally
  waterLevelOffset: number; // elevation units added to water level
  vegetationGrowth: number; // multiplier on plant growth
  nutrientAvailability: number; // multiplier on soil weathering & cap
  mutationRate: number; // multiplier on mutation probability
  reproductionCost: number; // multiplier on offspring energy cost
  naturalEvents: number; // 0 = off, 1 = on
  eventFrequency: number; // multiplier on natural event probability
}

export const DEFAULT_LAB: LabParams = {
  temperatureOffset: 0,
  waterLevelOffset: 0,
  vegetationGrowth: 1,
  nutrientAvailability: 1,
  mutationRate: 1,
  reproductionCost: 1,
  naturalEvents: 1,
  eventFrequency: 1,
};

export enum Action {
  Idle = 0,
  Search = 1,
  Forage = 2,
  Hunt = 3,
  Flee = 4,
  Rest = 5,
  Migrate = 6,
  Mate = 7,
  Drink = 8,
  Grow = 9, // producers
}
export const ACTION_NAMES = ['Idle', 'Search', 'Forage', 'Hunt', 'Flee', 'Rest', 'Migrate', 'Mate', 'Drink', 'Grow'];

export enum DeathCause {
  None = 0,
  Starvation = 1,
  Dehydration = 2,
  OldAge = 3,
  Predation = 4,
  Heat = 5,
  Cold = 6,
  Grazed = 7,
  Drowned = 8,
  Fire = 9,
  Disease = 10,
  Injury = 11,
  Culled = 12,
}
export const DEATH_CAUSE_NAMES = [
  'None', 'Starvation', 'Dehydration', 'Old age', 'Predation', 'Heat stress', 'Cold stress',
  'Grazed', 'Drowned', 'Fire', 'Disease', 'Injury', 'Culled',
];

/** Derived (non-saved) expression of a genome for a given kind. */
export interface Phenotype {
  size: number;
  mass: number;
  maxSpeed: number; // world units per tick
  vision: number; // world units
  metabolicEfficiency: number; // 0–1
  thermalOptimum: number; // °C
  thermalTolerance: number; // ± °C before stress
  reproductionDrive: number; // 0–1
  litterSize: number;
  gestation: number; // ticks between reproductions
  maturityAge: number; // ticks
  lifespan: number; // ticks
  camouflage: number; // 0–1
  aggression: number; // 0–1
  maxEnergy: number;
  structure: number; // body energy built at birth
  basalCost: number; // E per tick at rest-free baseline
  offspringEnergy: number; // starting energy of each child
  dispersal: number; // producers: seed range (cells)
  defense: number; // producers: anti-herbivore compounds 0–1
  hue: number; // 0–1 marker
  pattern: number; // 0–1 marker
}

export interface Organism {
  id: number;
  kind: Kind;
  speciesId: number;
  genome: Float32Array;
  generation: number;
  parentA: number; // 0 = none (founder)
  parentB: number;
  birthTick: number;
  x: number;
  z: number;
  heading: number;
  energy: number;
  hydration: number; // 0–1 (producers: unused, fixed 1)
  health: number; // 0–1
  age: number;
  action: Action;
  targetId: number; // organism id or -1; for producers unused
  targetX: number;
  targetZ: number;
  cooldown: number; // ticks until able to reproduce
  busy: number; // ticks of committed rest (prey handling / digestion)
  alive: boolean;
  deathCause: DeathCause;
  lastDamage: DeathCause;
  offspring: number;
  kills: number;
  eaten: number; // total E consumed
  ph: Phenotype;
}

export interface SpeciesRecord {
  id: number;
  kind: Kind;
  name: string;
  parentId: number; // 0 = root
  founderId: number;
  originTick: number;
  extinctTick: number; // -1 = extant
  population: number; // exact live count (incremental)
  peakPopulation: number;
  totalBorn: number;
  centroid: Float32Array; // mean genome of live members at last census
  hue: number;
  meanGeneration: number;
}

export type EventType = 'drought' | 'flood' | 'heatwave' | 'coldsnap' | 'wildfire' | 'blight' | 'epidemic';

export interface EnvEvent {
  id: number;
  type: EventType;
  startTick: number;
  endTick: number;
  intensity: number; // 0–1
  x: number;
  z: number;
  radius: number;
  source: 'natural' | 'user';
  targetSpeciesId: number; // epidemic target, else 0
}

export type LogCategory =
  | 'speciation' | 'extinction' | 'event' | 'intervention' | 'bottleneck' | 'radiation' | 'milestone' | 'system';

export interface LogEntry {
  tick: number;
  category: LogCategory;
  message: string;
  speciesId?: number;
}

export interface KindSample {
  population: number;
  species: number;
  births: number;
  deaths: number;
  biomass: number;
  meanAgeAtDeath: number; // ticks, NaN if no deaths in interval
  diversity: number; // mean per-gene standard deviation (trait genes)
  traitMeans: number[]; // phenotype-space means for TRAIT_KEYS
}

export interface StatsSample {
  tick: number;
  interval: number; // ticks covered by births/deaths counters
  kinds: KindSample[]; // indexed by Kind
  deathCauses: number[]; // indexed by DeathCause, within interval (all kinds)
  meanTemperature: number;
  meanMoisture: number;
  waterFraction: number;
  detritus: number;
  meanNutrients: number;
  vegetationCover: number;
  predatorPreyRatio: number; // predators / herbivores (NaN if no herbivores)
}

export interface EnergyLedger {
  photosynthesis: number;
  respiration: number;
  decomposition: number;
  introduced: number;
  removed: number;
}

export type Intervention =
  | { type: 'setLab'; key: keyof LabParams; value: number }
  | { type: 'water'; x: number; z: number; radius: number; amount: number }
  | { type: 'fertilize'; x: number; z: number; radius: number; amount: number }
  | { type: 'vegetation'; x: number; z: number; radius: number; density: number }
  | { type: 'event'; event: EventType; intensity: number; duration: number; x: number; z: number; radius: number }
  | { type: 'introduce'; kind: Kind; count: number; x: number; z: number; traits?: Partial<Record<string, number>>; fromSpeciesId?: number }
  | { type: 'cull'; x: number; z: number; radius: number; kind?: Kind; speciesId?: number };

export interface InterventionRecord {
  tick: number;
  seq: number;
  command: Intervention;
}

export interface EnvironmentState {
  size: number;
  elevation: Float32Array; // static, 0–1
  baseFertility: Float32Array; // static, 0–1
  river: Uint8Array; // static river channels (flow unless in deep drought)
  moisture: Float32Array; // dynamic 0–1
  temperature: Float32Array; // dynamic °C
  sunlight: Float32Array; // dynamic 0–1
  nutrients: Float32Array; // soil nutrient pool
  detritus: Float32Array; // dead organic energy per cell
  waterBoost: Float32Array; // user/event local water offset
  waterDist: Float32Array; // derived, distance to nearest water (cells)
  isWater: Uint8Array; // derived
  biome: Uint8Array; // derived
  waterLevel: number; // derived global water level
  rainfactor: number; // derived seasonal rain factor
}

export interface SimSnapshot {
  version: number;
  config: WorldConfig;
  tick: number;
  rng: RngState;
  nextOrganismId: number;
  nextSpeciesId: number;
  nextEventId: number;
  interventionSeq: number;
  lab: LabParams;
  env: {
    elevation: Float32Array;
    baseFertility: Float32Array;
    river: Uint8Array;
    moisture: Float32Array;
    nutrients: Float32Array;
    detritus: Float32Array;
    waterBoost: Float32Array;
    temperature: Float32Array;
    sunlight: Float32Array;
    waterDist: Float32Array;
    isWater: Uint8Array;
    biome: Uint8Array;
    waterLevel: number;
    rainfactor: number;
  };
  organisms: SavedOrganism[];
  species: SavedSpecies[];
  activeEvents: EnvEvent[];
  eventHistory: EnvEvent[];
  log: LogEntry[];
  history: StatsSample[];
  statsInterval: number;
  interventions: InterventionRecord[];
  ledger: EnergyLedger;
  counters: CounterState;
}

export interface CounterState {
  births: number[];
  deaths: number[];
  ageAtDeathSum: number[];
  deathCauses: number[];
  totalBirths: number[];
  totalDeaths: number[];
  peakPopulation: number[];
  lastSampleTick: number;
  recentPeak: number[];
  bottleneckFlag: number[];
}

export type SavedOrganism = Omit<Organism, 'ph' | 'genome'> & { genome: number[] };
export type SavedSpecies = Omit<SpeciesRecord, 'centroid'> & { centroid: number[] };
