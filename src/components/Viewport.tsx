import { useEffect, useRef, useState } from 'react';
import { SceneRenderer, type PickResult } from '../renderer/SceneRenderer';
import { useApp, useSim } from './AppContext';
import { seasonIndex } from '../simulation/environment/world';
import { OVERLAYS, RAMP_DENSITY, RAMP_MOISTURE, RAMP_NUTRIENTS, RAMP_TEMPERATURE } from '../renderer/palette';
import { KIND_COLORS } from '../shared/colors';
import { presetTraits } from '../panels/presets';

const RAMPS: Record<string, number[]> = { temperature: RAMP_TEMPERATURE, moisture: RAMP_MOISTURE, nutrients: RAMP_NUTRIENTS, density: RAMP_DENSITY };
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

export function Viewport() {
  const { client, ui, setUi, renderer, toast } = useApp();
  const sim = useSim();
  const host = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ x: number; z: number } | null>(null);
  const [glError, setGlError] = useState<string | null>(null);
  const uiRef = useRef(ui);
  uiRef.current = ui;

  // Create the renderer once.
  useEffect(() => {
    if (!host.current) return;
    let r: SceneRenderer;
    try {
      r = new SceneRenderer(host.current);
    } catch (e) {
      setGlError(e instanceof Error ? e.message : String(e));
      return;
    }
    renderer.current = r;
    (window as unknown as { __biosphere?: unknown }).__biosphere = { renderer: r, client };
    const offFrame = client.onFrame((f) => r.setFrame(f.data, f.count, f.density, f.densityCols));
    const offEnv = client.onEnv((e) => r.setEnv(e, seasonIndex(e.tick)));
    r.onHover = (p) => setHover(p);
    return () => {
      offFrame();
      offEnv();
      r.dispose();
      renderer.current = null;
    };
  }, [client, renderer]);

  // New world → rebuild terrain.
  useEffect(() => {
    const r = renderer.current;
    if (!r || !sim.world || !sim.config) return;
    r.setWorld(sim.world, sim.config.maxAnimals);
    if (client.lastEnv) r.setEnv(client.lastEnv, seasonIndex(client.lastEnv.tick));
    if (client.lastFrame) r.setFrame(client.lastFrame.data, client.lastFrame.count, client.lastFrame.density, client.lastFrame.densityCols);
  }, [sim.worldVersion, sim.world, sim.config, client, renderer]);

  useEffect(() => { renderer.current?.setOverlay(ui.overlay); }, [ui.overlay, renderer, sim.worldVersion]);
  useEffect(() => { renderer.current?.setHighlightSpecies(ui.highlightSpecies); }, [ui.highlightSpecies, renderer, sim.worldVersion]);
  useEffect(() => { renderer.current?.track(ui.selectedId, ui.follow); }, [ui.selectedId, ui.follow, renderer]);
  useEffect(() => { ui.visible.forEach((v, k) => renderer.current?.setKindVisible(k, v)); }, [ui.visible, renderer, sim.worldVersion]);
  useEffect(() => {
    const r = renderer.current;
    if (r) r.brushRadius = ui.tool.kind === 'none' ? 0 : ui.brush;
  }, [ui.tool, ui.brush, renderer]);

  // Picking: selection, terrain inspection, or applying the active lab tool.
  useEffect(() => {
    const r = renderer.current;
    if (!r) return;
    r.onPick = (p: PickResult) => {
      const u = uiRef.current;
      const t = u.tool;
      if (t.kind !== 'none') {
        if (p.type !== 'cell') return;
        const { x, z } = p;
        const radius = u.brush;
        switch (t.kind) {
          case 'water': client.command({ type: 'water', x, z, radius, amount: t.amount }); break;
          case 'fertilize': client.command({ type: 'fertilize', x, z, radius, amount: t.amount }); break;
          case 'vegetation': client.command({ type: 'vegetation', x, z, radius, density: t.density }); break;
          case 'event': client.command({ type: 'event', event: t.event, intensity: 0.8, duration: t.event === 'wildfire' ? 5 : 30, x, z, radius }); break;
          case 'introduce': client.command({ type: 'introduce', kind: t.organism, count: t.count, x, z, traits: presetTraits(t.organism, t.preset), fromSpeciesId: t.fromSpeciesId }); break;
          case 'cull': client.command({ type: 'cull', x, z, radius }); break;
        }
        toast(`Intervention applied at (${x.toFixed(0)}, ${z.toFixed(0)})`);
        return;
      }
      if (p.type === 'organism') {
        client.select(p.id);
        client.clearCell();
        setUi({ selectedId: p.id, rightTab: 'inspect' });
      } else {
        client.select(null);
        client.inspectCell(p.x, p.z);
        setUi({ selectedId: null, follow: false, rightTab: 'inspect' });
      }
    };
  }, [client, renderer, setUi, toast]);

  const overlay = OVERLAYS.find((o) => o.id === ui.overlay)!;
  const rampStops = RAMPS[ui.overlay];
  return (
    <div className="viewport">
      <div ref={host} className="canvas-host" />
      {glError && <div className="state-card error">WebGL is unavailable: {glError}</div>}
      {!sim.ready && !glError && (
        <div className="state-card" data-testid="loading">
          <div className="spinner" />{sim.status.replaying ? 'Replaying experiment…' : 'Generating world…'}
        </div>
      )}
      {sim.ready && !sim.status.running && !sim.status.replaying && (
        <div className="paused-badge" data-testid="paused-badge">Simulation paused — press Run or Space</div>
      )}
      {ui.tool.kind !== 'none' && (
        <div className="tool-badge">
          Tool active: <b>{ui.tool.kind}</b> · click terrain to apply · radius {ui.brush}
          <button className="btn small" onClick={() => setUi({ tool: { kind: 'none' } })}>Done (Esc)</button>
        </div>
      )}
      <div className="view-controls" data-testid="view-controls">
        <div className="seg">
          {OVERLAYS.map((o) => (
            <button key={o.id} className={`chip ${ui.overlay === o.id ? 'on' : ''}`} onClick={() => setUi({ overlay: o.id })} data-testid={`overlay-${o.id}`}>{o.label}</button>
          ))}
        </div>
        <div className="seg">
          {['Producers', 'Herbivores', 'Predators'].map((l, k) => (
            <button
              key={l}
              className={`chip ${ui.visible[k] ? 'on' : ''}`}
              onClick={() => { const v = [...ui.visible] as [boolean, boolean, boolean]; v[k] = !v[k]; setUi({ visible: v }); }}
              title={`Show/hide ${l.toLowerCase()}`}
            >
              <i className="dot" style={{ background: KIND_COLORS[k] }} />{l}
            </button>
          ))}
        </div>
        {rampStops && (
          <div className="ramp-legend">
            <span>{overlay.legend[0]}</span>
            <div className="ramp" style={{ background: `linear-gradient(90deg, ${rampStops.map(hex).join(',')})` }} />
            <span>{overlay.legend[1]}</span>
          </div>
        )}
        {hover && <div className="hover-coord">x {hover.x.toFixed(1)} · z {hover.z.toFixed(1)}</div>}
      </div>
    </div>
  );
}
