export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/** Replace NaN / ±Infinity with a fallback. Used at numeric boundaries. */
export const finiteOr = (v: number, fallback: number): number => (Number.isFinite(v) ? v : fallback);

/** FNV-1a 32-bit incremental hasher used for state fingerprints. */
export class Hasher {
  private h = 2166136261 >>> 0;
  private readonly f64 = new Float64Array(1);
  private readonly u8 = new Uint8Array(this.f64.buffer);

  num(v: number): this {
    this.f64[0] = v;
    for (let i = 0; i < 8; i++) {
      this.h ^= this.u8[i];
      this.h = Math.imul(this.h, 16777619) >>> 0;
    }
    return this;
  }

  str(s: string): this {
    for (let i = 0; i < s.length; i++) {
      this.h ^= s.charCodeAt(i) & 0xff;
      this.h = Math.imul(this.h, 16777619) >>> 0;
    }
    return this;
  }

  arr(a: ArrayLike<number>): this {
    for (let i = 0; i < a.length; i++) this.num(a[i]);
    return this;
  }

  digest(): string {
    return (this.h >>> 0).toString(16).padStart(8, '0');
  }
}
