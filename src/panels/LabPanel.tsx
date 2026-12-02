import { useEffect, useRef, useState } from 'react';
import { useApp, useSim, type LabTool } from '../components/AppContext';
import { LAB_LIMITS } from '../simulation/core/interventions';
import { DEFAULT_LAB, type LabParams } from '../simulation/core/types';
import { EVENT_SPECS, EVENT_TYPES } from '../simulation/events/events';
import { KIND_NAMES } from '../simulation/core/constants';
import { PRESETS } from './presets';
import { formatSimTime } from '../shared/time';
import { deleteExperiment, listExperiments, saveExperiment } from '../persistence/db';
import { validateExperiment, type ExperimentProtocol } from '../persistence/saveFormat';

const SLIDERS: (keyof LabParams)[] = ['temperatureOffset', 'waterLevelOffset', 'vegetationGrowth', 'nutrientAvailability', 'mutationRate', 'reproductionCost', 'eventFrequency'];

function describeCommand(c: { type: string } & Record<string, unknown>): string {
  switch (c.type) {
    case 'setLab': return `${LAB_LIMITS[c.key as keyof LabParams]?.label ?? c.key} = ${Number(c.value).toFixed(3)}`;
    case 'event': return `Event: ${c.event} (${Math.round(Number(c.intensity) * 100)}%, ${c.duration} d)`;
    case 'introduce': return `Introduce ${c.count} ${KIND_NAMES[c.kind as number]}`;
    default: return `${c.type} at (${Number(c.x).toFixed(0)}, ${Number(c.z).toFixed(0)}) r=${Number(c.radius).toFixed(0)}`;
  }
}

export function LabPanel() {
  const { client, ui, setUi, toast } = useApp();
  const sim = useSim();
  const lab = sim.stats?.lab ?? DEFAULT_LAB;
  const [draft, setDraft] = useState<LabParams>(lab);
  const [evType, setEvType] = useState<(typeof EVENT_TYPES)[number]>('drought');
  const [evIntensity, setEvIntensity] = useState(0.7);
  const [evDays, setEvDays] = useState(30);
  const [introKind, setIntroKind] = useState(1);
  const [introPreset, setIntroPreset] = useState('grazer');
  const [introCount, setIntroCount] = useState(12);
  const [experiments, setExperiments] = useState<(ExperimentProtocol & { id: string; savedAt: number })[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const editing = useRef<Set<string>>(new Set());

  // Keep sliders in sync with the simulation unless the user is dragging one.
  useEffect(() => {
    setDraft((d) => {
      const next = { ...lab };
      for (const k of editing.current) next[k as keyof LabParams] = d[k as keyof LabParams];
      return next;
    });
  }, [lab]);

  useEffect(() => { listExperiments().then(setExperiments).catch(() => setExperiments([])); }, []);

  const commit = (key: keyof LabParams, value: number) => {
    editing.current.delete(key);
    if (Math.abs(value - lab[key]) < 1e-9) return;
    client.command({ type: 'setLab', key, value });
  };

  const toolBtn = (label: string, tool: LabTool, testId: string) => {
    const on = JSON.stringify(ui.tool) === JSON.stringify(tool);
    return <button className={`chip ${on ? 'on' : ''}`} data-testid={testId} onClick={() => setUi({ tool: on ? { kind: 'none' } : tool })}>{label}</button>;
  };

  const protocol = (): ExperimentProtocol | null => sim.config ? ({
    format: 'biosphere-zero-experiment',
    version: 1,
    name: `${sim.config.name} experiment`,
    config: sim.config,
    interventions: sim.stats?.interventions ?? [],
    untilTick: sim.tick,
  }) : null;

  const exportProtocol = async () => {
    const p = protocol();
    if (!p) return;
    const { hash } = await client.hash();
    const blob = new Blob([JSON.stringify({ ...p, finalHash: hash }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${p.config.seed}-t${p.untilTick}.experiment.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const importProtocol = async (file: File) => {
    try {
      const p = validateExperiment(JSON.parse(await file.text()));
      client.replay(p.config, p.interventions, p.untilTick);
      toast(`Replaying "${p.name}" to tick ${p.untilTick}${p.finalHash ? ` (expected hash ${p.finalHash})` : ''}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const interventions = sim.stats?.interventions ?? [];
  const regionalTool = ui.tool.kind === 'introduce' ? ui.tool : null;
  return (
    <div className="panel-scroll" data-testid="lab-panel">
      <section className="card">
        <h4>Global conditions</h4>
        {SLIDERS.map((k) => {
          const lim = LAB_LIMITS[k];
          return (
            <label key={k} className="slider">
              <span>{lim.label}</span>
              <input
                type="range" min={lim.min} max={lim.max} step={lim.step} value={draft[k]}
                data-testid={`lab-${k}`}
                onChange={(e) => { editing.current.add(k); setDraft({ ...draft, [k]: Number(e.target.value) }); }}
                onPointerUp={(e) => commit(k, Number((e.target as HTMLInputElement).value))}
                onKeyUp={(e) => commit(k, Number((e.target as HTMLInputElement).value))}
              />
              <b>{draft[k].toFixed(lim.step < 0.01 ? 3 : lim.step < 1 ? 2 : 0)}{lim.unit}</b>
            </label>
          );
        })}
        <label className="check"><input type="checkbox" checked={lab.naturalEvents > 0} onChange={(e) => client.command({ type: 'setLab', key: 'naturalEvents', value: e.target.checked ? 1 : 0 })} data-testid="lab-naturalEvents" /> Natural disturbances enabled</label>
        <button className="btn small" onClick={() => { for (const k of SLIDERS) if (lab[k] !== DEFAULT_LAB[k]) client.command({ type: 'setLab', key: k, value: DEFAULT_LAB[k] }); }}>Reset to baseline</button>
      </section>

      <section className="card">
        <h4>Map tools <span className="muted">— select, then click terrain</span></h4>
        <div className="seg wrap">
          {toolBtn('Add water', { kind: 'water', amount: 0.6 }, 'tool-water')}
          {toolBtn('Drain water', { kind: 'water', amount: -0.6 }, 'tool-drain')}
          {toolBtn('Fertilise', { kind: 'fertilize', amount: 0.6 }, 'tool-fertilize')}
          {toolBtn('Deplete soil', { kind: 'fertilize', amount: -0.6 }, 'tool-deplete')}
          {toolBtn('Plant vegetation', { kind: 'vegetation', density: 0.9 }, 'tool-plant')}
          {toolBtn('Clear vegetation', { kind: 'vegetation', density: 0 }, 'tool-clear')}
          {toolBtn('Ignite wildfire', { kind: 'event', event: 'wildfire' }, 'tool-fire')}
          {toolBtn('Seed blight', { kind: 'event', event: 'blight' }, 'tool-blight')}
          {toolBtn('Cull organisms', { kind: 'cull' }, 'tool-cull')}
        </div>
        <label className="slider"><span>Brush radius</span><input type="range" min={2} max={30} step={1} value={ui.brush} onChange={(e) => setUi({ brush: Number(e.target.value) })} /><b>{ui.brush}</b></label>
      </section>

      <section className="card">
        <h4>Introduce organisms</h4>
        {regionalTool?.fromSpeciesId ? (
          <div className="notice">Cloning species #{regionalTool.fromSpeciesId} — click terrain to release {regionalTool.count}. <button className="btn small" onClick={() => setUi({ tool: { kind: 'none' } })}>Cancel</button></div>
        ) : (
          <>
            <div className="seg">
              {[0, 1, 2].map((k) => <button key={k} className={`chip ${introKind === k ? 'on' : ''}`} onClick={() => { setIntroKind(k); setIntroPreset(PRESETS[k][0].id); }}>{KIND_NAMES[k]}</button>)}
            </div>
            <div className="seg wrap">
              {PRESETS[introKind].map((p) => <button key={p.id} className={`chip ${introPreset === p.id ? 'on' : ''}`} onClick={() => setIntroPreset(p.id)}>{p.label}</button>)}
            </div>
            <label className="slider"><span>Count</span><input type="range" min={1} max={60} value={introCount} onChange={(e) => setIntroCount(Number(e.target.value))} /><b>{introCount}</b></label>
            {toolBtn('Release at clicked point', { kind: 'introduce', organism: introKind, count: introCount, preset: introPreset }, 'tool-introduce')}
          </>
        )}
      </section>

      <section className="card">
        <h4>Trigger disturbance</h4>
        <select value={evType} onChange={(e) => setEvType(e.target.value as typeof evType)} data-testid="event-type">
          {EVENT_TYPES.map((t) => <option key={t} value={t}>{EVENT_SPECS[t].label}</option>)}
        </select>
        <p className="footnote">{EVENT_SPECS[evType].description}{EVENT_SPECS[evType].regional ? ' Regional events centre on the world middle here; use the map tool to target a location.' : ''}</p>
        <label className="slider"><span>Intensity</span><input type="range" min={0.1} max={1} step={0.05} value={evIntensity} onChange={(e) => setEvIntensity(Number(e.target.value))} /><b>{Math.round(evIntensity * 100)}%</b></label>
        <label className="slider"><span>Duration</span><input type="range" min={1} max={120} value={evDays} onChange={(e) => setEvDays(Number(e.target.value))} /><b>{evDays} d</b></label>
        <button className="btn primary" data-testid="trigger-event" onClick={() => {
          const n = sim.config?.size ?? 96;
          client.command({ type: 'event', event: evType, intensity: evIntensity, duration: evDays, x: n / 2, z: n / 2, radius: EVENT_SPECS[evType].regional ? 16 : n });
          toast(`${EVENT_SPECS[evType].label} triggered`);
        }}>Trigger {EVENT_SPECS[evType].label.toLowerCase()}</button>
      </section>

      <section className="card">
        <h4>Experiment record</h4>
        <p className="footnote">Every intervention is stored with its simulation tick. Replaying regenerates the world from its seed and re-applies them at the same ticks — the deterministic engine reproduces the exact state.</p>
        <div className="row-actions">
          <button className="btn" data-testid="replay-experiment" disabled={!sim.config} onClick={() => { const p = protocol(); if (p) { client.replay(p.config, p.interventions, p.untilTick); toast('Reproducing experiment from seed…'); } }}>Reproduce from seed</button>
          <button className="btn" onClick={async () => { const p = protocol(); if (p) { await saveExperiment(p); setExperiments(await listExperiments()); toast('Experiment saved'); } }}>Save protocol</button>
          <button className="btn" onClick={exportProtocol}>Export file</button>
          <button className="btn" onClick={() => fileRef.current?.click()}>Import file</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importProtocol(f); e.target.value = ''; }} />
        </div>
        {interventions.length === 0 ? <div className="muted">No interventions yet — this world is running unperturbed.</div> : (
          <ol className="log compact" data-testid="intervention-history">
            {interventions.slice().reverse().slice(0, 60).map((r) => (
              <li key={r.seq}><span className="log-time">{formatSimTime(r.tick)}</span><span className="log-msg">{describeCommand(r.command as never)}</span></li>
            ))}
          </ol>
        )}
        {experiments.length > 0 && (
          <>
            <h4>Saved protocols</h4>
            <ul className="slot-list">
              {experiments.map((x) => (
                <li key={x.id}>
                  <div><b>{x.name}</b><div className="muted">seed “{x.config.seed}” · {x.interventions.length} interventions · to {formatSimTime(x.untilTick)}</div></div>
                  <button className="btn small" onClick={() => client.replay(x.config, x.interventions, x.untilTick)}>Replay</button>
                  <button className="btn small" onClick={async () => { await deleteExperiment(x.id); setExperiments(await listExperiments()); }}>Delete</button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
