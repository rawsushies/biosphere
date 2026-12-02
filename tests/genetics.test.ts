import { describe, expect, it } from 'vitest';
import { Rng } from '../src/simulation/core/rng';
import { crossover, express, GENE_COUNT, geneticDistance, mutate, newGenome, normalizeGenome } from '../src/simulation/evolution/genome';
import { Kind, P } from '../src/simulation/core/constants';
import { twoMeans } from '../src/simulation/evolution/species';
import { smallSim } from './helpers';
import { createOrganism } from '../src/simulation/organisms/factory';

describe('genetic inheritance', () => {
  it('crossover copies every gene from exactly one parent', () => {
    const rng = Rng.fromSeed('cx');
    const a = new Float32Array(GENE_COUNT).fill(0.1);
    const b = new Float32Array(GENE_COUNT).fill(0.9);
    let fromA = 0;
    for (let t = 0; t < 200; t++) {
      const c = crossover(a, b, rng);
      for (const v of c) {
        expect([Math.fround(0.1), Math.fround(0.9)]).toContain(v);
        if (v === Math.fround(0.1)) fromA++;
      }
    }
    const frac = fromA / (200 * GENE_COUNT);
    expect(frac).toBeGreaterThan(0.45);
    expect(frac).toBeLessThan(0.55);
  });

  it('identical parents with zero mutation produce an identical child', () => {
    const rng = Rng.fromSeed('clone');
    const g = newGenome();
    g[0] = 0.77;
    const c = crossover(g, g, rng);
    expect(mutate(c, rng, 0)).toBe(0);
    expect(Array.from(c)).toEqual(Array.from(g));
  });

  it('distance is 0 for identical genomes and symmetric', () => {
    const a = newGenome(), b = newGenome();
    b[3] = 0.9;
    expect(geneticDistance(a, a)).toBe(0);
    expect(geneticDistance(a, b)).toBeCloseTo(geneticDistance(b, a), 12);
  });
});

describe('mutation', () => {
  it('keeps genes inside [0, 1] even under extreme rates', () => {
    const rng = Rng.fromSeed('m');
    const g = new Float32Array(GENE_COUNT);
    for (let i = 0; i < GENE_COUNT; i++) g[i] = i % 2 ? 0 : 1;
    for (let t = 0; t < 2000; t++) {
      mutate(g, rng, 50);
      for (const v of g) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it('applies the configured rate consistently', () => {
    const rng = Rng.fromSeed('rate');
    let mutated = 0;
    const trials = 4000;
    for (let t = 0; t < trials; t++) mutated += mutate(newGenome(), rng, 2);
    const expected = trials * GENE_COUNT * P.mutationProbability * 2;
    expect(mutated).toBeGreaterThan(expected * 0.93);
    expect(mutated).toBeLessThan(expected * 1.07);
  });

  it('normalizeGenome pads short genomes and sanitises bad values', () => {
    const g = normalizeGenome([0.2, NaN, 5, -1]);
    expect(g.length).toBe(GENE_COUNT);
    expect(g[0]).toBeCloseTo(0.2);
    expect(g[1]).toBe(newGenome()[1]);
    expect(g[2]).toBe(1);
    expect(g[3]).toBe(0);
  });

  it('expression produces finite, bounded phenotypes for random genomes', () => {
    const rng = Rng.fromSeed('ph');
    for (let t = 0; t < 300; t++) {
      const g = new Float32Array(GENE_COUNT).map(() => rng.next());
      for (const k of [Kind.Plant, Kind.Herbivore, Kind.Predator]) {
        const ph = express(g, k);
        for (const v of Object.values(ph)) expect(Number.isFinite(v)).toBe(true);
        expect(ph.maxEnergy).toBeGreaterThan(0);
        expect(ph.lifespan).toBeGreaterThan(ph.maturityAge);
      }
    }
  });
});

describe('species clustering', () => {
  it('splits two clearly separated clusters and keeps a unimodal group whole', () => {
    const sim = smallSim();
    const mk = (base: number, k: number) => {
      const g = newGenome().map(() => base + ((k * 7919) % 100) / 5000);
      return createOrganism(sim, Kind.Herbivore, Float32Array.from(g), 5, 5, { speciesId: 1 });
    };
    const two = [...Array(20).keys()].map((k) => mk(0.3, k)).concat([...Array(10).keys()].map((k) => mk(0.6, k)));
    const r = twoMeans(two)!;
    expect(r.minority.length).toBe(10);
    expect(r.dist).toBeGreaterThan(P.speciationThreshold);
    expect(r.dist / r.spread).toBeGreaterThan(2);
    const one = [...Array(30).keys()].map((k) => mk(0.4, k));
    const r1 = twoMeans(one)!;
    expect(r1.dist).toBeLessThan(P.speciationThreshold);
  });

  it('species population counters always match living organisms', () => {
    const sim = smallSim();
    for (let i = 0; i < 5; i++) {
      sim.run(200);
      const counts = new Map<number, number>();
      for (const o of sim.organisms) if (o.alive) counts.set(o.speciesId, (counts.get(o.speciesId) ?? 0) + 1);
      for (const s of sim.species.records.values()) {
        expect(s.population).toBe(counts.get(s.id) ?? 0);
        if (s.population === 0) expect(s.extinctTick).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
