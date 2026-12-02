import { describe, expect, it } from 'vitest';
import { Kind, HISTORY_CAPACITY, TICKS_PER_DAY } from '../src/simulation/core/constants';
import { mergeSamples } from '../src/simulation/core/simulation';
import { SpatialGrid } from '../src/simulation/spatial/grid';
import { Rng } from '../src/simulation/core/rng';
import { perDay, shannon } from '../src/analytics/series';
import { smallSim } from './helpers';

describe('population statistics', () => {
  it('population changes equal births minus deaths between samples (no double counting)', () => {
    const sim = smallSim();
    sim.lab.naturalEvents = 0;
    sim.run(400);
    const h = sim.history;
    expect(h.length).toBeGreaterThan(10);
    for (let i = 1; i < h.length; i++) {
      for (const k of [Kind.Plant, Kind.Herbivore, Kind.Predator]) {
        const d = h[i].kinds[k].population - h[i - 1].kinds[k].population;
        expect(d).toBe(h[i].kinds[k].births - h[i].kinds[k].deaths);
      }
      expect(h[i].tick - h[i - 1].tick).toBe(h[i].interval);
    }
  });

  it('sample counts match the live organism list and death causes sum to deaths', () => {
    const sim = smallSim();
    sim.run(300);
    const last = sim.history.at(-1)!;
    for (const k of [0, 1, 2]) expect(last.kinds[k].population).toBe(sim.organisms.filter((o) => o.kind === k).length);
    for (const s of sim.history) {
      const deaths = s.kinds.reduce((a, k) => a + k.deaths, 0);
      expect(s.deathCauses.reduce((a, b) => a + b, 0)).toBe(deaths);
    }
    const total = sim.counters.totalBirths.reduce((a, b) => a + b, 0);
    const summed = sim.history.reduce((a, s) => a + s.kinds.reduce((b, k) => b + k.births, 0), 0);
    expect(summed).toBe(total);
  });

  it('merging samples keeps counters exact and ages weighted', () => {
    const sim = smallSim();
    sim.run(30);
    const [a, b] = sim.history.slice(-2);
    const m = mergeSamples(a, b);
    expect(m.interval).toBe(a.interval + b.interval);
    expect(m.kinds[0].births).toBe(a.kinds[0].births + b.kinds[0].births);
    expect(m.deathCauses.reduce((x, y) => x + y, 0)).toBe(a.deathCauses.reduce((x, y) => x + y, 0) + b.deathCauses.reduce((x, y) => x + y, 0));
  });

  it('history is bounded and compacts by doubling the sampling interval', () => {
    const sim = smallSim('long', { initialPlants: 200, initialHerbivores: 10, initialPredators: 2 });
    sim.run(TICKS_PER_DAY * (HISTORY_CAPACITY + 50));
    expect(sim.history.length).toBeLessThanOrEqual(HISTORY_CAPACITY);
    expect(sim.statsInterval).toBe(TICKS_PER_DAY * 2);
    expect(sim.log.length).toBeLessThanOrEqual(500);
  });

  it('rates and diversity indices are computed correctly', () => {
    expect(perDay(20, 20)).toBe(10);
    expect(perDay(1, 0)).toBeNaN();
    const sp = (id: number, population: number) => ({ id, kind: 1, name: '', parentId: 0, originTick: 0, extinctTick: -1, population, peakPopulation: population, totalBorn: population, hue: 0, meanGeneration: 0, centroid: [] });
    expect(shannon([sp(1, 10)])).toBeCloseTo(0, 12);
    expect(shannon([sp(1, 10), sp(2, 10)])).toBeCloseTo(Math.log(2), 10);
  });
});

describe('spatial index', () => {
  it('returns exactly the points a brute-force scan finds', () => {
    const rng = Rng.fromSeed('grid');
    const n = 2000;
    const xs = new Float32Array(n), zs = new Float32Array(n);
    for (let i = 0; i < n; i++) { xs[i] = rng.next() * 96; zs[i] = rng.next() * 96; }
    const g = new SpatialGrid(96, 4);
    g.rebuild(n, xs, zs);
    for (let q = 0; q < 50; q++) {
      const x = rng.next() * 96, z = rng.next() * 96, r = 1 + rng.next() * 12;
      const found: number[] = [];
      g.query(x, z, r, (i) => { if ((xs[i] - x) ** 2 + (zs[i] - z) ** 2 <= r * r) found.push(i); });
      const brute: number[] = [];
      for (let i = 0; i < n; i++) if ((xs[i] - x) ** 2 + (zs[i] - z) ** 2 <= r * r) brute.push(i);
      expect(found.sort((a, b) => a - b)).toEqual(brute);
    }
  });
});
