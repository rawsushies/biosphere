import type {
  EnergyLedger, EnvEvent, Intervention, InterventionRecord, LabParams, LogEntry, SimSnapshot, StatsSample, WorldConfig,
} from '../simulation/core/types';

/** Packed per-organism render record, stride ORG_STRIDE floats. */
export const ORG_STRIDE = 14;
export const O = {
  id: 0, kind: 1, x: 2, z: 3, heading: 4, size: 5, hue: 6, pattern: 7, camouflage: 8,
  aggression: 9, energy: 10, action: 11, species: 12, speed: 13,
} as const;

export interface StaticWorld {
  size: number;
  elevation: Float32Array;
  river: Uint8Array;
  baseFertility: Float32Array;
}

export interface EnvFrame {
  tick: number;
  waterLevel: number;
  isWater: Uint8Array;
  biome: Uint8Array;
  moisture: Float32Array;
  temperature: Float32Array;
  nutrients: Float32Array;
  waterBoost: Float32Array;
}

export interface SpeciesSummary {
  id: number;
  kind: number;
  name: string;
  parentId: number;
  originTick: number;
  extinctTick: number;
  population: number;
  peakPopulation: number;
  totalBorn: number;
  hue: number;
  meanGeneration: number;
  centroid: number[];
}

export interface OrganismDetail {
  id: number;
  kind: number;
  speciesId: number;
  speciesName: string;
  genome: number[];
  traits: number[];
  generation: number;
  parentA: number;
  parentB: number;
  birthTick: number;
  x: number;
  z: number;
  energy: number;
  maxEnergy: number;
  structure: number;
  hydration: number;
  health: number;
  age: number;
  lifespan: number;
  maturityAge: number;
  action: number;
  cooldown: number;
  offspring: number;
  kills: number;
  eaten: number;
  basalCost: number;
  alive: boolean;
  deathCause: number;
  cellTemperature: number;
  thermalOptimum: number;
  thermalTolerance: number;
  ancestry: { id: number; generation: number; speciesId: number }[];
}

export interface CellInfo {
  x: number;
  z: number;
  elevation: number;
  isWater: boolean;
  river: boolean;
  biome: number;
  temperature: number;
  moisture: number;
  sunlight: number;
  nutrients: number;
  detritus: number;
  plantId: number;
  plantEnergy: number;
  animalsNearby: number;
}

export interface StatsPayload {
  tick: number;
  history: StatsSample[]; // full history (bounded) when `fullHistory`, else samples appended since last
  fullHistory: boolean;
  species: SpeciesSummary[];
  log: LogEntry[];
  activeEvents: EnvEvent[];
  eventHistory: EnvEvent[];
  lab: LabParams;
  ledger: EnergyLedger;
  totalEnergy: number;
  interventions: InterventionRecord[];
  totals: { births: number[]; deaths: number[]; peak: number[] };
  config: WorldConfig;
  statsInterval: number;
}

export type ToWorker =
  | { type: 'create'; config: WorldConfig }
  | { type: 'load'; snapshot: SimSnapshot }
  | { type: 'replay'; config: WorldConfig; interventions: InterventionRecord[]; untilTick: number }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'step'; ticks: number }
  | { type: 'speed'; multiplier: number }
  | { type: 'command'; command: Intervention }
  | { type: 'select'; id: number | null }
  | { type: 'cell'; x: number; z: number }
  | { type: 'snapshot'; requestId: number }
  | { type: 'hash'; requestId: number };

export type FromWorker =
  | { type: 'ready'; world: StaticWorld; config: WorldConfig; tick: number }
  | { type: 'frame'; tick: number; count: number; data: Float32Array; density: Uint16Array; densityCols: number; env?: EnvFrame }
  | { type: 'stats'; payload: StatsPayload }
  | { type: 'detail'; detail: OrganismDetail | null }
  | { type: 'cell'; info: CellInfo }
  | { type: 'snapshot'; requestId: number; snapshot: SimSnapshot }
  | { type: 'hash'; requestId: number; hash: string; tick: number }
  | { type: 'status'; running: boolean; speed: number; actualTps: number; msPerTick: number; replaying: boolean; replayTarget: number }
  | { type: 'error'; message: string };

/** Base simulation rate at 1× speed. */
export const BASE_TPS = 20;
export const SPEED_STEPS = [0.25, 0.5, 1, 2, 4, 8, 16, 32];
