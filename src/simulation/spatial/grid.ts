/**
 * Uniform-grid spatial hash for animals, rebuilt each tick with a counting
 * sort (no per-tick allocations once capacity is reached). Items in a bucket
 * keep their insertion order, which is ascending organism order, so queries
 * are deterministic.
 */
export class SpatialGrid {
  readonly cols: number;
  readonly cellSize: number;
  private counts: Int32Array;
  private starts: Int32Array;
  private items: Int32Array;
  private cellOf: Int32Array;
  private itemCount = 0;

  constructor(worldSize: number, cellSize: number) {
    this.cellSize = cellSize;
    this.cols = Math.ceil(worldSize / cellSize);
    const cells = this.cols * this.cols;
    this.counts = new Int32Array(cells);
    this.starts = new Int32Array(cells + 1);
    this.items = new Int32Array(1024);
    this.cellOf = new Int32Array(1024);
  }

  private bucket(x: number, z: number): number {
    const c = this.cols;
    let cx = Math.floor(x / this.cellSize);
    let cz = Math.floor(z / this.cellSize);
    if (cx < 0) cx = 0; else if (cx >= c) cx = c - 1;
    if (cz < 0) cz = 0; else if (cz >= c) cz = c - 1;
    return cz * c + cx;
  }

  /** Rebuild from parallel position arrays; `index` values are stored. */
  rebuild(count: number, xs: ArrayLike<number>, zs: ArrayLike<number>): void {
    if (this.items.length < count) {
      const cap = Math.max(count, this.items.length * 2);
      this.items = new Int32Array(cap);
      this.cellOf = new Int32Array(cap);
    }
    this.counts.fill(0);
    for (let i = 0; i < count; i++) {
      const b = this.bucket(xs[i], zs[i]);
      this.cellOf[i] = b;
      this.counts[b]++;
    }
    let acc = 0;
    for (let b = 0; b < this.counts.length; b++) {
      this.starts[b] = acc;
      acc += this.counts[b];
    }
    this.starts[this.counts.length] = acc;
    this.counts.fill(0);
    for (let i = 0; i < count; i++) {
      const b = this.cellOf[i];
      this.items[this.starts[b] + this.counts[b]++] = i;
    }
    this.itemCount = count;
  }

  get size(): number {
    return this.itemCount;
  }

  /**
   * Visit every stored index whose bucket overlaps the square around (x,z)
   * with half-width r. The callback should do its own exact distance test.
   * Returning `true` from the callback stops the query.
   */
  query(x: number, z: number, r: number, visit: (index: number) => boolean | void): void {
    const c = this.cols;
    const x0 = Math.max(0, Math.floor((x - r) / this.cellSize));
    const x1 = Math.min(c - 1, Math.floor((x + r) / this.cellSize));
    const z0 = Math.max(0, Math.floor((z - r) / this.cellSize));
    const z1 = Math.min(c - 1, Math.floor((z + r) / this.cellSize));
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const b = cz * c + cx;
        const end = this.starts[b + 1];
        for (let k = this.starts[b]; k < end; k++) {
          if (visit(this.items[k]) === true) return;
        }
      }
    }
  }
}
