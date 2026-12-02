import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../simulation/core/constants';
import type { StatsSample } from '../simulation/core/types';
import type { SpeciesSummary } from '../workers/protocol';

export interface Series {
  id: string;
  label: string;
  color: string;
  points: [number, number][]; // [simulation years, value]
}

/** X coordinate for charts: simulation years at the sample tick. */
export const xYears = (s: StatsSample): number => s.tick / TICKS_PER_YEAR;

export function kindSeries(history: StatsSample[], pick: (s: StatsSample, k: number) => number, labels: string[], colors: readonly string[]): Series[] {
  return [0, 1, 2].map((k) => ({
    id: `k${k}`,
    label: labels[k],
    color: colors[k],
    points: history.map((s) => [xYears(s), pick(s, k)] as [number, number]).filter((p) => Number.isFinite(p[1])),
  }));
}

/**
 * Births or deaths per simulated day. Each sample's counter covers
 * `interval` ticks (which doubles after history compaction), so dividing by
 * the interval keeps rates comparable across the whole history.
 */
export function perDay(count: number, intervalTicks: number): number {
  return intervalTicks > 0 ? (count / intervalTicks) * TICKS_PER_DAY : NaN;
}

export function singleSeries(history: StatsSample[], id: string, label: string, color: string, pick: (s: StatsSample) => number): Series {
  return { id, label, color, points: history.map((s) => [xYears(s), pick(s)] as [number, number]).filter((p) => Number.isFinite(p[1])) };
}

/** Shannon diversity index (H') over extant species of a kind (exact counts). */
export function shannon(species: SpeciesSummary[], kind?: number): number {
  const pops = species.filter((s) => s.extinctTick < 0 && s.population > 0 && (kind === undefined || s.kind === kind)).map((s) => s.population);
  const total = pops.reduce((a, b) => a + b, 0);
  if (!total) return 0;
  return -pops.reduce((h, p) => h + (p / total) * Math.log(p / total), 0);
}

/** Lineage layout: depth-first ordering so each clade occupies a contiguous band. */
export function lineageOrder(species: SpeciesSummary[]): SpeciesSummary[] {
  const children = new Map<number, SpeciesSummary[]>();
  const byId = new Map(species.map((s) => [s.id, s]));
  const roots: SpeciesSummary[] = [];
  for (const s of species) {
    if (s.parentId && byId.has(s.parentId)) {
      const arr = children.get(s.parentId) ?? [];
      arr.push(s);
      children.set(s.parentId, arr);
    } else roots.push(s);
  }
  const out: SpeciesSummary[] = [];
  const visit = (s: SpeciesSummary) => {
    out.push(s);
    for (const c of (children.get(s.id) ?? []).sort((a, b) => a.originTick - b.originTick)) visit(c);
  };
  for (const r of roots.sort((a, b) => a.kind - b.kind || a.id - b.id)) visit(r);
  return out;
}
