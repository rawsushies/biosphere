import { Simulation } from '../src/simulation/core/simulation';
import { DEFAULT_CONFIG } from '../src/simulation/core/types';
import { TICKS_PER_YEAR } from '../src/simulation/core/constants';
const years = Number(process.argv[2] ?? 10);
const seed = process.argv[3] ?? DEFAULT_CONFIG.seed;
const sim = new Simulation({ ...DEFAULT_CONFIG, seed });
if (process.env.NOEVENTS) sim.lab.naturalEvents = 0;
const t0 = performance.now();
for (let y = 0; y < years * 4; y++) {
  const s0 = performance.now();
  sim.run(TICKS_PER_YEAR / 4);
  const ms = (performance.now() - s0) / (TICKS_PER_YEAR / 4);
  const h = sim.history[sim.history.length - 1];
  const sp = h.kinds.map((k) => k.species).join('/');
  const causes = h.deathCauses.map((v, i) => v ? `${i}:${v}` : '').filter(Boolean).join(' ');
  console.log(`y${(sim.tick / TICKS_PER_YEAR).toFixed(2)} P=${h.kinds[0].population} H=${h.kinds[1].population} C=${h.kinds[2].population} sp=${sp} T=${h.meanTemperature.toFixed(1)} M=${h.meanMoisture.toFixed(2)} nut=${h.meanNutrients.toFixed(2)} det=${h.detritus.toFixed(0)} ${ms.toFixed(2)}ms/t | ${causes} | hTraits sz=${h.kinds[1].traitMeans[0]?.toFixed(2)} sp=${h.kinds[1].traitMeans[1]?.toFixed(3)} cTraits sz=${h.kinds[2].traitMeans[0]?.toFixed(2)}`);
}
console.log('total', ((performance.now() - t0) / 1000).toFixed(1), 's', 'log tail:');
for (const l of sim.log.slice(-15)) console.log(l.tick, l.category, l.message);
