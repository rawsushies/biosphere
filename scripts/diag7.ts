import { Simulation } from '../src/simulation/core/simulation';
import { DEFAULT_CONFIG, DEATH_CAUSE_NAMES } from '../src/simulation/core/types';
const sim = new Simulation({ ...DEFAULT_CONFIG, seed: process.argv[2] ?? DEFAULT_CONFIG.seed }); if (process.env.NOEVENTS) sim.lab.naturalEvents = 0;
const years = Number(process.argv[3] ?? 5);
const causes = new Array(13).fill(0);
const ok = sim.kill.bind(sim);
sim.kill = (o, c, b) => { if (o.alive && o.kind === 2) causes[c]++; ok(o, c, b); };
for (let q = 0; q < years * 4; q++) {
  causes.fill(0);
  sim.run(200);
  const pr = sim.organisms.filter(o => o.alive && o.kind === 2);
  const E = pr.reduce((s, o) => s + o.energy / o.ph.maxEnergy, 0) / (pr.length || 1);
  console.log(`y${(sim.tick/800).toFixed(2)} C=${pr.length} H=${sim.organisms.filter(o=>o.alive&&o.kind===1).length} E=${E.toFixed(2)} births=${sim.counters.totalBirths[2]} deaths: ${causes.map((v,i)=>v?DEATH_CAUSE_NAMES[i]+':'+v:'').filter(Boolean).join(' ')} events: ${sim.activeEvents.map(e=>e.type).join(',')}`);
  const h = sim.history[sim.history.length-1];
  const f = (k: number) => h.kinds[k].traitMeans.map(v => Number.isFinite(v) ? v.toFixed(2) : '-').join(' ');
  console.log('   H traits', f(1), '\n   C traits', f(2));
}
