import { Simulation } from '../src/simulation/core/simulation';
import { DEFAULT_CONFIG, ACTION_NAMES } from '../src/simulation/core/types';
const sim = new Simulation({ ...DEFAULT_CONFIG });
sim.run(300);
let traced = 0;
for (let t = 0; t < 300 && traced < 1; t++) {
  sim.step();
  for (const a of sim.organisms) {
    if (a.alive && a.kind === 2 && a.action === 7) {
      const m = sim.byId.get(a.targetId)!;
      console.log('pair', a.id, m.id);
      for (let k = 0; k < 40; k++) {
        const d = Math.hypot(a.x - m.x, a.z - m.z);
        console.log(sim.tick, 'd', d.toFixed(2), 'a', ACTION_NAMES[a.action], a.targetId, a.x.toFixed(2), a.z.toFixed(2), 'spd', a.ph.maxSpeed.toFixed(3), 'm', ACTION_NAMES[m.action], m.targetId, m.x.toFixed(2), m.z.toFixed(2), 'alive', a.alive, m.alive, 'cd', a.cooldown, m.cooldown);
        sim.step();
      }
      traced++;
      break;
    }
  }
}
