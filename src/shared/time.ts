import { DAYS_PER_YEAR, TICKS_PER_DAY, TICKS_PER_YEAR } from '../simulation/core/constants';
import { SEASON_NAMES, seasonIndex } from '../simulation/environment/world';

/** Simulation time only — never mixed with wall-clock time. */
export function formatSimTime(tick: number): string {
  const year = Math.floor(tick / TICKS_PER_YEAR) + 1;
  const day = (Math.floor(tick / TICKS_PER_DAY) % DAYS_PER_YEAR) + 1;
  return `Y${year} · D${day}`;
}

export function seasonName(tick: number): string {
  return SEASON_NAMES[seasonIndex(tick)];
}

export function ticksToYears(t: number): number {
  return t / TICKS_PER_YEAR;
}

export function formatDuration(ticks: number): string {
  if (ticks >= TICKS_PER_YEAR) return `${(ticks / TICKS_PER_YEAR).toFixed(1)} yr`;
  return `${Math.round(ticks / TICKS_PER_DAY)} d`;
}

export function fmt(v: number, digits = 1): string {
  if (!Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 10000) return `${(v / 1000).toFixed(1)}k`;
  return v.toFixed(digits);
}
