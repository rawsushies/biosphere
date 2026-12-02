import { describe, expect, it } from 'vitest';
import { Kind, P } from '../src/simulation/core/constants';
import { Action, DeathCause } from '../src/simulation/core/types';
import { attack, graze, herbivoreAssimilation, isReadyToMate, physiology, reproduce } from '../src/simulation/behavior/animals';
import { createOrganism, templateGenome } from '../src/simulation/organisms/factory';
import { cellIndex } from '../src/simulation/environment/world';
import type { Simulation } from '../src/simulation/core/simulation';
import { smallSim } from './helpers';

function landPoint(sim: Simulation): [number, number] {
  const n = sim.env.size;
  for (let z = 2; z < n - 2; z++) for (let x = 2; x < n - 2; x++) {
    const i = z * n + x;
    if (!sim.env.isWater[i] && sim.env.waterDist[i] > 2 && sim.env.waterDist[i] < 6) return [x + 0.5, z + 0.5];
  }
  throw new Error('no land');
}

function animal(sim: Simulation, kind: Kind, traits: Record<string, number> = {}) {
  const [x, z] = landPoint(sim);
  const o = createOrganism(sim, kind, templateGenome(traits), x, z, { speciesId: [...sim.species.records.values()].find((s) => s.kind === kind)!.id });
  sim.register(o);
  return o;
}

describe('energy accounting', () => {
  it('ledger identity holds: Δ(stored energy) = inflow − outflows', () => {
    const sim = smallSim();
    const e0 = sim.totalEnergy();
    const l0 = { ...sim.ledger };
    for (let i = 0; i < 6; i++) {
      sim.run(100);
      const l = sim.ledger;
      const expected = e0 + (l.photosynthesis - l0.photosynthesis) - (l.respiration - l0.respiration) - (l.decomposition - l0.decomposition) + (l.introduced - l0.introduced) - (l.removed - l0.removed);
      const actual = sim.totalEnergy();
      expect(Math.abs(actual - expected) / Math.max(1, actual)).toBeLessThan(1e-6);
    }
  });

  it('ledger identity also holds across interventions', () => {
    const sim = smallSim();
    sim.run(50);
    const e0 = sim.totalEnergy();
    const l0 = { ...sim.ledger };
    const n = sim.config.size;
    sim.enqueue({ type: 'introduce', kind: Kind.Herbivore, count: 10, x: n / 2, z: n / 2 });
    sim.enqueue({ type: 'cull', x: n / 3, z: n / 3, radius: 8 });
    sim.enqueue({ type: 'vegetation', x: n / 2, z: n / 2, radius: 6, density: 0 });
    sim.enqueue({ type: 'setLab', key: 'reproductionCost', value: 0.6 });
    sim.run(200);
    const l = sim.ledger;
    const expected = e0 + (l.photosynthesis - l0.photosynthesis) - (l.respiration - l0.respiration) - (l.decomposition - l0.decomposition) + (l.introduced - l0.introduced) - (l.removed - l0.removed);
    expect(Math.abs(sim.totalEnergy() - expected) / sim.totalEnergy()).toBeLessThan(1e-6);
  });

  it('no organism ever holds negative or non-finite energy, and never exceeds capacity', () => {
    const sim = smallSim();
    for (let i = 0; i < 8; i++) {
      sim.run(100);
      for (const o of sim.organisms) {
        expect(Number.isFinite(o.energy)).toBe(true);
        expect(o.energy).toBeGreaterThanOrEqual(0);
        expect(o.energy).toBeLessThanOrEqual(o.ph.maxEnergy + 1e-6);
        expect(o.health).toBeLessThanOrEqual(1);
        expect(o.hydration).toBeGreaterThanOrEqual(0);
      }
      for (const d of sim.env.detritus) expect(d).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('food consumption', () => {
  it('grazing transfers biomass, never more than the plant holds, with assimilation loss to detritus', () => {
    const sim = smallSim();
    const h = animal(sim, Kind.Herbivore);
    h.energy = h.ph.maxEnergy * 0.2;
    const plant = sim.organisms.find((o) => o.kind === Kind.Plant && o.alive)!;
    plant.energy = 3;
    const cell = cellIndex(sim.env, plant.x, plant.z);
    const det0 = sim.env.detritus[cell];
    const total0 = h.energy + plant.energy + det0;
    const resp0 = sim.ledger.respiration;
    graze(sim, h, plant);
    const bite = 3 - plant.energy;
    expect(bite).toBeGreaterThan(0);
    expect(plant.energy).toBeGreaterThanOrEqual(1 - 1e-9); // cropping leaves a reserve
    expect(h.eaten).toBeCloseTo(bite, 9);
    // detox cost (if any) goes to respiration; everything else is conserved
    const total1 = h.energy + plant.energy + sim.env.detritus[cell];
    // Only the detox cost leaves the pool (as respiration); detritus is float32, so allow 1e-5.
    expect(total0 - total1).toBeCloseTo(sim.ledger.respiration - resp0, 5);
    expect(sim.ledger.respiration - resp0).toBeLessThanOrEqual(bite * herbivoreAssimilation(h) * 0.25 * plant.ph.defense + 1e-9);
  });

  it('a sated herbivore cannot eat beyond its storage capacity', () => {
    const sim = smallSim();
    const h = animal(sim, Kind.Herbivore);
    h.energy = h.ph.maxEnergy;
    const plant = sim.organisms.find((o) => o.kind === Kind.Plant && o.alive)!;
    plant.energy = 20;
    graze(sim, h, plant);
    expect(plant.energy).toBe(20);
    expect(h.energy).toBeLessThanOrEqual(h.ph.maxEnergy);
  });

  it('an organism cannot graze a plant that has nothing to spare', () => {
    const sim = smallSim();
    const h = animal(sim, Kind.Herbivore);
    h.energy = 5;
    const plant = sim.organisms.find((o) => o.kind === Kind.Plant && o.alive)!;
    plant.energy = 0.9;
    graze(sim, h, plant);
    expect(plant.energy).toBe(0.9);
    expect(h.energy).toBe(5);
  });
});

describe('death', () => {
  it('starving animals die and their remains become detritus', () => {
    const sim = smallSim();
    const h = animal(sim, Kind.Herbivore);
    h.energy = 1e-4;
    const cell = cellIndex(sim.env, h.x, h.z);
    const det0 = sim.env.detritus[cell];
    sim.rebuildSpatial();
    physiology(sim, h);
    expect(h.alive).toBe(false);
    expect(h.deathCause).toBe(DeathCause.Starvation);
    expect(sim.env.detritus[cell]).toBeCloseTo(det0 + h.ph.structure, 6);
  });

  it('animals die of old age past their lifespan', () => {
    const sim = smallSim();
    const h = animal(sim, Kind.Herbivore);
    h.energy = h.ph.maxEnergy;
    h.age = h.ph.lifespan;
    physiology(sim, h);
    expect(h.alive).toBe(false);
    expect(h.deathCause).toBe(DeathCause.OldAge);
  });

  it('an animal without food eventually dies (finite reserves)', () => {
    const sim = smallSim();
    const h = animal(sim, Kind.Herbivore);
    h.energy = h.ph.maxEnergy;
    let t = 0;
    while (h.alive && t < 20000) { h.hydration = 1; physiology(sim, h); t++; }
    expect(h.alive).toBe(false);
    expect(t).toBeLessThan(h.ph.lifespan + 1);
  });
});

describe('reproduction', () => {
  it('immature or underfed animals cannot reproduce', () => {
    const sim = smallSim();
    const a = animal(sim, Kind.Herbivore), b = animal(sim, Kind.Herbivore);
    a.age = 0; b.age = 0; a.cooldown = 0; b.cooldown = 0;
    a.energy = a.ph.maxEnergy; b.energy = b.ph.maxEnergy;
    expect(reproduce(sim, a, b)).toBe(0);
    a.age = b.age = a.ph.maturityAge + 1;
    a.energy = b.energy = a.ph.maxEnergy * 0.2;
    expect(isReadyToMate(a)).toBe(false);
    expect(reproduce(sim, a, b)).toBe(0);
    a.energy = b.energy = a.ph.maxEnergy;
    a.cooldown = 10;
    expect(reproduce(sim, a, b)).toBe(0);
    expect(sim.newborns.length).toBe(0);
  });

  it('genetically incompatible partners cannot reproduce', () => {
    const sim = smallSim();
    const a = animal(sim, Kind.Herbivore, { markerA: 0, markerB: 0, hue: 0, pattern: 0, size: 0.2 });
    const b = animal(sim, Kind.Herbivore, { markerA: 1, markerB: 1, hue: 1, pattern: 1, size: 0.9 });
    for (const o of [a, b]) { o.age = o.ph.maturityAge + 1; o.cooldown = 0; o.energy = o.ph.maxEnergy; }
    expect(reproduce(sim, a, b)).toBe(0);
  });

  it('successful reproduction conserves energy: parents pay exactly the offspring body energy', () => {
    const sim = smallSim();
    const a = animal(sim, Kind.Herbivore), b = animal(sim, Kind.Herbivore);
    for (const o of [a, b]) { o.age = o.ph.maturityAge + 1; o.cooldown = 0; o.energy = o.ph.maxEnergy; o.hydration = 1; }
    const before = a.energy + b.energy;
    const resp0 = sim.ledger.respiration;
    const litter = reproduce(sim, a, b);
    expect(litter).toBeGreaterThan(0);
    const kids = sim.newborns;
    expect(kids.length).toBe(litter);
    const childEnergy = kids.reduce((s, c) => s + c.energy + c.ph.structure, 0);
    expect(before - (a.energy + b.energy)).toBeCloseTo(childEnergy + (sim.ledger.respiration - resp0), 9);
    for (const c of kids) {
      expect(c.parentA).toBe(a.id);
      expect(c.parentB).toBe(b.id);
      expect(c.generation).toBe(Math.max(a.generation, b.generation) + 1);
      for (let i = 0; i < c.genome.length; i++) {
        // each gene inherited from a parent, possibly mutated by a bounded step
        const near = Math.min(Math.abs(c.genome[i] - a.genome[i]), Math.abs(c.genome[i] - b.genome[i]));
        expect(near).toBeLessThan(P.mutationSigma * 6);
      }
    }
    expect(a.cooldown).toBeGreaterThan(0);
    expect(a.energy).toBeGreaterThanOrEqual(a.ph.maxEnergy * P.reproductionReserve - 1e-9);
  });

  it('births are blocked at the configured animal capacity', () => {
    const sim = smallSim('cap', { maxAnimals: 40 });
    expect(sim.animalCount).toBeLessThanOrEqual(40);
    for (let i = 0; i < 12; i++) {
      sim.run(50);
      expect(sim.animalCount).toBeLessThanOrEqual(40);
      expect(sim.organisms.filter((o) => o.kind !== Kind.Plant).length).toBe(sim.animalCount);
    }
  });
});

describe('predation', () => {
  it('a successful kill transfers prey energy to the predator and the rest to detritus', () => {
    const sim = smallSim();
    const pred = animal(sim, Kind.Predator, { size: 0.9, speed: 1, aggression: 1 });
    const prey = animal(sim, Kind.Herbivore, { size: 0, speed: 0, aggression: 0 });
    prey.health = 0.05;
    pred.energy = pred.ph.maxEnergy * 0.3;
    sim.rebuildSpatial();
    const cell = cellIndex(sim.env, prey.x, prey.z);
    let tries = 0;
    while (prey.alive && tries < 50) {
      const before = pred.energy + prey.energy + prey.ph.structure + sim.env.detritus[cell];
      const resp0 = sim.ledger.respiration;
      attack(sim, pred, prey);
      const after = pred.energy + (prey.alive ? prey.energy + prey.ph.structure : 0) + sim.env.detritus[cell];
      expect(after + (sim.ledger.respiration - resp0)).toBeCloseTo(before, 6);
      tries++;
    }
    expect(prey.alive).toBe(false);
    expect(prey.deathCause).toBe(DeathCause.Predation);
    expect(pred.kills).toBe(1);
    expect(pred.action).toBe(Action.Rest);
    expect(pred.busy).toBeGreaterThan(0);
  });
});
