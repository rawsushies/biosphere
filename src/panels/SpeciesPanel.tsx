import { useMemo, useState } from 'react';
import { useApp, useSim } from '../components/AppContext';
import { KIND_NAMES } from '../simulation/core/constants';
import { express, normalizeGenome, TRAIT_KEYS, traitVector, traitLabel, traitUnit } from '../simulation/evolution/genome';
import { speciesColorCss } from '../renderer/palette';
import { formatDuration, formatSimTime } from '../shared/time';
import type { SpeciesSummary } from '../workers/protocol';

export function SpeciesPanel() {
  const sim = useSim();
  const { ui, setUi } = useApp();
  const [filter, setFilter] = useState<'extant' | 'all'>('extant');
  const [kind, setKind] = useState<number | -1>(-1);
  const species = sim.stats?.species ?? [];
  const list = useMemo(
    () => species
      .filter((s) => (filter === 'all' || s.extinctTick < 0) && (kind === -1 || s.kind === kind))
      .sort((a, b) => b.population - a.population || a.id - b.id),
    [species, filter, kind],
  );
  const focus = species.find((s) => s.id === ui.focusSpecies) ?? null;

  if (focus) return <SpeciesProfile s={focus} all={species} onBack={() => setUi({ focusSpecies: null })} />;
  return (
    <div className="panel-scroll" data-testid="species-panel">
      <div className="filters">
        <div className="seg">
          <button className={`chip ${filter === 'extant' ? 'on' : ''}`} onClick={() => setFilter('extant')}>Extant</button>
          <button className={`chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>All ({species.length})</button>
        </div>
        <div className="seg">
          {[-1, 0, 1, 2].map((k) => (
            <button key={k} className={`chip ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>{k === -1 ? 'All kinds' : KIND_NAMES[k]}</button>
          ))}
        </div>
      </div>
      {list.length === 0 && <div className="empty">No species match this filter.</div>}
      <ul className="species-list">
        {list.map((s) => (
          <li key={s.id} className={s.extinctTick >= 0 ? 'extinct' : ''} onClick={() => setUi({ focusSpecies: s.id })} data-testid="species-row">
            <i className="swatch" style={{ background: speciesColorCss(s.kind, s.hue) }} />
            <div className="sp-main">
              <div className="sp-name">{s.name}</div>
              <div className="sp-sub">{KIND_NAMES[s.kind]} · since {formatSimTime(s.originTick)}{s.extinctTick >= 0 ? ` · extinct ${formatSimTime(s.extinctTick)}` : ''}</div>
            </div>
            <div className="sp-pop">{s.population.toLocaleString()}</div>
            <button
              className={`icon-btn ${ui.highlightSpecies === s.id ? 'on' : ''}`}
              title="Highlight in world"
              aria-label={`Highlight ${s.name}`}
              onClick={(e) => { e.stopPropagation(); setUi({ highlightSpecies: ui.highlightSpecies === s.id ? 0 : s.id }); }}
            >◉</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SpeciesProfile({ s, all, onBack }: { s: SpeciesSummary; all: SpeciesSummary[]; onBack: () => void }) {
  const { client, ui, setUi } = useApp();
  const sim = useSim();
  const g = normalizeGenome(s.centroid);
  const ph = express(g, s.kind);
  const traits = traitVector(ph, g);
  const parent = all.find((p) => p.id === s.parentId);
  const daughters = all.filter((d) => d.parentId === s.id);
  const age = (s.extinctTick >= 0 ? s.extinctTick : sim.tick) - s.originTick;
  return (
    <div className="panel-scroll" data-testid="species-profile">
      <button className="btn small" onClick={onBack}>← All species</button>
      <h3 className="profile-title"><i className="swatch" style={{ background: speciesColorCss(s.kind, s.hue) }} />{s.name}</h3>
      <div className="kv">
        <span>Trophic level</span><b>{KIND_NAMES[s.kind]}</b>
        <span>Status</span><b>{s.extinctTick >= 0 ? `Extinct at ${formatSimTime(s.extinctTick)}` : 'Extant'}</b>
        <span>Population</span><b>{s.population} (peak {s.peakPopulation})</b>
        <span>Members ever</span><b>{s.totalBorn}</b>
        <span>Origin</span><b>{formatSimTime(s.originTick)} · {formatDuration(age)} lineage age</b>
        <span>Ancestor</span><b>{parent ? <a onClick={() => setUi({ focusSpecies: parent.id })}>{parent.name}</a> : 'Founder lineage'}</b>
        <span>Daughter species</span><b>{daughters.length ? daughters.map((d) => d.name).join(', ') : 'none'}</b>
        <span>Mean generation</span><b>{s.meanGeneration.toFixed(1)}</b>
      </div>
      <h4>Mean phenotype (centroid of living members)</h4>
      <table className="trait-table">
        <tbody>
          {TRAIT_KEYS.map((k, i) => (
            <tr key={k}><td>{traitLabel(s.kind, i)}</td><td className="num">{Number.isFinite(traits[i]) ? `${traits[i].toFixed(i === 1 && s.kind !== 0 ? 3 : 2)} ${traitUnit(s.kind, i)}` : 'not expressed'}</td><td><div className="gene-bar"><i style={{ width: `${g[i] * 100}%` }} /></div></td></tr>
          ))}
        </tbody>
      </table>
      <div className="row-actions">
        <button className="btn" onClick={() => setUi({ highlightSpecies: ui.highlightSpecies === s.id ? 0 : s.id })}>{ui.highlightSpecies === s.id ? 'Clear highlight' : 'Highlight in world'}</button>
        {s.extinctTick < 0 && <button className="btn" onClick={() => client.command({ type: 'cull', x: (sim.config?.size ?? 96) / 2, z: (sim.config?.size ?? 96) / 2, radius: 400, speciesId: s.id })}>Remove all members</button>}
        <button className="btn" onClick={() => setUi({ rightTab: 'lab', tool: { kind: 'introduce', organism: s.kind, count: 10, preset: '', fromSpeciesId: s.id } })}>Introduce members…</button>
      </div>
    </div>
  );
}
