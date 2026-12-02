import { Simulation } from '../src/simulation/core/simulation';
import { DEFAULT_CONFIG, DEATH_CAUSE_NAMES, ACTION_NAMES } from '../src/simulation/core/types';
const preds = Number(process.argv[2] ?? 0);
const sim = new Simulation({ ...DEFAULT_CONFIG, initialPredators: preds });
const causes = new Array(13).fill(0).map(() => [0, 0, 0]);
const ok = sim.kill.bind(sim);
sim.kill = (o, c, b) => { if (o.alive) causes[c][o.kind]++; ok(o, c, b); };
const ageAtDeath: number[] = [];
for (let s = 0; s < 12; s++) {
  sim.run(200);
  const an = sim.organisms.filter((o) => o.alive && o.kind === 1);
  const acts = new Array(10).fill(0); let ef = 0, hy = 0, cdz=0, rdy=0;
  for (const a of an) { acts[a.action]++; ef += a.energy / a.ph.maxEnergy; hy += a.hydration; if (a.cooldown<=0 && a.age>=a.ph.maturityAge) cdz++; if (a.energy > a.ph.maxEnergy*(0.5-0.2*a.ph.reproductionDrive)) rdy++; }
  console.log(`t=${sim.tick} H=${an.length} C=${sim.organisms.filter(o=>o.alive&&o.kind===2).length} E=${(ef/an.length).toFixed(2)} hyd=${(hy/an.length).toFixed(2)} canMate(cd)=${cdz} enoughE=${rdy} births=${sim.counters.totalBirths[1]}/${sim.counters.totalBirths[2]} ${acts.map((v,i)=>v?ACTION_NAMES[i]+':'+v:'').filter(Boolean).join(',')}`);
}
console.log(causes.map((c, i) => c[1]||c[2] ? `${DEATH_CAUSE_NAMES[i]}: H${c[1]} C${c[2]}` : '').filter(Boolean).join(' | '));
