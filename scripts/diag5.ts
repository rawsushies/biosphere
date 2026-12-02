import { Simulation } from '../src/simulation/core/simulation';
import { DEFAULT_CONFIG, DEATH_CAUSE_NAMES, ACTION_NAMES } from '../src/simulation/core/types';
const sim = new Simulation({ ...DEFAULT_CONFIG }); sim.lab.naturalEvents = 0;
const causes = new Array(13).fill(0).map(() => [0, 0, 0]);
const ok = sim.kill.bind(sim);
sim.kill = (o, c, b) => { if (o.alive) causes[c][o.kind]++; ok(o, c, b); };
for (let s = 0; s < 8; s++) {
  sim.run(200);
  const an = sim.organisms.filter((o) => o.alive && o.kind === 2);
  const acts = new Array(10).fill(0); let ef = 0, hy = 0, mat=0, cd=0, ready=0, kills=0;
  for (const a of an) { acts[a.action]++; ef += a.energy / a.ph.maxEnergy; hy += a.hydration; if (a.age>=a.ph.maturityAge) mat++; if (a.cooldown<=0) cd++; if (a.energy > a.ph.maxEnergy*(0.5-0.2*a.ph.reproductionDrive)) ready++; kills+=a.kills; }
  const n = an.length||1;
  console.log(`t=${sim.tick} C=${an.length} H=${sim.organisms.filter(o=>o.alive&&o.kind===1).length} E=${(ef/n).toFixed(2)} hyd=${(hy/n).toFixed(2)} mature=${mat} cd0=${cd} enoughE=${ready} kills=${kills} births=${sim.counters.totalBirths[2]} ${acts.map((v,i)=>v?ACTION_NAMES[i]+':'+v:'').filter(Boolean).join(',')}`);
}
console.log(causes.map((c, i) => c[1]||c[2] ? `${DEATH_CAUSE_NAMES[i]}: H${c[1]} C${c[2]}` : '').filter(Boolean).join(' | '));
console.log('species', [...sim.species.records.values()].map(s=>`${s.kind}:${s.id}:${s.population}`).join(' '));
import { DBG } from '../src/simulation/behavior/animals';
console.log(DBG);
