import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/simulation/core/simulation';
import { Rng } from '../src/simulation/core/rng';
import { smallSim } from './helpers';

describe('deterministic engine', () => {
  it('seeded RNG is reproducible and restorable', () => {
    const a = Rng.fromSeed('x');
    const b = Rng.fromSeed('x');
    const seqA = Array.from({ length: 50 }, () => a.next());
    expect(Array.from({ length: 50 }, () => b.next())).toEqual(seqA);
    const s = a.getState();
    const next = a.next();
    a.setState(s);
    expect(a.next()).toBe(next);
    for (const v of seqA) expect(v).toBeGreaterThanOrEqual(0), expect(v).toBeLessThan(1);
  });

  it('same seed produces identical state hashes over time', () => {
    const a = smallSim();
    const b = smallSim();
    for (let i = 0; i < 4; i++) {
      a.run(150);
      b.run(150);
      expect(a.hash()).toBe(b.hash());
    }
    expect(a.organisms.length).toBe(b.organisms.length);
  });

  it('different seeds diverge', () => {
    const a = smallSim('one');
    const b = smallSim('two');
    a.run(50);
    b.run(50);
    expect(a.hash()).not.toBe(b.hash());
  });

  it('simulation outcome is independent of how ticks are batched (frame-rate independence)', () => {
    const a = smallSim();
    const b = smallSim();
    a.run(300);
    for (let i = 0; i < 300; i++) b.step();
    expect(a.hash()).toBe(b.hash());
  });

  it('entity ids are stable, unique and increasing', () => {
    const s = smallSim();
    s.run(400);
    const ids = s.organisms.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (let i = 1; i < ids.length; i++) expect(ids[i]).toBeGreaterThan(ids[i - 1]);
    expect(Math.max(...ids)).toBeLessThan(s.nextOrganismId);
  });

  it('snapshot → restore → continue matches the uninterrupted run', () => {
    const a = smallSim();
    a.run(250);
    const snap = structuredClone(a.snapshot());
    const b = Simulation.fromSnapshot(snap);
    expect(b.hash()).toBe(a.hash());
    a.run(300);
    b.run(300);
    expect(b.hash()).toBe(a.hash());
  });
});
