import { Kind } from '../simulation/core/constants';

/** Trait templates (normalised genes) for introducing organisms. */
export const PRESETS: Record<number, { id: string; label: string; traits: Record<string, number> }[]> = {
  [Kind.Plant]: [
    { id: 'grass', label: 'Fast grass', traits: { size: 0.3, metabolism: 0.7, reproduction: 0.8, lifespan: 0.2, speed: 0.7, hue: 0.25, markerA: 0.1, markerB: 0.9 } },
    { id: 'shrub', label: 'Hardy shrub', traits: { size: 0.6, metabolism: 0.45, thermalTolerance: 0.8, camouflage: 0.6, lifespan: 0.7, hue: 0.45, markerA: 0.9, markerB: 0.1 } },
    { id: 'cold', label: 'Cold-adapted moss', traits: { size: 0.35, thermalOptimum: 0.2, thermalTolerance: 0.6, reproduction: 0.6, hue: 0.6, markerA: 0.2, markerB: 0.2 } },
  ],
  [Kind.Herbivore]: [
    { id: 'grazer', label: 'Swift grazer', traits: { size: 0.4, speed: 0.75, vision: 0.6, reproduction: 0.6, camouflage: 0.3, aggression: 0.15, hue: 0.15, markerA: 0.1, markerB: 0.9 } },
    { id: 'browser', label: 'Armoured browser', traits: { size: 0.85, speed: 0.3, metabolism: 0.7, aggression: 0.8, storage: 0.8, lifespan: 0.7, hue: 0.55, markerA: 0.9, markerB: 0.9 } },
    { id: 'cryptic', label: 'Cryptic forager', traits: { size: 0.45, camouflage: 0.9, vision: 0.7, reproduction: 0.5, hue: 0.35, markerA: 0.5, markerB: 0.05 } },
  ],
  [Kind.Predator]: [
    { id: 'stalker', label: 'Stalker', traits: { size: 0.5, speed: 0.55, camouflage: 0.8, aggression: 0.6, vision: 0.6, hue: 0.9, markerA: 0.95, markerB: 0.5 } },
    { id: 'pursuer', label: 'Pursuit hunter', traits: { size: 0.45, speed: 0.9, vision: 0.8, aggression: 0.7, metabolism: 0.3, hue: 0.05, markerA: 0.05, markerB: 0.95 } },
    { id: 'brute', label: 'Apex brute', traits: { size: 0.95, speed: 0.4, aggression: 0.95, storage: 0.8, lifespan: 0.8, hue: 0.7, markerA: 0.5, markerB: 0.05 } },
  ],
};

export function presetTraits(kind: number, id: string): Record<string, number> | undefined {
  return PRESETS[kind]?.find((p) => p.id === id)?.traits;
}
