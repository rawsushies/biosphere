import { SAVE_FORMAT_VERSION, Kind } from '../simulation/core/constants';
import { DEFAULT_CONFIG, DEFAULT_LAB, type SimSnapshot, type WorldConfig, type InterventionRecord } from '../simulation/core/types';

/**
 * Versioned save format.
 *
 * v1: initial format (no river channels, no derived climate fields).
 * v2: adds env.river and the derived climate arrays (temperature, sunlight,
 *     waterDist, isWater, biome, waterLevel, rainfactor) so restoration is
 *     exact without recomputation.
 *
 * `validateSnapshot` migrates older versions forward, then validates every
 * field, throwing a SaveFormatError describing the first problem found.
 */
export class SaveFormatError extends Error {
  constructor(message: string) {
    super(`Invalid save: ${message}`);
    this.name = 'SaveFormatError';
  }
}

type AnyRecord = Record<string, unknown>;

const isObj = (v: unknown): v is AnyRecord => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function req(cond: boolean, msg: string): asserts cond {
  if (!cond) throw new SaveFormatError(msg);
}

function toF32(v: unknown, len: number, name: string): Float32Array {
  if (v instanceof Float32Array) {
    req(v.length === len, `${name} has length ${v.length}, expected ${len}`);
    for (let i = 0; i < v.length; i++) req(Number.isFinite(v[i]), `${name}[${i}] is not finite`);
    return v;
  }
  req(Array.isArray(v) || ArrayBuffer.isView(v), `${name} is not an array`);
  const a = Float32Array.from(v as ArrayLike<number>);
  req(a.length === len, `${name} has length ${a.length}, expected ${len}`);
  for (let i = 0; i < a.length; i++) req(Number.isFinite(a[i]), `${name}[${i}] is not finite`);
  return a;
}

function toU8(v: unknown, len: number, name: string): Uint8Array {
  req(Array.isArray(v) || ArrayBuffer.isView(v), `${name} is not an array`);
  const a = v instanceof Uint8Array ? v : Uint8Array.from(v as ArrayLike<number>);
  req(a.length === len, `${name} has length ${a.length}, expected ${len}`);
  return a;
}

export const MIGRATIONS: Record<number, (s: AnyRecord) => AnyRecord> = {
  1: (s) => {
    const env = { ...(s.env as AnyRecord) };
    const cfg = s.config as AnyRecord;
    const n = Number(cfg.size);
    env.river = new Uint8Array(n * n);
    env.temperature = new Float32Array(0);
    env.sunlight = new Float32Array(0);
    env.waterDist = new Float32Array(0);
    env.isWater = new Uint8Array(0);
    env.biome = new Uint8Array(0);
    env.waterLevel = 0;
    env.rainfactor = 1;
    return { ...s, env, version: 2 };
  },
};

export function migrate(raw: unknown): AnyRecord {
  req(isObj(raw), 'snapshot is not an object');
  let s = raw;
  req(fin(s.version), 'missing version');
  req((s.version as number) <= SAVE_FORMAT_VERSION, `save version ${s.version} is newer than supported ${SAVE_FORMAT_VERSION}`);
  while ((s.version as number) < SAVE_FORMAT_VERSION) {
    const step = MIGRATIONS[s.version as number];
    req(!!step, `no migration from version ${s.version}`);
    s = step(s);
  }
  return s;
}

export function validateConfig(c: unknown): WorldConfig {
  req(isObj(c), 'config missing');
  const cfg = { ...DEFAULT_CONFIG, ...c } as WorldConfig;
  req(typeof cfg.name === 'string' && cfg.name.length <= 80, 'config.name invalid');
  req(typeof cfg.seed === 'string' && cfg.seed.length <= 80, 'config.seed invalid');
  req(Number.isInteger(cfg.size) && cfg.size >= 32 && cfg.size <= 192, 'config.size out of range');
  for (const k of ['seaLevel', 'baseTemperature', 'seasonality', 'rainfall', 'initialPlants', 'initialHerbivores', 'initialPredators', 'maxAnimals'] as const) {
    req(fin(cfg[k]), `config.${k} invalid`);
  }
  return cfg;
}

export function validateSnapshot(raw: unknown): SimSnapshot {
  const s = migrate(raw);
  const config = validateConfig(s.config);
  const N = config.size * config.size;
  req(Number.isInteger(s.tick) && (s.tick as number) >= 0, 'tick invalid');
  req(Array.isArray(s.rng) && s.rng.length === 4 && s.rng.every((v) => Number.isInteger(v)), 'rng state invalid');
  for (const k of ['nextOrganismId', 'nextSpeciesId', 'nextEventId', 'interventionSeq', 'statsInterval'] as const) {
    req(Number.isInteger(s[k]) && (s[k] as number) >= 0, `${k} invalid`);
  }
  req(isObj(s.env), 'env missing');
  const e = s.env;
  const derivedLen = (e.temperature as ArrayLike<number> | undefined)?.length ?? 0;
  const hasDerived = derivedLen === N;
  const env: SimSnapshot['env'] = {
    elevation: toF32(e.elevation, N, 'env.elevation'),
    baseFertility: toF32(e.baseFertility, N, 'env.baseFertility'),
    river: toU8(e.river, N, 'env.river'),
    moisture: toF32(e.moisture, N, 'env.moisture'),
    nutrients: toF32(e.nutrients, N, 'env.nutrients'),
    detritus: toF32(e.detritus, N, 'env.detritus'),
    waterBoost: toF32(e.waterBoost, N, 'env.waterBoost'),
    temperature: hasDerived ? toF32(e.temperature, N, 'env.temperature') : new Float32Array(0),
    sunlight: hasDerived ? toF32(e.sunlight, N, 'env.sunlight') : new Float32Array(0),
    waterDist: hasDerived ? toF32(e.waterDist, N, 'env.waterDist') : new Float32Array(0),
    isWater: hasDerived ? toU8(e.isWater, N, 'env.isWater') : new Uint8Array(0),
    biome: hasDerived ? toU8(e.biome, N, 'env.biome') : new Uint8Array(0),
    waterLevel: fin(e.waterLevel) ? e.waterLevel : config.seaLevel,
    rainfactor: fin(e.rainfactor) ? e.rainfactor : 1,
  };
  for (let i = 0; i < N; i++) req(env.detritus[i] >= 0, 'negative detritus');

  req(Array.isArray(s.organisms), 'organisms missing');
  const ids = new Set<number>();
  const orgs = (s.organisms as AnyRecord[]).map((o, idx) => {
    req(isObj(o), `organism ${idx} invalid`);
    req(Number.isInteger(o.id) && (o.id as number) > 0 && (o.id as number) < (s.nextOrganismId as number), `organism ${idx} id invalid`);
    req(!ids.has(o.id as number), `duplicate organism id ${o.id}`);
    ids.add(o.id as number);
    req(o.kind === Kind.Plant || o.kind === Kind.Herbivore || o.kind === Kind.Predator, `organism ${o.id} kind invalid`);
    for (const k of ['x', 'z', 'energy', 'health', 'hydration', 'age', 'heading', 'cooldown'] as const) req(fin(o[k]), `organism ${o.id}.${k} not finite`);
    req((o.x as number) >= 0 && (o.x as number) <= config.size && (o.z as number) >= 0 && (o.z as number) <= config.size, `organism ${o.id} out of bounds`);
    req((o.energy as number) >= 0, `organism ${o.id} negative energy`);
    req(Array.isArray(o.genome), `organism ${o.id} genome invalid`);
    req(o.alive === true, `organism ${o.id} is not alive`);
    return o;
  }) as unknown as SimSnapshot['organisms'];

  req(Array.isArray(s.species), 'species missing');
  const speciesIds = new Set<number>();
  for (const sp of s.species as AnyRecord[]) {
    req(isObj(sp) && Number.isInteger(sp.id) && typeof sp.name === 'string', 'species record invalid');
    req(Array.isArray(sp.centroid), `species ${sp.id} centroid invalid`);
    speciesIds.add(sp.id as number);
  }
  for (const o of orgs) req(speciesIds.has(o.speciesId), `organism ${o.id} references unknown species ${o.speciesId}`);
  // Population counts must agree with the organism list.
  const counts = new Map<number, number>();
  for (const o of orgs) counts.set(o.speciesId, (counts.get(o.speciesId) ?? 0) + 1);
  for (const sp of s.species as AnyRecord[]) {
    req((counts.get(sp.id as number) ?? 0) === sp.population, `species ${sp.id} population mismatch`);
  }

  for (const k of ['activeEvents', 'eventHistory', 'log', 'history', 'interventions'] as const) req(Array.isArray(s[k]), `${k} missing`);
  req(isObj(s.ledger), 'ledger missing');
  req(isObj(s.counters), 'counters missing');

  return {
    ...(s as unknown as SimSnapshot),
    version: SAVE_FORMAT_VERSION,
    config,
    lab: { ...DEFAULT_LAB, ...(isObj(s.lab) ? s.lab : {}) },
    env,
    organisms: orgs,
  };
}

/** A portable, replayable experiment protocol (config + interventions). */
export interface ExperimentProtocol {
  format: 'biosphere-zero-experiment';
  version: 1;
  name: string;
  config: WorldConfig;
  interventions: InterventionRecord[];
  untilTick: number;
  finalHash?: string;
}

export function validateExperiment(raw: unknown): ExperimentProtocol {
  req(isObj(raw) && raw.format === 'biosphere-zero-experiment', 'not an experiment file');
  req(raw.version === 1, 'unsupported experiment version');
  const config = validateConfig(raw.config);
  req(Array.isArray(raw.interventions), 'interventions missing');
  for (const r of raw.interventions as AnyRecord[]) {
    req(isObj(r) && Number.isInteger(r.tick) && Number.isInteger(r.seq) && isObj(r.command), 'intervention record invalid');
  }
  req(Number.isInteger(raw.untilTick) && (raw.untilTick as number) >= 0, 'untilTick invalid');
  return {
    format: 'biosphere-zero-experiment',
    version: 1,
    name: typeof raw.name === 'string' ? raw.name.slice(0, 80) : 'Experiment',
    config,
    interventions: raw.interventions as InterventionRecord[],
    untilTick: raw.untilTick as number,
    finalHash: typeof raw.finalHash === 'string' ? raw.finalHash : undefined,
  };
}
