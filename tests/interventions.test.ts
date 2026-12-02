import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/simulation/core/simulation';
import { Kind } from '../src/simulation/core/constants';
import { sanitizeIntervention } from '../src/simulation/core/interventions';
import { smallSim } from './helpers';

const meanLandTemp = (sim: Simulation) => {
  let s = 0, n = 0;
  for (let i = 0; i < sim.env.temperature.length; i++) if (!sim.env.isWater[i]) { s += sim.env.temperature[i]; n++; }
  return s / n;
};

describe('environmental interventions', () => {
  it('temperature offset changes the temperature field immediately and is recorded with its tick', () => {
    const sim = smallSim();
    sim.run(20);
    const t0 = meanLandTemp(sim);
    sim.enqueue({ type: 'setLab', key: 'temperatureOffset', value: 8 });
    sim.step();
    expect(meanLandTemp(sim) - t0).toBeGreaterThan(7);
    expect(sim.interventions.at(-1)).toMatchObject({ tick: 20, command: { type: 'setLab', key: 'temperatureOffset', value: 8 } });
    expect(sim.log.some((l) => l.category === 'intervention')).toBe(true);
  });

  it('adding water floods cells, draining exposes them', () => {
    const sim = smallSim();
    const n = sim.config.size;
    let land = -1;
    for (let i = 0; i < n * n; i++) if (!sim.env.isWater[i] && !sim.env.river[i] && sim.env.elevation[i] < sim.env.waterLevel + 0.08) { land = i; break; }
    expect(land).toBeGreaterThanOrEqual(0);
    const x = (land % n) + 0.5, z = Math.floor(land / n) + 0.5;
    sim.enqueue({ type: 'water', x, z, radius: 3, amount: 1 });
    sim.step();
    expect(sim.env.isWater[land]).toBe(1);
    sim.enqueue({ type: 'water', x, z, radius: 3, amount: -1 });
    sim.enqueue({ type: 'water', x, z, radius: 3, amount: -1 });
    sim.step();
    expect(sim.env.isWater[land]).toBe(0);
  });

  it('water level offset grows the lakes', () => {
    const sim = smallSim();
    const before = sim.env.isWater.reduce((a, b) => a + b, 0);
    sim.enqueue({ type: 'setLab', key: 'waterLevelOffset', value: 0.08 });
    sim.step();
    expect(sim.env.isWater.reduce((a, b) => a + b, 0)).toBeGreaterThan(before);
  });

  it('vegetation density 0 clears producers in the area', () => {
    const sim = smallSim();
    const n = sim.config.size;
    sim.enqueue({ type: 'vegetation', x: n / 2, z: n / 2, radius: 6, density: 0 });
    sim.step();
    for (const o of sim.organisms) {
      if (o.kind !== Kind.Plant) continue;
      expect(Math.hypot(o.x - n / 2, o.z - n / 2) > 5.9 || o.birthTick > 0).toBe(true);
    }
  });

  it('introduce and cull change populations; mutation rate & reproduction cost are applied', () => {
    const sim = smallSim();
    const n = sim.config.size;
    const preds0 = sim.organisms.filter((o) => o.kind === Kind.Predator).length;
    sim.enqueue({ type: 'introduce', kind: Kind.Predator, count: 15, x: n / 2, z: n / 2, traits: { size: 0.9 } });
    sim.step();
    const preds1 = sim.organisms.filter((o) => o.kind === Kind.Predator).length;
    expect(preds1).toBeGreaterThan(preds0 + 5);
    const removed0 = sim.ledger.removed;
    sim.enqueue({ type: 'cull', x: n / 2, z: n / 2, radius: 1000, kind: Kind.Predator });
    sim.step();
    expect(sim.organisms.filter((o) => o.kind === Kind.Predator).length).toBe(0);
    expect(sim.ledger.removed).toBeGreaterThan(removed0);
    sim.enqueue({ type: 'setLab', key: 'mutationRate', value: 4 });
    sim.enqueue({ type: 'setLab', key: 'reproductionCost', value: 2 });
    sim.step();
    expect(sim.lab.mutationRate).toBe(4);
    expect(sim.lab.reproductionCost).toBe(2);
  });

  it('triggered events alter climate and are logged', () => {
    const sim = smallSim();
    sim.lab.naturalEvents = 0;
    const n = sim.config.size;
    sim.run(10);
    const t0 = meanLandTemp(sim);
    sim.enqueue({ type: 'event', event: 'heatwave', intensity: 1, duration: 10, x: n / 2, z: n / 2, radius: n });
    sim.run(40);
    expect(sim.activeEvents.some((e) => e.type === 'heatwave' && e.source === 'user')).toBe(true);
    expect(meanLandTemp(sim)).toBeGreaterThan(t0 + 3);
  });

  it('sanitises malformed commands', () => {
    const c = sanitizeIntervention({ type: 'setLab', key: 'mutationRate', value: 999 }, 96);
    expect(c).toMatchObject({ value: 8 });
    expect(() => sanitizeIntervention({ type: 'setLab', key: 'bogus' as never, value: 1 }, 96)).toThrow();
    const i = sanitizeIntervention({ type: 'introduce', kind: 1, count: 1e6, x: NaN, z: -50 }, 96);
    expect(i).toMatchObject({ count: 200, x: 48, z: 0 });
  });

  it('replaying recorded interventions from the seed reproduces the exact state', () => {
    const live = smallSim();
    const n = live.config.size;
    live.run(60);
    live.enqueue({ type: 'setLab', key: 'temperatureOffset', value: -4 });
    live.run(40);
    live.enqueue({ type: 'introduce', kind: Kind.Herbivore, count: 8, x: n / 3, z: n / 3, traits: { speed: 0.9 } });
    live.enqueue({ type: 'event', event: 'drought', intensity: 0.8, duration: 5, x: n / 2, z: n / 2, radius: n });
    live.run(120);
    live.enqueue({ type: 'cull', x: n / 2, z: n / 2, radius: 6 });
    live.run(80);
    const replay = smallSim();
    replay.schedule(live.interventions);
    replay.run(live.tick);
    expect(replay.tick).toBe(live.tick);
    expect(replay.hash()).toBe(live.hash());
  });
});
