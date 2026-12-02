import { useMemo, useState } from 'react';
import { useApp, useSim } from '../components/AppContext';
import { lineageOrder } from '../analytics/series';
import { speciesColorCss } from '../renderer/palette';
import { KIND_NAMES, TICKS_PER_YEAR } from '../simulation/core/constants';
import { formatSimTime } from '../shared/time';

const ROW = 22;
const W = 340;
const L = 8, R = 8;

/**
 * Phylogeny of species records: each row is a species, its bar spans origin
 * to extinction (or now); a connector links it to its parent at the moment
 * of divergence. Rows are ordered depth-first so clades stay contiguous.
 */
export function LineagePanel() {
  const sim = useSim();
  const { ui, setUi } = useApp();
  const [hideTiny, setHideTiny] = useState(true);
  const species = sim.stats?.species ?? [];
  const rows = useMemo(() => {
    const visible = hideTiny ? species.filter((s) => s.totalBorn >= 3 || s.extinctTick < 0) : species;
    return lineageOrder(visible);
  }, [species, hideTiny]);
  const now = Math.max(1, sim.tick);
  const sx = (t: number) => L + (t / now) * (W - L - R);
  const index = new Map(rows.map((r, i) => [r.id, i]));
  const H = Math.max(40, rows.length * ROW + 24);

  if (!species.length) return <div className="empty">No species yet.</div>;
  return (
    <div className="panel-scroll" data-testid="lineage-panel">
      <div className="filters">
        <label className="check"><input type="checkbox" checked={hideTiny} onChange={(e) => setHideTiny(e.target.checked)} /> Hide ephemeral extinct lineages</label>
      </div>
      <svg className="lineage" viewBox={`0 0 ${W} ${H}`} style={{ height: H }}>
        {[...Array(Math.min(8, Math.ceil(now / TICKS_PER_YEAR)) + 1).keys()].map((i) => {
          const t = (i / Math.min(8, Math.ceil(now / TICKS_PER_YEAR))) * now;
          return <g key={i}><line x1={sx(t)} x2={sx(t)} y1={0} y2={H - 14} className="grid" /><text x={sx(t)} y={H - 3} className="tick" textAnchor="middle">Y{(t / TICKS_PER_YEAR).toFixed(1)}</text></g>;
        })}
        {rows.map((s, i) => {
          const y = i * ROW + 16;
          const end = s.extinctTick >= 0 ? s.extinctTick : now;
          const pi = index.get(s.parentId);
          const color = speciesColorCss(s.kind, s.hue);
          return (
            <g key={s.id} className="lin-row" onClick={() => setUi({ focusSpecies: s.id, leftTab: 'species' })}>
              <title>{`${s.name} (${KIND_NAMES[s.kind]}) — ${formatSimTime(s.originTick)} → ${s.extinctTick >= 0 ? formatSimTime(s.extinctTick) : 'extant'}; peak ${s.peakPopulation}`}</title>
              {pi !== undefined && <path d={`M${sx(s.originTick)},${pi * ROW + 16} V${y}`} className="lin-link" />}
              <rect x={sx(s.originTick)} y={y - 3} width={Math.max(2, sx(end) - sx(s.originTick))} height={6} rx={3} fill={color} opacity={s.extinctTick >= 0 ? 0.45 : 1} stroke={ui.highlightSpecies === s.id ? '#f2c46b' : 'none'} strokeWidth={2} />
              {s.extinctTick >= 0 && <text x={sx(end) + 3} y={y + 3} className="tick">✕</text>}
              <text x={Math.min(sx(s.originTick) + 4, W - 120)} y={y - 5} className="lin-label">{s.name}{s.extinctTick < 0 ? ` · ${s.population}` : ''}</text>
            </g>
          );
        })}
      </svg>
      <p className="footnote">Bars: species lifetime in simulation time. Faded bars with ✕ are extinct. Click a lineage to open its profile.</p>
    </div>
  );
}
