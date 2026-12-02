import { useApp, useSim } from './AppContext';
import { SPEED_STEPS } from '../workers/protocol';
import { formatSimTime, seasonName } from '../shared/time';
import { KIND_COLORS } from '../shared/colors';

interface Props {
  onNewWorld: () => void;
  onSaves: () => void;
}

export function TopBar({ onNewWorld, onSaves }: Props) {
  const { client } = useApp();
  const sim = useSim();
  const { status } = sim;
  const last = sim.history[sim.history.length - 1];
  const pops = last ? last.kinds.map((k) => k.population) : [0, 0, 0];
  const target = 20 * status.speed;
  const degraded = status.running && status.actualTps > 0 && status.actualTps < target * 0.8;
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden>◎</span>
        <div>
          <div className="brand-name">BIOSPHERE ZERO</div>
          <div className="brand-sub">{sim.config?.name ?? 'No world'} · seed “{sim.config?.seed ?? '—'}”</div>
        </div>
      </div>

      <div className="clock" data-testid="sim-clock">
        <div className="clock-time">{formatSimTime(sim.tick)}</div>
        <div className="clock-sub">{seasonName(sim.tick)} · tick {sim.tick.toLocaleString()}</div>
      </div>

      <div className="transport">
        <button
          className="btn primary"
          data-testid="play-toggle"
          disabled={!sim.ready || status.replaying}
          onClick={() => (status.running ? client.pause() : client.play())}
          title="Play / pause (Space)"
        >
          {status.running ? '❚❚ Pause' : '▶ Run'}
        </button>
        <button className="btn" data-testid="step-day" disabled={!sim.ready || status.running} onClick={() => client.step(10)} title="Advance one simulated day">+1 day</button>
        <div className="speed" role="group" aria-label="Simulation speed">
          {SPEED_STEPS.map((s) => (
            <button key={s} className={`chip ${status.speed === s ? 'on' : ''}`} onClick={() => client.setSpeed(s)} data-testid={`speed-${s}`}>
              {s < 1 ? `${s}×` : `${s}×`}
            </button>
          ))}
        </div>
        <div className={`perf ${degraded ? 'warn' : ''}`} title="Measured simulation rate (ticks per real second) and engine cost per tick">
          {status.replaying ? `Replaying → ${status.replayTarget}` : status.running ? `${status.actualTps.toFixed(0)} t/s · ${status.msPerTick.toFixed(2)} ms/t${degraded ? ' · capped' : ''}` : 'Paused'}
        </div>
      </div>

      <div className="pop-strip" data-testid="pop-strip">
        {['Producers', 'Herbivores', 'Predators'].map((l, k) => (
          <div key={l} className="pop" title={l}><i style={{ background: KIND_COLORS[k] }} /><span>{l}</span><b>{pops[k].toLocaleString()}</b></div>
        ))}
      </div>

      <div className="actions">
        <button className="btn" onClick={onSaves} data-testid="open-saves" disabled={!sim.ready}>Save / Load</button>
        <button className="btn" onClick={onNewWorld} data-testid="open-new-world">New world</button>
      </div>
    </header>
  );
}
