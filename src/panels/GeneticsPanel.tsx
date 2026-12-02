import { useMemo, useState } from 'react';
import { useSim } from '../components/AppContext';
import { LineChart } from '../components/LineChart';
import { singleSeries } from '../analytics/series';
import { GENES, TRAIT_KEYS, TRAIT_UNITS } from '../simulation/evolution/genome';
import { KIND_NAMES } from '../simulation/core/constants';
import { KIND_COLORS } from '../shared/colors';

/** Small multiples of population-mean trait trajectories (one axis each). */
export function GeneticsPanel() {
  const sim = useSim();
  const [kind, setKind] = useState(1);
  const h = sim.history;
  const series = useMemo(
    () => TRAIT_KEYS.map((k, i) => singleSeries(h, k, GENES[i].label, KIND_COLORS[kind], (s) => s.kinds[kind].traitMeans[i])),
    [h, kind],
  );
  const diversity = useMemo(
    () => [0, 1, 2].map((k) => singleSeries(h, `d${k}`, KIND_NAMES[k], KIND_COLORS[k], (s) => s.kinds[k].diversity)),
    [h],
  );
  return (
    <div className="panel-scroll" data-testid="genetics-panel">
      <LineChart title="Genetic variation" yLabel="mean per-gene SD" series={diversity} yMin={0} formatY={(v) => v.toFixed(3)} />
      <div className="filters">
        <div className="seg">
          {[0, 1, 2].map((k) => <button key={k} className={`chip ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>{KIND_NAMES[k]}s</button>)}
        </div>
      </div>
      <p className="footnote">Population means of expressed traits over simulation time. Directional drift in a trait under constant conditions is evidence of selection or drift; compare against interventions in the Events tab.{kind === 0 ? ' Producers express speed as seed dispersal and camouflage as chemical defence; vision and aggression are unexpressed.' : ''}</p>
      <div className="multiples">
        {series.map((s, i) => (
          <LineChart key={s.id} title={s.label} yLabel={TRAIT_UNITS[i] || undefined} series={[s]} height={84} formatY={(v) => (Math.abs(v) < 1 ? v.toFixed(2) : v.toFixed(1))} />
        ))}
      </div>
    </div>
  );
}
