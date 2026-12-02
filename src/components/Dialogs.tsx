import { useEffect, useState } from 'react';
import { useApp, useSim } from './AppContext';
import { DEFAULT_CONFIG, type WorldConfig } from '../simulation/core/types';
import { deleteSlot, listSlots, loadSlot, MAX_SLOTS, saveSlot, type SlotMeta } from '../persistence/db';
import { formatSimTime } from '../shared/time';

function Modal({ title, onClose, children, testId }: { title: string; onClose: () => void; children: React.ReactNode; testId?: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-label={title} data-testid={testId}>
        <div className="modal-head"><h3>{title}</h3><button className="icon-btn" aria-label="Close" onClick={onClose}>✕</button></div>
        {children}
      </div>
    </div>
  );
}

const randomSeed = () => {
  const words = ['amber', 'basalt', 'cedar', 'delta', 'ember', 'fjord', 'grove', 'heath', 'iris', 'juniper', 'kelp', 'lichen', 'moss', 'nimbus', 'onyx', 'pine', 'quartz', 'reed', 'sage', 'tundra'];
  // UI-only randomness: the chosen seed string fully determines the world.
  return `${words[Math.floor(Math.random() * words.length)]}-${Math.floor(Math.random() * 9000 + 1000)}`;
};

export function NewWorldDialog({ onClose }: { onClose: () => void }) {
  const { client, setUi } = useApp();
  const sim = useSim();
  const [cfg, setCfg] = useState<WorldConfig>({ ...DEFAULT_CONFIG, ...(sim.config ?? {}) });
  const num = (k: keyof WorldConfig, label: string, min: number, max: number, step: number, fmt: (v: number) => string = (v) => String(v)) => (
    <label className="slider"><span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={cfg[k] as number} onChange={(e) => setCfg({ ...cfg, [k]: Number(e.target.value) })} />
      <b>{fmt(cfg[k] as number)}</b>
    </label>
  );
  return (
    <Modal title="Create world" onClose={onClose} testId="new-world-dialog">
      <div className="form">
        <label className="field"><span>Name</span><input value={cfg.name} maxLength={60} onChange={(e) => setCfg({ ...cfg, name: e.target.value })} data-testid="world-name" /></label>
        <label className="field"><span>Seed</span>
          <div className="inline"><input value={cfg.seed} maxLength={60} onChange={(e) => setCfg({ ...cfg, seed: e.target.value })} data-testid="world-seed" /><button className="btn small" onClick={() => setCfg({ ...cfg, seed: randomSeed() })}>Randomise</button></div>
        </label>
        <label className="field"><span>World size</span>
          <div className="seg">{[64, 96, 128].map((s) => <button key={s} className={`chip ${cfg.size === s ? 'on' : ''}`} onClick={() => setCfg({ ...cfg, size: s })}>{s}×{s}</button>)}</div>
        </label>
        {num('seaLevel', 'Sea level', 0.15, 0.55, 0.01, (v) => v.toFixed(2))}
        {num('baseTemperature', 'Mean temperature', 0, 32, 0.5, (v) => `${v} °C`)}
        {num('seasonality', 'Seasonal amplitude', 0, 16, 0.5, (v) => `±${v} °C`)}
        {num('rainfall', 'Rainfall', 0.2, 2, 0.05, (v) => `${v.toFixed(2)}×`)}
        {num('initialPlants', 'Initial producers', 200, 6000, 100)}
        {num('initialHerbivores', 'Initial herbivores', 0, 800, 10)}
        {num('initialPredators', 'Initial predators', 0, 150, 2)}
        {num('maxAnimals', 'Animal capacity limit', 500, 5000, 100)}
        <p className="footnote">Identical settings and seed always generate the identical world and, absent interventions, the identical history.</p>
      </div>
      <div className="modal-foot">
        <button className="btn" onClick={() => setCfg({ ...DEFAULT_CONFIG })}>Defaults</button>
        <button className="btn primary" data-testid="create-world" onClick={() => {
          client.create({ ...cfg, name: cfg.name.trim() || 'Untitled world', seed: cfg.seed.trim() || randomSeed() });
          setUi({ selectedId: null, follow: false, highlightSpecies: 0, focusSpecies: null, tool: { kind: 'none' } });
          onClose();
        }}>Generate world</button>
      </div>
    </Modal>
  );
}

export function SavesDialog({ onClose }: { onClose: () => void }) {
  const { client, setUi, toast } = useApp();
  const sim = useSim();
  const [slots, setSlots] = useState<SlotMeta[] | null>(null);
  const [name, setName] = useState(`${sim.config?.name ?? 'World'} — ${formatSimTime(sim.tick)}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => listSlots().then(setSlots).catch((e) => setError(String(e)));
  useEffect(() => { refresh(); }, []);

  const doSave = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const snap = await client.snapshot();
      await saveSlot(id, name, snap);
      await refresh();
      toast(`Saved at ${formatSimTime(snap.tick)}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const doLoad = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const snap = await loadSlot(id);
      client.load(snap);
      setUi({ selectedId: null, follow: false, highlightSpecies: 0, focusSpecies: null });
      toast(`Loaded ${snap.config.name} at ${formatSimTime(snap.tick)}`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="World save slots" onClose={onClose} testId="saves-dialog">
      <div className="form">
        <label className="field"><span>Save name</span><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} data-testid="save-name" /></label>
        <button className="btn primary" disabled={busy} data-testid="save-new" onClick={() => doSave(`slot-${Date.now().toString(36)}`)}>Save current world to new slot</button>
        {error && <div className="notice error">{error}</div>}
      </div>
      <h4>Slots ({slots?.length ?? 0} / {MAX_SLOTS})</h4>
      {slots === null ? <div className="muted">Loading…</div> : slots.length === 0 ? <div className="empty">No saved worlds yet.</div> : (
        <ul className="slot-list" data-testid="slot-list">
          {slots.map((s) => (
            <li key={s.id} data-testid="slot-row">
              <div>
                <b>{s.name}</b>
                <div className="muted">{s.worldName} · seed “{s.seed}” · {formatSimTime(s.tick)} · {s.population[0]}/{s.population[1]}/{s.population[2]} · {s.species} species · ~{(s.bytesEstimate / 1024 / 1024).toFixed(1)} MB</div>
                <div className="muted">saved {new Date(s.savedAt).toLocaleString()}</div>
              </div>
              <button className="btn small primary" disabled={busy} onClick={() => doLoad(s.id)} data-testid="slot-load">Load</button>
              <button className="btn small" disabled={busy} onClick={() => doSave(s.id)}>Overwrite</button>
              <button className="btn small" disabled={busy} onClick={async () => { await deleteSlot(s.id); refresh(); }}>Delete</button>
            </li>
          ))}
        </ul>
      )}
      <p className="footnote">Snapshots store the complete simulation state (organisms, genomes, species, ancestry, soil, climate, events, history and interventions) in this browser’s IndexedDB, validated on save and on load.</p>
    </Modal>
  );
}
