import type { Intervention, InterventionRecord, SimSnapshot, StatsSample, WorldConfig } from '../simulation/core/types';
import type { CellInfo, EnvFrame, FromWorker, OrganismDetail, StaticWorld, StatsPayload, ToWorker } from './protocol';

export interface StatusInfo {
  running: boolean;
  speed: number;
  actualTps: number;
  msPerTick: number;
  replaying: boolean;
  replayTarget: number;
}

export interface FrameInfo {
  tick: number;
  count: number;
  data: Float32Array;
  density: Uint16Array;
  densityCols: number;
}

export interface ClientState {
  ready: boolean;
  world: StaticWorld | null;
  config: WorldConfig | null;
  tick: number;
  stats: StatsPayload | null;
  history: StatsSample[];
  status: StatusInfo;
  detail: OrganismDetail | null;
  cell: CellInfo | null;
  error: string | null;
  worldVersion: number;
}

type Listener = () => void;

/**
 * Main-thread facade for the simulation worker. Exposes an immutable state
 * snapshot for React (useSyncExternalStore) and raw high-frequency frame
 * callbacks for the renderer (which bypass React entirely).
 */
export class SimClient {
  private worker: Worker;
  private listeners = new Set<Listener>();
  private frameListeners = new Set<(f: FrameInfo) => void>();
  private envListeners = new Set<(e: EnvFrame) => void>();
  private pending = new Map<number, (v: unknown) => void>();
  private reqId = 1;
  state: ClientState = {
    ready: false,
    world: null,
    config: null,
    tick: 0,
    stats: null,
    history: [],
    status: { running: false, speed: 1, actualTps: 0, msPerTick: 0, replaying: false, replayTarget: -1 },
    detail: null,
    cell: null,
    error: null,
    worldVersion: 0,
  };
  lastEnv: EnvFrame | null = null;
  lastFrame: FrameInfo | null = null;

  constructor() {
    this.worker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => this.handle(ev.data);
    this.worker.onerror = (ev) => this.set({ error: ev.message || 'Simulation worker crashed' });
  }

  private set(patch: Partial<ClientState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  subscribe = (l: Listener): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getState = (): ClientState => this.state;

  onFrame(fn: (f: FrameInfo) => void): () => void {
    this.frameListeners.add(fn);
    if (this.lastFrame) fn(this.lastFrame);
    return () => this.frameListeners.delete(fn);
  }

  onEnv(fn: (e: EnvFrame) => void): () => void {
    this.envListeners.add(fn);
    if (this.lastEnv) fn(this.lastEnv);
    return () => this.envListeners.delete(fn);
  }

  private handle(msg: FromWorker): void {
    switch (msg.type) {
      case 'ready':
        this.lastEnv = null;
        this.set({ ready: true, world: msg.world, config: msg.config, tick: msg.tick, history: [], stats: null, detail: null, cell: null, error: null, worldVersion: this.state.worldVersion + 1 });
        break;
      case 'frame': {
        const f: FrameInfo = { tick: msg.tick, count: msg.count, data: msg.data, density: msg.density, densityCols: msg.densityCols };
        this.lastFrame = f;
        if (msg.env) {
          this.lastEnv = msg.env;
          for (const l of this.envListeners) l(msg.env);
        }
        for (const l of this.frameListeners) l(f);
        if (msg.tick !== this.state.tick) this.set({ tick: msg.tick });
        break;
      }
      case 'stats': {
        const p = msg.payload;
        const history = p.fullHistory ? p.history : this.state.history.concat(p.history);
        this.set({ stats: p, history, tick: Math.max(this.state.tick, p.tick), config: p.config });
        break;
      }
      case 'status':
        this.set({ status: { running: msg.running, speed: msg.speed, actualTps: msg.actualTps, msPerTick: msg.msPerTick, replaying: msg.replaying, replayTarget: msg.replayTarget } });
        break;
      case 'detail':
        this.set({ detail: msg.detail });
        break;
      case 'cell':
        this.set({ cell: msg.info });
        break;
      case 'snapshot':
      case 'hash': {
        const r = this.pending.get(msg.requestId);
        if (r) {
          this.pending.delete(msg.requestId);
          r(msg.type === 'snapshot' ? msg.snapshot : { hash: msg.hash, tick: msg.tick });
        }
        break;
      }
      case 'error':
        this.set({ error: msg.message });
        break;
    }
  }

  private post(msg: ToWorker, transfer: Transferable[] = []): void {
    this.worker.postMessage(msg, transfer);
  }

  create(config: WorldConfig): void { this.set({ ready: false }); this.post({ type: 'create', config }); }
  load(snapshot: SimSnapshot): void { this.set({ ready: false }); this.post({ type: 'load', snapshot }); }
  replay(config: WorldConfig, interventions: InterventionRecord[], untilTick: number): void {
    this.set({ ready: false });
    this.post({ type: 'replay', config, interventions, untilTick });
  }
  play(): void { this.post({ type: 'play' }); }
  pause(): void { this.post({ type: 'pause' }); }
  step(ticks: number): void { this.post({ type: 'step', ticks }); }
  setSpeed(multiplier: number): void { this.post({ type: 'speed', multiplier }); }
  command(command: Intervention): void { this.post({ type: 'command', command }); }
  select(id: number | null): void { this.post({ type: 'select', id }); if (id === null) this.set({ detail: null }); }
  inspectCell(x: number, z: number): void { this.post({ type: 'cell', x, z }); }
  clearCell(): void { this.set({ cell: null }); }
  dismissError(): void { this.set({ error: null }); }

  snapshot(): Promise<SimSnapshot> {
    const requestId = this.reqId++;
    return new Promise((resolve) => {
      this.pending.set(requestId, resolve as (v: unknown) => void);
      this.post({ type: 'snapshot', requestId });
    });
  }

  hash(): Promise<{ hash: string; tick: number }> {
    const requestId = this.reqId++;
    return new Promise((resolve) => {
      this.pending.set(requestId, resolve as (v: unknown) => void);
      this.post({ type: 'hash', requestId });
    });
  }

  dispose(): void {
    this.worker.terminate();
  }
}
