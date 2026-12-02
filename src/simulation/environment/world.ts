import { DAYS_PER_YEAR, P, TICKS_PER_DAY, TICKS_PER_YEAR } from '../core/constants';
import { clamp, clamp01, smoothstep } from '../core/math';
import { Rng } from '../core/rng';
import type { EnvironmentState, LabParams, WorldConfig } from '../core/types';
import { Noise2D } from './noise';

export enum Biome {
  DeepWater = 0,
  ShallowWater = 1,
  Shore = 2,
  Desert = 3,
  Grassland = 4,
  Forest = 5,
  Wetland = 6,
  Tundra = 7,
  Rock = 8,
  Snow = 9,
}
export const BIOME_NAMES = ['Deep water', 'Shallow water', 'Shore', 'Desert', 'Grassland', 'Forest', 'Wetland', 'Tundra', 'Rock', 'Snow'];

/** Climate modifiers coming from active events. */
export interface ClimateModifiers {
  temperatureOffset: number;
  waterLevelOffset: number;
  rainMultiplier: number;
}

/** Temperature lapse: °C lost per unit of elevation above sea level. */
const LAPSE = 18;
/** Latitudinal gradient: °C difference between the north and south edges. */
const LATITUDE_SPAN = 14;

export function generateEnvironment(config: WorldConfig): EnvironmentState {
  const n = config.size;
  const root = Rng.fromSeed(`terrain:${config.seed}`);
  const elevNoise = new Noise2D(root.fork('elevation'));
  const ridgeNoise = new Noise2D(root.fork('ridge'));
  const fertNoise = new Noise2D(root.fork('fertility'));
  const N = n * n;
  const elevation = new Float32Array(N);
  const baseFertility = new Float32Array(N);
  const scale = 3.2 / n;
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const i = z * n + x;
      const nx = x * scale, nz = z * scale;
      let e = 0.5 + 0.5 * elevNoise.fbm(nx, nz, 5);
      const ridge = 1 - Math.abs(ridgeNoise.fbm(nx * 1.3 + 7, nz * 1.3 - 3, 4));
      e = e * 0.75 + ridge * ridge * 0.35;
      // Gentle radial falloff keeps a continuous landmass inside an ocean rim.
      const dx = x / (n - 1) - 0.5, dz = z / (n - 1) - 0.5;
      const r = Math.sqrt(dx * dx + dz * dz) * 2;
      e -= smoothstep(0.65, 1.15, r) * 0.45;
      elevation[i] = e;
      baseFertility[i] = clamp01(0.55 + 0.45 * fertNoise.fbm(nx * 2, nz * 2, 3));
    }
  }
  // Normalise elevation to [0, 1].
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < N; i++) {
    if (elevation[i] < lo) lo = elevation[i];
    if (elevation[i] > hi) hi = elevation[i];
  }
  for (let i = 0; i < N; i++) elevation[i] = (elevation[i] - lo) / (hi - lo || 1);
  const river = carveRivers(elevation, n, config.seaLevel, root.fork('rivers'));

  const env: EnvironmentState = {
    size: n,
    elevation,
    baseFertility,
    river,
    moisture: new Float32Array(N),
    temperature: new Float32Array(N),
    sunlight: new Float32Array(N),
    nutrients: new Float32Array(N),
    detritus: new Float32Array(N),
    waterBoost: new Float32Array(N),
    waterDist: new Float32Array(N),
    isWater: new Uint8Array(N),
    biome: new Uint8Array(N),
    waterLevel: config.seaLevel,
    rainfactor: 1,
  };
  for (let i = 0; i < N; i++) env.nutrients[i] = baseFertility[i];
  return env;
}

/**
 * Rivers: steepest-descent paths from seeded high-elevation sources to the
 * sea or a basin. Static channels; whether they carry water depends on rain.
 */
function carveRivers(elev: Float32Array, n: number, seaLevel: number, rng: Rng): Uint8Array {
  const river = new Uint8Array(n * n);
  const sources: number[] = [];
  for (let a = 0; a < 4000 && sources.length < Math.round(n / 7); a++) {
    const x = 4 + rng.int(n - 8), z = 4 + rng.int(n - 8);
    const i = z * n + x;
    if (elev[i] > seaLevel + 0.22 && elev[i] < seaLevel + 0.5) sources.push(i);
  }
  for (const s of sources) {
    let i = s;
    const visited = new Set<number>();
    for (let step = 0; step < n * 3; step++) {
      river[i] = 1;
      visited.add(i);
      if (elev[i] < seaLevel) break;
      const x = i % n, z = (i / n) | 0;
      let best = -1, bestE = Infinity;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if ((dx === 0 && dz === 0) || (dx !== 0 && dz !== 0)) continue; // 4-connected channels
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= n || nz >= n) continue;
        const j = nz * n + nx;
        if (visited.has(j)) continue;
        const e = elev[j] + rng.next() * 0.004;
        if (e < bestE) { bestE = e; best = j; }
      }
      if (best < 0) break;
      if (elev[best] > elev[i] + 0.025) break; // closed basin: the river ends in a marsh
      if (elev[best] > elev[i]) elev[best] = elev[i] - 0.0005; // gentle erosion over low sills
      i = best;
    }
  }
  return river;
}

/** Season phase in [0,1): 0 = start of spring. */
export function yearPhase(tick: number): number {
  return (tick % TICKS_PER_YEAR) / TICKS_PER_YEAR;
}

export function seasonIndex(tick: number): number {
  return Math.floor(yearPhase(tick) * 4) % 4;
}
export const SEASON_NAMES = ['Spring', 'Summer', 'Autumn', 'Winter'];

export function dayOfYear(tick: number): number {
  return Math.floor(tick / TICKS_PER_DAY) % DAYS_PER_YEAR;
}

/** Seasonal temperature anomaly in [-1, 1]; peaks mid-summer. */
export function seasonalWave(tick: number): number {
  return Math.sin((yearPhase(tick) - 0.125) * Math.PI * 2);
}

/**
 * Recompute water cells, distance-to-water, temperature, sunlight, moisture
 * and biome. Called once per simulated day (and at world creation / load).
 * `relax` controls how fast moisture approaches its equilibrium (1 = instant).
 */
export function updateClimate(
  env: EnvironmentState,
  config: WorldConfig,
  lab: LabParams,
  mods: ClimateModifiers,
  tick: number,
  relax: number,
): void {
  const n = env.size;
  const N = n * n;
  env.waterLevel = clamp(config.seaLevel + lab.waterLevelOffset + mods.waterLevelOffset, 0.02, 0.9);
  const season = seasonalWave(tick);
  const rain = config.rainfall * mods.rainMultiplier * (1 + 0.35 * Math.sin((yearPhase(tick) + 0.1) * Math.PI * 2));
  env.rainfactor = rain;
  const riversFlow = rain >= 0.3;
  for (let i = 0; i < N; i++) {
    const lake = env.elevation[i] < env.waterLevel + env.waterBoost[i];
    env.isWater[i] = lake || (riversFlow && env.river[i] === 1 && env.waterBoost[i] > -0.05) ? 1 : 0;
  }
  computeWaterDistance(env);

  const tOffset = config.baseTemperature + lab.temperatureOffset + mods.temperatureOffset;
  for (let z = 0; z < n; z++) {
    const lat = z / (n - 1) - 0.5; // -0.5 north (cold) .. +0.5 south (warm)
    const latTemp = lat * LATITUDE_SPAN;
    const sunLat = 0.75 + 0.25 * (lat + 0.5) + 0.2 * season * (0.6 + 0.4 * (lat + 0.5));
    for (let x = 0; x < n; x++) {
      const i = z * n + x;
      const above = Math.max(0, env.elevation[i] - env.waterLevel);
      const water = env.isWater[i] === 1;
      // Water bodies buffer seasonal swings.
      const seasonal = config.seasonality * season * (water ? 0.5 : 1);
      env.temperature[i] = tOffset + latTemp - LAPSE * above + seasonal;
      env.sunlight[i] = clamp01(sunLat * (1 - 0.25 * above));
      // Moisture equilibrium: proximity to water + rain − evaporation.
      const prox = water ? 1 : Math.exp(-env.waterDist[i] / 6);
      const evap = clamp01((env.temperature[i] - 8) / 40);
      const target = water ? 1 : clamp01(0.62 * prox + 0.32 * rain - 0.3 * evap + 0.08);
      env.moisture[i] += (target - env.moisture[i]) * relax;
      env.biome[i] = classifyBiome(env, i);
    }
  }
}

export function classifyBiome(env: EnvironmentState, i: number): Biome {
  const e = env.elevation[i];
  if (env.isWater[i]) {
    if (env.river[i] && env.elevation[i] >= env.waterLevel + env.waterBoost[i]) return Biome.ShallowWater;
    return env.waterLevel + env.waterBoost[i] - e > 0.06 ? Biome.DeepWater : Biome.ShallowWater;
  }
  const above = e - env.waterLevel;
  const t = env.temperature[i];
  const m = env.moisture[i];
  if (above > 0.42) return t < 2 ? Biome.Snow : Biome.Rock;
  if (above < 0.015) return Biome.Shore;
  if (t < 1) return Biome.Tundra;
  if (m > 0.78) return Biome.Wetland;
  if (m < 0.22 || (t > 30 && m < 0.35)) return Biome.Desert;
  if (m > 0.5) return Biome.Forest;
  return Biome.Grassland;
}

/** Two-pass chamfer distance transform (cells) to the nearest water cell. */
export function computeWaterDistance(env: EnvironmentState): void {
  const n = env.size;
  const d = env.waterDist;
  const INF = 1e6;
  const D1 = 1, D2 = 1.4142;
  for (let i = 0; i < n * n; i++) d[i] = env.isWater[i] ? 0 : INF;
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const i = z * n + x;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + D1);
      if (z > 0) {
        v = Math.min(v, d[i - n] + D1);
        if (x > 0) v = Math.min(v, d[i - n - 1] + D2);
        if (x < n - 1) v = Math.min(v, d[i - n + 1] + D2);
      }
      d[i] = v;
    }
  }
  for (let z = n - 1; z >= 0; z--) {
    for (let x = n - 1; x >= 0; x--) {
      const i = z * n + x;
      let v = d[i];
      if (x < n - 1) v = Math.min(v, d[i + 1] + D1);
      if (z < n - 1) {
        v = Math.min(v, d[i + n] + D1);
        if (x < n - 1) v = Math.min(v, d[i + n + 1] + D2);
        if (x > 0) v = Math.min(v, d[i + n - 1] + D2);
      }
      d[i] = v;
    }
  }
}

/**
 * Soil processes, once per tick per cell batch: detritus decomposes (energy
 * leaves the system as heat, ledger: decomposition) and returns nutrients;
 * weathering slowly restores fertility toward its baseline. User-added water
 * slowly evaporates. Returns energy decomposed.
 */
export function updateSoil(env: EnvironmentState, lab: LabParams): number {
  const N = env.size * env.size;
  let decomposed = 0;
  const cap = P.nutrientCap * lab.nutrientAvailability;
  for (let i = 0; i < N; i++) {
    const det = env.detritus[i];
    if (det > 0) {
      const t = env.temperature[i];
      const tf = clamp01((t + 5) / 30);
      const mf = 0.3 + 0.7 * env.moisture[i];
      let amt = det * P.decompositionRate * tf * mf;
      if (det < 0.01) amt = det; // flush numerical dust
      env.detritus[i] = det - amt;
      decomposed += amt;
      env.nutrients[i] = Math.min(cap, env.nutrients[i] + amt * P.nutrientReturn);
    }
    const base = env.baseFertility[i] * lab.nutrientAvailability;
    if (env.nutrients[i] < base) env.nutrients[i] += P.nutrientWeathering * lab.nutrientAvailability;
    const wb = env.waterBoost[i];
    if (wb !== 0) {
      const decay = wb * 0.0012 * (1 + Math.max(0, env.temperature[i]) / 25);
      env.waterBoost[i] = Math.abs(wb) < 0.001 ? 0 : wb - decay;
    }
  }
  return decomposed;
}

export function cellIndex(env: EnvironmentState, x: number, z: number): number {
  const n = env.size;
  const cx = x < 0 ? 0 : x >= n ? n - 1 : x | 0;
  const cz = z < 0 ? 0 : z >= n ? n - 1 : z | 0;
  return cz * n + cx;
}
