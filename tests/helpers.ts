import { Simulation } from '../src/simulation/core/simulation';
import { DEFAULT_CONFIG, type WorldConfig } from '../src/simulation/core/types';

export const SMALL: WorldConfig = {
  ...DEFAULT_CONFIG,
  name: 'Test Basin',
  seed: 'test-seed',
  size: 48,
  initialPlants: 700,
  initialHerbivores: 80,
  initialPredators: 12,
  maxAnimals: 800,
};

export function smallSim(seed = 'test-seed', patch: Partial<WorldConfig> = {}): Simulation {
  return new Simulation({ ...SMALL, seed, ...patch });
}
