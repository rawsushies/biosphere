import {
  BufferAttribute, BufferGeometry, Color, Mesh, MeshStandardMaterial, DoubleSide,
} from 'three';
import type { EnvFrame, StaticWorld } from '../workers/protocol';
import { BIOME_COLORS, RAMP_DENSITY, RAMP_MOISTURE, RAMP_NUTRIENTS, RAMP_TEMPERATURE, ramp, type OverlayMode } from './palette';

/** Vertical exaggeration: world height units per unit of normalised elevation. */
export function heightScale(size: number): number {
  return size * 0.2;
}

/**
 * Terrain and water meshes. Vertices sit at cell centres, so cell (x,z)
 * maps to vertex index z*n + x and world position (x+0.5, h, z+0.5).
 */
export class TerrainView {
  readonly terrain: Mesh;
  readonly water: Mesh;
  readonly n: number;
  readonly H: number;
  private readonly world: StaticWorld;
  private readonly heights: Float32Array;
  private readonly colorAttr: BufferAttribute;
  private readonly waterPos: BufferAttribute;
  private readonly waterColor: BufferAttribute;
  private env: EnvFrame | null = null;
  private density: Uint16Array | null = null;
  private densityCols = 1;
  overlay: OverlayMode = 'natural';

  constructor(world: StaticWorld) {
    this.world = world;
    const n = (this.n = world.size);
    this.H = heightScale(n);
    this.heights = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) this.heights[i] = world.elevation[i] * this.H;

    const geo = new BufferGeometry();
    const pos = new Float32Array(n * n * 3);
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
      const i = z * n + x;
      pos[i * 3] = x + 0.5;
      pos[i * 3 + 1] = this.heights[i];
      pos[i * 3 + 2] = z + 0.5;
    }
    const idx = new Uint32Array((n - 1) * (n - 1) * 6);
    let k = 0;
    for (let z = 0; z < n - 1; z++) for (let x = 0; x < n - 1; x++) {
      const a = z * n + x, b = a + 1, c = a + n, d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b;
      idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setIndex(new BufferAttribute(idx, 1));
    this.colorAttr = new BufferAttribute(new Float32Array(n * n * 3), 3);
    geo.setAttribute('color', this.colorAttr);
    geo.computeVertexNormals();
    this.terrain = new Mesh(geo, new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true }));
    this.terrain.receiveShadow = true;
    this.terrain.name = 'terrain';

    const wgeo = new BufferGeometry();
    this.waterPos = new BufferAttribute(pos.slice(), 3);
    this.waterColor = new BufferAttribute(new Float32Array(n * n * 4), 4);
    wgeo.setAttribute('position', this.waterPos);
    wgeo.setAttribute('color', this.waterColor);
    wgeo.setIndex(new BufferAttribute(idx.slice(), 1));
    this.water = new Mesh(wgeo, new MeshStandardMaterial({
      vertexColors: true, transparent: true, roughness: 0.25, metalness: 0.1, side: DoubleSide, depthWrite: false,
    }));
    this.water.renderOrder = 2;
    this.water.name = 'water';
    this.recolor();
  }

  heightAt(x: number, z: number): number {
    const n = this.n;
    const fx = Math.min(n - 1.001, Math.max(0, x - 0.5));
    const fz = Math.min(n - 1.001, Math.max(0, z - 0.5));
    const x0 = Math.floor(fx), z0 = Math.floor(fz);
    const tx = fx - x0, tz = fz - z0;
    const h = this.heights;
    const i = z0 * n + x0;
    const a = h[i] + (h[i + 1] - h[i]) * tx;
    const b = h[i + n] + (h[i + n + 1] - h[i + n]) * tx;
    return a + (b - a) * tz;
  }

  setEnv(env: EnvFrame): void {
    this.env = env;
    this.updateWater();
    this.recolor();
  }

  setDensity(d: Uint16Array, cols: number): void {
    this.density = d;
    this.densityCols = cols;
    if (this.overlay === 'density') this.recolor();
  }

  setOverlay(mode: OverlayMode): void {
    this.overlay = mode;
    this.recolor();
  }

  private updateWater(): void {
    const env = this.env;
    if (!env) return;
    const n = this.n;
    const p = this.waterPos.array as Float32Array;
    const c = this.waterColor.array as Float32Array;
    for (let i = 0; i < n * n; i++) {
      const lakeLevel = (env.waterLevel + env.waterBoost[i]) * this.H;
      const terrainY = this.heights[i];
      let y: number;
      if (env.isWater[i]) y = lakeLevel > terrainY ? lakeLevel : terrainY + 0.12;
      else y = Math.min(lakeLevel, terrainY - 0.25);
      p[i * 3 + 1] = y;
      const depth = Math.max(0, y - terrainY);
      const t = Math.min(1, depth / (this.H * 0.12));
      c[i * 4] = 0.18 - 0.1 * t;
      c[i * 4 + 1] = 0.42 - 0.18 * t;
      c[i * 4 + 2] = 0.46 - 0.12 * t;
      c[i * 4 + 3] = env.isWater[i] ? 0.62 + 0.3 * t : 0;
    }
    this.waterPos.needsUpdate = true;
    this.waterColor.needsUpdate = true;
    this.water.geometry.computeVertexNormals();
  }

  private recolor(): void {
    const n = this.n;
    const col = this.colorAttr.array as Float32Array;
    const c = new Color();
    const env = this.env;
    const elev = this.world.elevation;
    for (let i = 0; i < n * n; i++) {
      const shade = 0.88 + 0.24 * (elev[i] - 0.4);
      switch (this.overlay) {
        case 'temperature':
          if (env) ramp(RAMP_TEMPERATURE, (env.temperature[i] + 10) / 50, c); else c.setHex(0x555555);
          break;
        case 'moisture':
          if (env) ramp(RAMP_MOISTURE, env.moisture[i], c); else c.setHex(0x555555);
          break;
        case 'nutrients':
          if (env) ramp(RAMP_NUTRIENTS, env.nutrients[i] / 1.4, c); else c.setHex(0x555555);
          break;
        case 'density': {
          const d = this.density;
          if (d) {
            const x = i % n, z = (i / n) | 0;
            const v = d[Math.floor(z / 2) * this.densityCols + Math.floor(x / 2)];
            ramp(RAMP_DENSITY, Math.sqrt(v / 10), c);
          } else c.setHex(0x333333);
          break;
        }
        case 'biome':
          c.setHex(BIOME_COLORS[env ? env.biome[i] : 4]);
          break;
        default: {
          c.setHex(BIOME_COLORS[env ? env.biome[i] : 4]);
          if (env && !env.isWater[i]) {
            // Moisture greens the land subtly; dryness bleaches it.
            const m = env.moisture[i];
            c.offsetHSL(0, (m - 0.5) * 0.12, (0.5 - m) * 0.05);
          }
          if (this.world.river[i] && env && !env.isWater[i]) c.lerp(new Color(0x8a7a5a), 0.5); // dry riverbed
          c.multiplyScalar(shade);
        }
      }
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    this.colorAttr.needsUpdate = true;
  }
}
