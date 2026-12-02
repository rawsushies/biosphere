import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/simulation/core/simulation';
import { validateSnapshot, SaveFormatError, validateExperiment, migrate } from '../src/persistence/saveFormat';
import { deleteSlot, listSlots, loadSlot, saveSlot, saveExperiment, listExperiments } from '../src/persistence/db';
import { SAVE_FORMAT_VERSION, Kind } from '../src/simulation/core/constants';
import { smallSim } from './helpers';

describe('save format validation', () => {
  it('accepts a fresh snapshot and preserves its hash after restore', () => {
    const sim = smallSim();
    sim.run(120);
    const snap = validateSnapshot(structuredClone(sim.snapshot()));
    expect(Simulation.fromSnapshot(snap).hash()).toBe(sim.hash());
  });

  it('survives a JSON round trip (typed arrays as plain arrays)', () => {
    const sim = smallSim();
    sim.run(80);
    const json = JSON.parse(JSON.stringify(sim.snapshot(), (_k, v) => (ArrayBuffer.isView(v) ? Array.from(v as Float32Array) : v)));
    const restored = Simulation.fromSnapshot(validateSnapshot(json));
    expect(restored.hash()).toBe(sim.hash());
  });

  it('rejects corrupted saves with a descriptive error', () => {
    const sim = smallSim();
    sim.run(20);
    const base = () => structuredClone(sim.snapshot()) as unknown as Record<string, any>;
    const cases: [string, (s: Record<string, any>) => void][] = [
      ['NaN energy', (s) => { s.organisms[0].energy = NaN; }],
      ['negative energy', (s) => { s.organisms[0].energy = -1; }],
      ['duplicate id', (s) => { s.organisms[1].id = s.organisms[0].id; }],
      ['out of bounds', (s) => { s.organisms[0].x = 9999; }],
      ['wrong env length', (s) => { s.env.moisture = new Float32Array(3); }],
      ['bad species ref', (s) => { s.organisms[0].speciesId = 99999; }],
      ['population mismatch', (s) => { s.species[0].population += 5; }],
      ['future version', (s) => { s.version = SAVE_FORMAT_VERSION + 1; }],
      ['bad rng', (s) => { s.rng = [1, 2]; }],
      ['not an object', () => { /* replaced below */ }],
    ];
    for (const [name, mutateFn] of cases) {
      const s = base();
      mutateFn(s);
      const input = name === 'not an object' ? 'garbage' : s;
      expect(() => validateSnapshot(input), name).toThrow(SaveFormatError);
    }
  });

  it('migrates a v1 save (no rivers / derived climate) and continues deterministically', () => {
    const sim = smallSim();
    sim.run(30);
    const s = structuredClone(sim.snapshot()) as unknown as Record<string, any>;
    s.version = 1;
    delete s.env.river;
    delete s.env.temperature; delete s.env.sunlight; delete s.env.waterDist; delete s.env.isWater; delete s.env.biome;
    expect(migrate(s).version).toBe(SAVE_FORMAT_VERSION);
    const a = Simulation.fromSnapshot(validateSnapshot(structuredClone(s)));
    const b = Simulation.fromSnapshot(validateSnapshot(structuredClone(s)));
    expect(a.env.temperature.some((t) => t !== 0)).toBe(true);
    a.run(50);
    b.run(50);
    expect(a.hash()).toBe(b.hash());
  });

  it('validates experiment protocols', () => {
    expect(() => validateExperiment({ format: 'nope' })).toThrow();
    const sim = smallSim();
    const p = validateExperiment({ format: 'biosphere-zero-experiment', version: 1, name: 'x', config: sim.config, interventions: [], untilTick: 10 });
    expect(p.untilTick).toBe(10);
  });
});

describe('IndexedDB save slots', () => {
  it('saves, lists, loads and deletes a slot with exact restoration', async () => {
    const sim = smallSim();
    sim.run(150);
    const meta = await saveSlot('slot-a', 'My save', sim.snapshot());
    expect(meta.tick).toBe(150);
    expect(meta.population[Kind.Plant] + meta.population[Kind.Herbivore] + meta.population[Kind.Predator]).toBe(sim.organisms.length);
    const list = await listSlots();
    expect(list.map((s) => s.id)).toContain('slot-a');
    const loaded = Simulation.fromSnapshot(await loadSlot('slot-a'));
    expect(loaded.hash()).toBe(sim.hash());
    loaded.run(100);
    sim.run(100);
    expect(loaded.hash()).toBe(sim.hash());
    await deleteSlot('slot-a');
    expect((await listSlots()).map((s) => s.id)).not.toContain('slot-a');
    await expect(loadSlot('slot-a')).rejects.toThrow();
  });

  it('stores experiment protocols', async () => {
    const sim = smallSim();
    await saveExperiment({ format: 'biosphere-zero-experiment', version: 1, name: 'exp', config: sim.config, interventions: [], untilTick: 0 });
    expect((await listExperiments()).length).toBeGreaterThan(0);
  });
});
