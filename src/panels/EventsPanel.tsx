import { useState } from 'react';
import { useApp, useSim } from '../components/AppContext';
import { formatSimTime, formatDuration } from '../shared/time';
import { EVENT_SPECS } from '../simulation/events/events';
import type { LogCategory } from '../simulation/core/types';

const CATS: (LogCategory | 'all')[] = ['all', 'speciation', 'extinction', 'event', 'intervention', 'bottleneck', 'radiation', 'system'];

export function EventsPanel() {
  const sim = useSim();
  const { setUi } = useApp();
  const [cat, setCat] = useState<LogCategory | 'all'>('all');
  const stats = sim.stats;
  if (!stats) return <div className="empty">No history yet.</div>;
  const log = stats.log.filter((l) => cat === 'all' || l.category === cat).slice().reverse();
  return (
    <div className="panel-scroll" data-testid="events-panel">
      <section className="card">
        <h4>Active environmental events</h4>
        {stats.activeEvents.length === 0 ? <div className="muted">None — conditions follow the seasonal baseline.</div> : (
          <ul className="event-list">
            {stats.activeEvents.map((e) => (
              <li key={e.id}><b>{EVENT_SPECS[e.type].label}</b> · {(e.intensity * 100).toFixed(0)}% · {e.source} · ends {formatSimTime(e.endTick)} ({formatDuration(e.endTick - sim.tick)} left)</li>
            ))}
          </ul>
        )}
      </section>
      <div className="filters">
        <div className="seg wrap">
          {CATS.map((c) => <button key={c} className={`chip ${cat === c ? 'on' : ''}`} onClick={() => setCat(c)}>{c}</button>)}
        </div>
      </div>
      {log.length === 0 && <div className="empty">No entries in this category.</div>}
      <ol className="log">
        {log.map((l, i) => (
          <li key={`${l.tick}-${i}`} className={`log-${l.category}`} onClick={() => l.speciesId && setUi({ focusSpecies: l.speciesId, leftTab: 'species' })}>
            <span className="log-time">{formatSimTime(l.tick)}</span>
            <span className="log-cat">{l.category}</span>
            <span className="log-msg">{l.message}</span>
          </li>
        ))}
      </ol>
      <p className="footnote">The log keeps the most recent 500 entries (bounded memory). Interventions are also stored in full in the experiment record.</p>
    </div>
  );
}
