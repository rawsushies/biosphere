import { Simulation } from '../src/simulation/core/simulation';
import { DEFAULT_CONFIG, ACTION_NAMES, DEATH_CAUSE_NAMES } from '../src/simulation/core/types';
const sim = new Simulation({ ...DEFAULT_CONFIG, seed: process.argv[2] ?? DEFAULT_CONFIG.seed });
const causes = new Array(13).fill(0).map(() => [0, 0, 0]);
const origKill = sim.kill.bind(sim);
sim.kill = (o, c, b) => { if (o.alive) causes[c][o.kind]++; origKill(o, c, b); };
for (let s = 0; s < 8; s++) {
  sim.run(100);
  for (const k of [1, 2]) {
    const an = sim.organisms.filter((o) => o.alive && o.kind === k);
    const acts = new Array(10).fill(0); let ef = 0, hy = 0, he = 0, mature = 0, ready = 0;
    for (const a of an) { acts[a.action]++; ef += a.energy / a.ph.maxEnergy; hy += a.hydration; he += a.health; if (a.age >= a.ph.maturityAge) mature++; if (a.cooldown <= 0) ready++; }
    const n = an.length || 1;
    console.log(`t=${sim.tick} k=${k} n=${an.length} E=${(ef / n).toFixed(2)} H2O=${(hy / n).toFixed(2)} hp=${(he / n).toFixed(2)} mature=${mature} cd0=${ready} births=${sim.counters.totalBirths[k]} acts=${acts.map((v, i) => v ? ACTION_NAMES[i] + ':' + v : '').filter(Boolean).join(',')}`);
    if (an[0]) { const p = an[0].ph; console.log('   basal', p.basalCost.toFixed(3), 'maxE', p.maxEnergy.toFixed(1), 'speed', p.maxSpeed.toFixed(3), 'mat', p.maturityAge, 'gest', p.gestation, 'life', p.lifespan, 'Topt', p.thermalOptimum.toFixed(1), 'tol', p.thermalTolerance.toFixed(1)); }
  }
}
console.log(causes.map((c, i) => c.some(Boolean) ? `${DEATH_CAUSE_NAMES[i]}: ${c.join('/')}` : '').filter(Boolean).join('\n'));
