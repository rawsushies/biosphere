import { useApp, useSim } from '../components/AppContext';
import { ACTION_NAMES, DEATH_CAUSE_NAMES } from '../simulation/core/types';
import { GENES, traitLabel, traitUnit } from '../simulation/evolution/genome';
import { KIND_NAMES } from '../simulation/core/constants';
import { BIOME_NAMES } from '../simulation/environment/world';
import { formatDuration, formatSimTime } from '../shared/time';
import { KIND_COLORS } from '../shared/colors';

function Meter({ label, value, max, unit, warn }: { label: string; value: number; max: number; unit?: string; warn?: boolean }) {
  const f = Math.max(0, Math.min(1, value / max));
  return (
    <div className="meter">
      <div className="meter-head"><span>{label}</span><b>{value.toFixed(value < 10 ? 2 : 0)}{unit ?? ''} / {max.toFixed(max < 10 ? 2 : 0)}{unit ?? ''}</b></div>
      <div className={`meter-bar ${warn ? 'warn' : ''}`}><i style={{ width: `${f * 100}%` }} /></div>
    </div>
  );
}

export function InspectorPanel() {
  const sim = useSim();
  const { client, ui, setUi } = useApp();
  const d = sim.detail;
  const species = sim.stats?.species ?? [];

  if (ui.selectedId !== null && d) {
    const sp = species.find((s) => s.id === d.speciesId);
    const centroid = sp?.centroid;
    const plant = d.kind === 0;
    return (
      <div className="panel-scroll" data-testid="organism-inspector">
        <div className="insp-head">
          <i className="swatch" style={{ background: KIND_COLORS[d.kind] }} />
          <div>
            <div className="insp-title">#{d.id} · {KIND_NAMES[d.kind]}</div>
            <div className="insp-sub"><a onClick={() => setUi({ focusSpecies: d.speciesId, leftTab: 'species' })}>{d.speciesName}</a> · generation {d.generation}</div>
          </div>
        </div>
        {!d.alive && <div className="notice">Deceased: {DEATH_CAUSE_NAMES[d.deathCause]}</div>}
        <div className="kv">
          <span>Behaviour</span><b data-testid="organism-action">{ACTION_NAMES[d.action]}</b>
          <span>Position</span><b>({d.x.toFixed(1)}, {d.z.toFixed(1)})</b>
          <span>Born</span><b>{formatSimTime(d.birthTick)}</b>
          <span>Parents</span><b>{d.parentA ? `#${d.parentA}${d.parentB ? ` × #${d.parentB}` : ' (clonal seed)'}` : 'founder'}</b>
          <span>Offspring</span><b>{d.offspring}</b>
          {!plant && <><span>Kills</span><b>{d.kills}</b></>}
          <span>{plant ? 'Biomass grazed' : 'Food consumed'}</span><b>{d.eaten.toFixed(1)} E</b>
          {!plant && <><span>Basal cost</span><b>{d.basalCost.toFixed(3)} E/tick</b></>}
          {!plant && <><span>Breeding cooldown</span><b>{d.cooldown > 0 ? formatDuration(d.cooldown) : 'ready'}</b></>}
        </div>
        <Meter label={plant ? 'Biomass' : 'Energy'} value={d.energy} max={d.maxEnergy} unit=" E" warn={d.energy / d.maxEnergy < 0.25} />
        {!plant && <Meter label="Hydration" value={d.hydration} max={1} warn={d.hydration < 0.3} />}
        {!plant && <Meter label="Health" value={d.health} max={1} warn={d.health < 0.4} />}
        <Meter label="Age (yr)" value={d.age / 800} max={d.lifespan / 800} />
        <div className="thermal">
          Local {d.cellTemperature.toFixed(1)} °C · optimum {d.thermalOptimum.toFixed(1)} ± {d.thermalTolerance.toFixed(1)} °C
          {Math.abs(d.cellTemperature - d.thermalOptimum) > d.thermalTolerance && <span className="warn-text"> · thermal stress</span>}
        </div>
        <h4>Genome <span className="muted">(gene value; tick = species mean)</span></h4>
        <div className="genome" data-testid="genome-view">
          {GENES.map((g, i) => (
            <div key={g.key} className={`gene ${g.neutral ? 'neutral' : ''}`} title={`${g.label}: ${d.genome[i].toFixed(3)}${centroid ? ` (species mean ${centroid[i].toFixed(3)})` : ''}`}>
              <span className="gene-label">{i < d.traits.length ? traitLabel(d.kind, i) : g.label}</span>
              <div className="gene-bar">
                <i style={{ width: `${d.genome[i] * 100}%` }} />
                {centroid && <em style={{ left: `${centroid[i] * 100}%` }} />}
              </div>
              <span className="gene-val">{i < d.traits.length ? (Number.isFinite(d.traits[i]) ? `${d.traits[i].toFixed(i === 1 && d.kind !== 0 ? 3 : 2)}${traitUnit(d.kind, i) ? ' ' + traitUnit(d.kind, i) : ''}` : '—') : d.genome[i].toFixed(2)}</span>
            </div>
          ))}
        </div>
        {d.ancestry.length > 0 && (
          <>
            <h4>Living maternal line</h4>
            <ol className="ancestry">
              {d.ancestry.map((a) => <li key={a.id}><a onClick={() => { client.select(a.id); setUi({ selectedId: a.id }); }}>#{a.id}</a> · gen {a.generation}{a.speciesId !== d.speciesId ? ` · ${species.find((s) => s.id === a.speciesId)?.name ?? 'other species'}` : ''}</li>)}
            </ol>
          </>
        )}
        <div className="row-actions">
          <button className={`btn ${ui.follow ? 'primary' : ''}`} onClick={() => setUi({ follow: !ui.follow })} data-testid="follow-toggle">{ui.follow ? 'Stop tracking' : 'Track with camera'}</button>
          <button className="btn" onClick={() => setUi({ highlightSpecies: ui.highlightSpecies === d.speciesId ? 0 : d.speciesId })}>Highlight species</button>
          <button className="btn" onClick={() => { client.select(null); setUi({ selectedId: null, follow: false }); }}>Deselect</button>
        </div>
      </div>
    );
  }

  if (ui.selectedId !== null && !d) {
    return <div className="empty">The selected organism is no longer alive. <button className="btn small" onClick={() => { client.select(null); setUi({ selectedId: null, follow: false }); }}>Clear</button></div>;
  }

  const c = sim.cell;
  if (c) {
    return (
      <div className="panel-scroll" data-testid="cell-inspector">
        <div className="insp-title">Terrain cell ({c.x}, {c.z})</div>
        <div className="kv">
          <span>Biome</span><b>{BIOME_NAMES[c.biome]}{c.river ? ' · river channel' : ''}</b>
          <span>Elevation</span><b>{c.elevation.toFixed(3)}</b>
          <span>Water</span><b>{c.isWater ? 'submerged' : 'dry land'}</b>
          <span>Temperature</span><b>{c.temperature.toFixed(1)} °C</b>
          <span>Soil moisture</span><b>{c.moisture.toFixed(2)}</b>
          <span>Sunlight</span><b>{c.sunlight.toFixed(2)}</b>
          <span>Soil nutrients</span><b>{c.nutrients.toFixed(3)}</b>
          <span>Detritus</span><b>{c.detritus.toFixed(2)} E</b>
          <span>Producer</span><b>{c.plantId ? <a onClick={() => { client.select(c.plantId); setUi({ selectedId: c.plantId }); }}>#{c.plantId} ({c.plantEnergy.toFixed(1)} E)</a> : 'none'}</b>
          <span>Animals within 3 u</span><b>{c.animalsNearby}</b>
        </div>
        <p className="footnote">Values are a live snapshot at the moment of the click.</p>
      </div>
    );
  }
  return (
    <div className="empty" data-testid="inspector-empty">
      Click an organism to inspect its genome and state, or click terrain to read local conditions.
    </div>
  );
}
