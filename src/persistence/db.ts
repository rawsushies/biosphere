import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { SimSnapshot } from '../simulation/core/types';
import { validateSnapshot, type ExperimentProtocol } from './saveFormat';

/**
 * IndexedDB persistence. Save slots hold full validated snapshots (typed
 * arrays are stored natively via structured clone). Experiments hold
 * replayable protocols. Metadata is kept separately so listing slots does
 * not deserialise every snapshot.
 */
export interface SlotMeta {
  id: string;
  name: string;
  worldName: string;
  seed: string;
  tick: number;
  savedAt: number; // wall-clock ms, display only
  population: [number, number, number];
  species: number;
  bytesEstimate: number;
}

interface BiosphereDB extends DBSchema {
  slotMeta: { key: string; value: SlotMeta };
  slotData: { key: string; value: { id: string; snapshot: SimSnapshot } };
  experiments: { key: string; value: ExperimentProtocol & { id: string; savedAt: number } };
}

export const MAX_SLOTS = 12;
let dbPromise: Promise<IDBPDatabase<BiosphereDB>> | null = null;

export function getDB(): Promise<IDBPDatabase<BiosphereDB>> {
  if (!dbPromise) {
    dbPromise = openDB<BiosphereDB>('biosphere-zero', 1, {
      upgrade(db) {
        db.createObjectStore('slotMeta', { keyPath: 'id' });
        db.createObjectStore('slotData', { keyPath: 'id' });
        db.createObjectStore('experiments', { keyPath: 'id' });
      },
    });
  }
  return dbPromise;
}

/** For tests: drop the cached connection. */
export function resetDBConnection(): void {
  dbPromise = null;
}

export function estimateBytes(s: SimSnapshot): number {
  const N = s.config.size * s.config.size;
  return N * 4 * 12 + s.organisms.length * 260 + s.history.length * 900 + s.species.length * 200 + s.log.length * 120;
}

export async function listSlots(): Promise<SlotMeta[]> {
  const db = await getDB();
  const all = await db.getAll('slotMeta');
  return all.sort((a, b) => b.savedAt - a.savedAt);
}

export async function saveSlot(id: string, name: string, snapshot: SimSnapshot): Promise<SlotMeta> {
  const validated = validateSnapshot(snapshot);
  const db = await getDB();
  const existing = await db.getAllKeys('slotMeta');
  if (!existing.includes(id) && existing.length >= MAX_SLOTS) {
    throw new Error(`All ${MAX_SLOTS} save slots are in use; overwrite or delete one first.`);
  }
  const pop: [number, number, number] = [0, 0, 0];
  for (const o of validated.organisms) pop[o.kind]++;
  const meta: SlotMeta = {
    id,
    name: name.slice(0, 60) || 'Untitled save',
    worldName: validated.config.name,
    seed: validated.config.seed,
    tick: validated.tick,
    savedAt: Date.now(),
    population: pop,
    species: validated.species.filter((s) => s.extinctTick < 0).length,
    bytesEstimate: estimateBytes(validated),
  };
  const tx = db.transaction(['slotMeta', 'slotData'], 'readwrite');
  await Promise.all([tx.objectStore('slotData').put({ id, snapshot: validated }), tx.objectStore('slotMeta').put(meta), tx.done]);
  return meta;
}

export async function loadSlot(id: string): Promise<SimSnapshot> {
  const db = await getDB();
  const rec = await db.get('slotData', id);
  if (!rec) throw new Error(`Save slot ${id} not found`);
  return validateSnapshot(rec.snapshot);
}

export async function deleteSlot(id: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['slotMeta', 'slotData'], 'readwrite');
  await Promise.all([tx.objectStore('slotData').delete(id), tx.objectStore('slotMeta').delete(id), tx.done]);
}

export async function saveExperiment(p: ExperimentProtocol): Promise<string> {
  const db = await getDB();
  const id = `exp-${Date.now().toString(36)}`;
  await db.put('experiments', { ...p, id, savedAt: Date.now() });
  return id;
}

export async function listExperiments(): Promise<(ExperimentProtocol & { id: string; savedAt: number })[]> {
  const db = await getDB();
  return (await db.getAll('experiments')).sort((a, b) => b.savedAt - a.savedAt);
}

export async function deleteExperiment(id: string): Promise<void> {
  const db = await getDB();
  await db.delete('experiments', id);
}
