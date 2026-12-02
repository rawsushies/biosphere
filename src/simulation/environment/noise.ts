import { Rng } from '../core/rng';

/**
 * Seeded 2D gradient noise (Perlin-style) with fractal Brownian motion.
 * Deterministic given the Rng used to build the permutation table.
 */
export class Noise2D {
  private readonly perm = new Uint8Array(512);
  private readonly gx = new Float64Array(256);
  private readonly gy = new Float64Array(256);

  constructor(rng: Rng) {
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = rng.int(i + 1);
      const t = p[i];
      p[i] = p[j];
      p[j] = t;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
    for (let i = 0; i < 256; i++) {
      const a = rng.next() * Math.PI * 2;
      this.gx[i] = Math.cos(a);
      this.gy[i] = Math.sin(a);
    }
  }

  private grad(ix: number, iy: number, x: number, y: number): number {
    const h = this.perm[(this.perm[ix & 255] + iy) & 511];
    return this.gx[h] * (x - ix) + this.gy[h] * (y - iy);
  }

  /** Noise in approximately [-1, 1]. */
  sample(x: number, y: number): number {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const n00 = this.grad(x0, y0, x, y);
    const n10 = this.grad(x0 + 1, y0, x, y);
    const n01 = this.grad(x0, y0 + 1, x, y);
    const n11 = this.grad(x0 + 1, y0 + 1, x, y);
    const nx0 = n00 + u * (n10 - n00);
    const nx1 = n01 + u * (n11 - n01);
    return (nx0 + v * (nx1 - nx0)) * 1.414;
  }

  fbm(x: number, y: number, octaves: number, lacunarity = 2, gain = 0.5): number {
    let amp = 1, freq = 1, sum = 0, norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.sample(x * freq, y * freq);
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  }
}
