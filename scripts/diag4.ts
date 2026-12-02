import { Simulation } from '../src/simulation/core/simulation';
import { DEFAULT_CONFIG } from '../src/simulation/core/types';
import { geneticDistance } from '../src/simulation/evolution/genome';
const sim = new Simulation({ ...DEFAULT_CONFIG });
for (let y = 0; y < 4; y++) {
  const t0 = performance.now();
  sim.run(800);
  const ms = (performance.now() - t0) / 800;
  const lines: string[] = [];
  for (const s of sim.species.extant()) {
    const ds = sim.organisms.filter((o) => o.alive && o.speciesId === s.id).map((o) => geneticDistance(o.genome, s.centroid)).sort((a, b) => a - b);
    if (ds.length < 5) continue;
    lines.push(`${s.kind}:${s.id} n=${ds.length} d50=${ds[ds.length >> 1].toFixed(3)} d95=${ds[Math.floor(ds.length * 0.95)].toFixed(3)} max=${ds[ds.length - 1].toFixed(3)}`);
  }
  const h = sim.history[sim.history.length - 1];
  console.log(`year ${y + 1} ${ms.toFixed(2)}ms/t P=${h.kinds[0].population} H=${h.kinds[1].population} C=${h.kinds[2].population} births C=${sim.counters.totalBirths[2]} div=${h.kinds.map(k=>k.diversity.toFixed(3)).join('/')}\n  ` + lines.join('\n  '));
}
