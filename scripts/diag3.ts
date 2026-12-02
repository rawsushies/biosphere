import { Simulation } from '../src/simulation/core/simulation';
import { DEFAULT_CONFIG } from '../src/simulation/core/types';
const sim = new Simulation({ ...DEFAULT_CONFIG, initialPredators: 0 });
for (let s = 0; s < 6; s++) {
  sim.run(200);
  const pl = sim.organisms.filter((o) => o.alive && o.kind === 0);
  const es = pl.map((p) => p.energy).sort((a, b) => a - b);
  const frac = pl.map((p) => p.energy / p.ph.maxEnergy).sort((a, b) => a - b);
  const q = (a: number[], f: number) => a[Math.floor(a.length * f)]?.toFixed(2);
  const herb = sim.organisms.filter((o) => o.alive && o.kind === 1);
  let wd = 0; for (const h of herb) wd += sim.env.waterDist[Math.floor(h.z) * 96 + Math.floor(h.x)];
  console.log(`t=${sim.tick} plants=${pl.length} E q10/50/90=${q(es,.1)}/${q(es,.5)}/${q(es,.9)} frac50=${q(frac,.5)} maxE50=${q(pl.map(p=>p.ph.maxEnergy).sort((a,b)=>a-b),.5)} herb=${herb.length} meanWaterDist=${(wd/herb.length).toFixed(1)} landWaterDist=${(()=>{let s=0,n=0;for(let i=0;i<96*96;i++) if(!sim.env.isWater[i]){s+=sim.env.waterDist[i];n++;} return (s/n).toFixed(1)})()}`);
}
