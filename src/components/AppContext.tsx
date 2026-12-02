import { createContext, useContext, useSyncExternalStore } from 'react';
import type { SimClient, ClientState } from '../workers/client';
import type { OverlayMode } from '../renderer/palette';
import type { SceneRenderer } from '../renderer/SceneRenderer';

export type LabTool =
  | { kind: 'none' }
  | { kind: 'water'; amount: number }
  | { kind: 'fertilize'; amount: number }
  | { kind: 'vegetation'; density: number }
  | { kind: 'event'; event: 'wildfire' | 'blight' }
  | { kind: 'introduce'; organism: number; count: number; preset: string; fromSpeciesId?: number }
  | { kind: 'cull' };

export interface UiState {
  selectedId: number | null;
  follow: boolean;
  overlay: OverlayMode;
  highlightSpecies: number;
  focusSpecies: number | null;
  tool: LabTool;
  brush: number;
  leftTab: string;
  rightTab: string;
  visible: [boolean, boolean, boolean];
}

export interface AppCtx {
  client: SimClient;
  ui: UiState;
  setUi: (patch: Partial<UiState>) => void;
  renderer: React.MutableRefObject<SceneRenderer | null>;
  toast: (msg: string, kind?: 'info' | 'error') => void;
}

export const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('AppContext missing');
  return c;
}

export function useSim(): ClientState {
  const { client } = useApp();
  return useSyncExternalStore(client.subscribe, client.getState);
}
