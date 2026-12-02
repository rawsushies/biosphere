import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SimClient } from './workers/client';
import { Ctx, type UiState, useApp, useSim } from './components/AppContext';
import { TopBar } from './components/TopBar';
import { Viewport } from './components/Viewport';
import { NewWorldDialog, SavesDialog } from './components/Dialogs';
import { OverviewPanel } from './panels/OverviewPanel';
import { SpeciesPanel } from './panels/SpeciesPanel';
import { LineagePanel } from './panels/LineagePanel';
import { GeneticsPanel } from './panels/GeneticsPanel';
import { EventsPanel } from './panels/EventsPanel';
import { InspectorPanel } from './panels/InspectorPanel';
import { LabPanel } from './panels/LabPanel';
import type { SceneRenderer } from './renderer/SceneRenderer';
import { DEFAULT_CONFIG } from './simulation/core/types';

const LEFT_TABS = [
  { id: 'overview', label: 'Observatory', el: <OverviewPanel /> },
  { id: 'species', label: 'Species', el: <SpeciesPanel /> },
  { id: 'lineage', label: 'Lineage', el: <LineagePanel /> },
  { id: 'genetics', label: 'Genetics', el: <GeneticsPanel /> },
  { id: 'events', label: 'Events', el: <EventsPanel /> },
];
const RIGHT_TABS = [
  { id: 'inspect', label: 'Inspector', el: <InspectorPanel /> },
  { id: 'lab', label: 'Laboratory', el: <LabPanel /> },
];

function Shell({ onNewWorld, onSaves }: { onNewWorld: () => void; onSaves: () => void }) {
  return (
    <>
      <TopBar onNewWorld={onNewWorld} onSaves={onSaves} />
      <Viewport />
    </>
  );
}

function ErrorBanner() {
  const { client } = useApp();
  const { error } = useSim();
  if (!error) return null;
  return <div className="error-banner" role="alert">Simulation error: {error} <button className="btn small" onClick={() => client.dismissError()}>Dismiss</button></div>;
}

export default function App() {
  const client = useMemo(() => new SimClient(), []);
  const renderer = useRef<SceneRenderer | null>(null);
  const [ui, setUiState] = useState<UiState>({
    selectedId: null, follow: false, overlay: 'natural', highlightSpecies: 0, focusSpecies: null,
    tool: { kind: 'none' }, brush: 8, leftTab: 'overview', rightTab: 'inspect', visible: [true, true, true],
  });
  const setUi = useCallback((patch: Partial<UiState>) => setUiState((u) => ({ ...u, ...patch })), []);
  const [dialog, setDialog] = useState<'new' | 'saves' | null>(null);
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: string }[]>([]);
  const toast = useCallback((msg: string, kind: 'info' | 'error' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);

  useEffect(() => {
    client.create(DEFAULT_CONFIG);
    return () => client.dispose();
  }, [client]);

  // Keyboard: Space toggles run, Esc cancels tools/selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (client.state.status.running) client.pause(); else client.play();
      } else if (e.key === 'Escape') {
        setUi({ tool: { kind: 'none' } });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [client, setUi]);

  const ctx = useMemo(() => ({ client, ui, setUi, renderer, toast }), [client, ui, setUi, toast]);
  return (
    <Ctx.Provider value={ctx}>
      <div className="app">
        <Shell onNewWorld={() => setDialog('new')} onSaves={() => setDialog('saves')} />
        <aside className="side left" data-testid="left-panel">
          <nav className="tabs">
            {LEFT_TABS.map((t) => <button key={t.id} className={ui.leftTab === t.id ? 'on' : ''} onClick={() => setUi({ leftTab: t.id })} data-testid={`tab-${t.id}`}>{t.label}</button>)}
          </nav>
          {LEFT_TABS.find((t) => t.id === ui.leftTab)?.el}
        </aside>
        <aside className="side right" data-testid="right-panel">
          <nav className="tabs">
            {RIGHT_TABS.map((t) => <button key={t.id} className={ui.rightTab === t.id ? 'on' : ''} onClick={() => setUi({ rightTab: t.id })} data-testid={`tab-${t.id}`}>{t.label}</button>)}
          </nav>
          {RIGHT_TABS.find((t) => t.id === ui.rightTab)?.el}
        </aside>
        <ErrorBanner />
        <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}</div>
        {dialog === 'new' && <NewWorldDialog onClose={() => setDialog(null)} />}
        {dialog === 'saves' && <SavesDialog onClose={() => setDialog(null)} />}
      </div>
    </Ctx.Provider>
  );
}
