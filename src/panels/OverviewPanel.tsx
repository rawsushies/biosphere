import { useMemo } from 'react';
import { useSim } from '../components/AppContext';
import { LineChart } from '../components/LineChart';
import { kindSeries, perDay, shannon, singleSeries } from '../analytics/series';
import { KIND_COLORS, NEUTRAL_SERIES } from '../shared/colors';
import { fmt, formatDuration } from '../shared/time';
import { DEATH_CAUSE_NAMES } from '../simulation/core/types';
import { TICKS_PER_YEAR } from '../simulation/core/constants';

const LABELS = ['Producers', 'Herbivores', 'Predators'];

export function OverviewPanel() {
  const sim = useSim();
  const h = sim.history;
  const stats = sim.stats;
  const last = h[h.length - 1];

  const charts = useMemo(() => ({
    population: kindSeries(h, (s, k) => s.kinds[k].population, LABELS, KIND_COLORS),
    animals: kindSeries(h, (s, k) => s.kinds[k].population, LABELS, KIND_COLORS).slice(1),
    births: kindSeries(h, (s, k) => perDay(s.kinds[k].births, s.interval), LABELS, KIND_COLORS).slice(1),
    deaths: kindSeries(h, (s, k) => perDay(s.kinds[k].deaths, s.interval), LABELS, KIND_COLORS).slice(1),
    biomass: kindSeries(h, (s, k) => s.kinds[k].biomass, LABELS, KIND_COLORS),
    richness: kindSeries(h, (s, k) => s.kinds[k].species, LABELS, KIND_COLORS),
    ratio: [singleSeries(h, 'ratio', 'Predators per herbivore', NEUTRAL_SERIES, (s) => s.predatorPreyRatio)],
    temperature: [singleSeries(h, 't', 'Mean land temperature', NEUTRAL_SERIES, (s) => s.meanTemperature)],
    moisture: [singleSeries(h, 'm', 'Mean soil moisture', NEUTRAL_SERIES, (s) => s.meanMoisture)],
    water: [singleSeries(h, 'w', 'Water cover', NEUTRAL_SERIES, (s) => s.waterFraction * 100)],
  }), [h]);

  // Death causes over the last simulated year (exact sums of interval counters).
  const causes = useMemo(() => {
    const out = new Array(13).fill(0);
    if (!last) return out;
    for (let i = h.length - 1; i >= 0 && h[i].tick > last.tick - TICKS_PER_YEAR; i--) h[i].deathCauses.forEach((v, c) => (out[c] += v));
    return out;
  }, [h, last]);
  const causeTotal = causes.reduce((a, b) => a + b, 0);

  if (!last || !stats) return <div className="empty">Waiting for the first census…</div>;
  const extant = stats.species.filter((s) => s.extinctTick < 0);
  const extinct = stats.species.filter((s) => s.extinctTick >= 0).length;
  // Mean age at death over the last simulated year: Σ(mean × deaths) / Σ deaths.
  const lastAge = (k: number) => {
    let sum = 0, n = 0;
    for (let i = h.length - 1; i >= 0 && h[i].tick > last.tick - TICKS_PER_YEAR; i--) {
      const ks = h[i].kinds[k];
      if (ks.deaths > 0 && Number.isFinite(ks.meanAgeAtDeath)) { sum += ks.meanAgeAtDeath * ks.deaths; n += ks.deaths; }
    }
    return n ? formatDuration(sum / n) : '—';
  };

  return (
    <div className="panel-scroll" data-testid="overview-panel">
      <div className="tiles">
        <Tile label="Extant species" value={String(extant.length)} sub={`${extinct} extinct · H′ ${shannon(stats.species).toFixed(2)}`} help="Shannon index H′ over exact species populations" />
        <Tile label="Births (total)" value={fmt(stats.totals.births.reduce((a, b) => a + b, 0), 0)} sub={`deaths ${fmt(stats.totals.deaths.reduce((a, b) => a + b, 0), 0)}`} help="Cumulative counters since world creation (includes producers)" />
        <Tile label="Predator : prey" value={Number.isFinite(last.predatorPreyRatio) ? last.predatorPreyRatio.toFixed(3) : '—'} sub="predators per herbivore" />
        <Tile label="Lifespan at death" value={lastAge(1)} sub={`herbivores · predators ${lastAge(2)}`} help="Mean age at death of individuals that died during the last simulated year" />
        <Tile label="Genetic variation" value={last.kinds[1].diversity.toFixed(3)} sub={`herb · pred ${last.kinds[2].diversity.toFixed(3)} · prod ${last.kinds[0].diversity.toFixed(3)}`} help="Mean per-gene standard deviation of the 11 trait genes (0 = clonal)" />
        <Tile label="Total energy" value={fmt(stats.totalEnergy, 0)} sub={`E in organisms + detritus`} help="Σ stored energy + body structure + soil detritus" />
      </div>

      <LineChart title="Population" yLabel="individuals" series={charts.population} testId="chart-population" yMin={0} />
      <LineChart title="Animal populations" yLabel="individuals" series={charts.animals} yMin={0} />
      <LineChart title="Animal births" yLabel="per simulated day" series={charts.births} yMin={0} />
      <LineChart title="Animal deaths" yLabel="per simulated day" series={charts.deaths} yMin={0} />
      <LineChart title="Biomass" yLabel="energy units (stored + structure)" series={charts.biomass} yMin={0} />
      <LineChart title="Species richness" yLabel="extant species" series={charts.richness} yMin={0} />
      <LineChart title="Predator : prey ratio" series={charts.ratio} yMin={0} formatY={(v) => v.toFixed(3)} />

      <section className="card">
        <h4>Causes of death · last simulated year</h4>
        {causeTotal === 0 ? <div className="muted">No deaths recorded yet.</div> : (
          <div className="bars">
            {causes.map((v, c) => v > 0 && (
              <div key={c} className="bar-row" title={`${v} deaths`}>
                <span>{DEATH_CAUSE_NAMES[c]}</span>
                <div className="bar"><i style={{ width: `${(v / causeTotal) * 100}%` }} /></div>
                <b>{v}</b>
              </div>
            ))}
          </div>
        )}
      </section>

      <LineChart title="Mean land temperature" yLabel="°C" series={charts.temperature} />
      <LineChart title="Mean soil moisture" yLabel="0–1" series={charts.moisture} formatY={(v) => v.toFixed(2)} />
      <LineChart title="Water cover" yLabel="% of cells" series={charts.water} />
      <p className="footnote">Sampling every {stats.statsInterval} ticks (sim time). Older history is merged pairwise to bound memory; rates are normalised per simulated day.</p>
    </div>
  );
}

function Tile({ label, value, sub, help }: { label: string; value: string; sub?: string; help?: string }) {
  return (
    <div className="tile" title={help}>
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {sub && <div className="tile-sub">{sub}</div>}
    </div>
  );
}
