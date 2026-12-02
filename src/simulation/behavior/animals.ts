import { Kind, P } from '../core/constants';
import { clamp01 } from '../core/math';
import { Action, DeathCause, type Organism } from '../core/types';
import { crossover, geneticDistance, mutate } from '../evolution/genome';
import { createOrganism } from '../organisms/factory';
import { thermalFit } from '../ecology/producers';
import { Biome } from '../environment/world';
import type { Simulation } from '../core/simulation';

/**
 * Animal behaviour: deterministic utility scoring.
 *
 * Every `P.decisionInterval` ticks (staggered by id) each animal senses its
 * surroundings within its vision range and scores candidate actions. The
 * highest-utility action is pursued until the next decision, unless a
 * target disappears. Utilities depend on the individual's state (energy,
 * hydration, health) and genome (aggression, reproduction drive, vision,
 * camouflage), so individuals in the same situation choose differently.
 */

interface Perception {
  threatId: number;
  threatDist: number;
  threatX: number;
  threatZ: number;
  foodId: number; // plant or prey id
  foodX: number;
  foodZ: number;
  foodScore: number;
  mateId: number;
  mateX: number;
  mateZ: number;
  waterX: number;
  waterZ: number;
  waterDist: number;
  thermalStress: number;
  kinX: number; // centroid of visible conspecifics
  kinZ: number;
  kinCount: number;
  preyCount: number; // predators: visible herbivores
  rivalCount: number; // predators: visible other predators
}

/** (dx, dz, distance) triples sorted by distance, radius ≤ 18 cells. */
const RING_OFFSETS: Float32Array = (() => {
  const R = 18;
  const pts: [number, number, number][] = [];
  for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d <= R) pts.push([dx, dz, d]);
  }
  pts.sort((p, q) => p[2] - q[2] || p[1] - q[1] || p[0] - q[0]);
  return Float32Array.from(pts.flat());
})();

const perception: Perception = {
  threatId: -1, threatDist: Infinity, threatX: 0, threatZ: 0,
  foodId: -1, foodX: 0, foodZ: 0, foodScore: 0,
  mateId: -1, mateX: 0, mateZ: 0,
  waterX: 0, waterZ: 0, waterDist: Infinity,
  thermalStress: 0,
  kinX: 0, kinZ: 0, kinCount: 0, preyCount: 0, rivalCount: 0,
};

/** Energy cost of one offspring (starting energy + body), before lab multiplier. */
export const DBG = { attack: 0, hit: 0, huntTicks: 0, huntGiveUp: 0, pSum: 0, decideMate: 0, actMate: 0, mateAbort: 0, reproCall: 0, reproOk: 0, reproFailEarly: 0, reproNoAfford: 0, readyNoMate: 0 };

export function offspringCost(o: Organism): number {
  return o.ph.offspringEnergy + o.ph.structure;
}

/** Can `o` pay `share` of one child's cost and keep its reserve? */
function canAfford(o: Organism, share: number, costMult: number): boolean {
  return o.energy - offspringCost(o) * share * costMult >= o.ph.maxEnergy * P.reproductionReserve;
}

/** Initiator readiness: mature, recovered, healthy, and able to pay its share. */
export function isReadyToMate(o: Organism, costMult = 1): boolean {
  return (
    o.alive &&
    o.cooldown <= 0 &&
    o.age >= o.ph.maturityAge &&
    o.energy > o.ph.maxEnergy * (0.5 - 0.2 * o.ph.reproductionDrive) &&
    canAfford(o, 0.55, costMult) &&
    o.hydration > 0.3 &&
    o.health > 0.5
  );
}

/** A partner accepts courtship if mature, recovered and able to pay its share. */
export function isReceptive(o: Organism, costMult = 1): boolean {
  return o.alive && o.cooldown <= 0 && o.age >= o.ph.maturityAge && canAfford(o, 0.45, costMult) && o.health > 0.4;
}

/** Effective detection range of a predator for a given prey. */
export function detectionRange(predator: Organism, prey: Organism, vegCover: number): number {
  const conceal = prey.ph.camouflage * (0.35 + 0.65 * vegCover);
  // Dense vegetation is a refuge in itself; camouflage compounds it.
  return predator.ph.vision * (1 - 0.6 * conceal) * (1 - 0.35 * vegCover);
}

export function updateAnimals(sim: Simulation): void {
  const list = sim.organisms;
  const len = list.length;
  for (let idx = 0; idx < len; idx++) {
    const a = list[idx];
    if (!a.alive || a.kind === Kind.Plant) continue;
    if (a.busy > 0) {
      a.busy--;
      a.action = Action.Rest;
    } else if (((sim.tick + a.id) % P.decisionInterval === 0 && !matingCommitted(sim, a)) || !targetValid(sim, a)) decide(sim, a);
    act(sim, a);
    if (a.alive) physiology(sim, a);
  }
}

/** Courting pairs stay committed while both remain able to breed. */
function matingCommitted(sim: Simulation, a: Organism): boolean {
  if (a.action !== Action.Mate) return false;
  const m = sim.byId.get(a.targetId);
  return !!m && m.alive && a.health > 0.5 && isReceptive(a, sim.lab.reproductionCost) && isReceptive(m, sim.lab.reproductionCost);
}

function targetValid(sim: Simulation, a: Organism): boolean {
  if (a.action === Action.Forage || a.action === Action.Hunt || a.action === Action.Mate || a.action === Action.Flee) {
    const t = sim.byId.get(a.targetId);
    return !!t && t.alive;
  }
  return true;
}

function vegetationCover(sim: Simulation, x: number, z: number): number {
  const i = Math.floor(z) * sim.env.size + Math.floor(x);
  const pid = sim.plantAt[i];
  if (!pid) return 0;
  const p = sim.byId.get(pid);
  return p ? clamp01(p.energy / 30) : 0;
}

function sense(sim: Simulation, a: Organism): Perception {
  const pc = perception;
  pc.threatId = -1; pc.threatDist = Infinity;
  pc.foodId = -1; pc.foodScore = 0;
  pc.mateId = -1;
  pc.waterDist = Infinity;
  pc.kinX = 0; pc.kinZ = 0; pc.kinCount = 0; pc.preyCount = 0; pc.rivalCount = 0;
  const env = sim.env;
  const n = env.size;
  const vision = a.ph.vision;
  const ready = isReadyToMate(a, sim.lab.reproductionCost);
  let bestMateD2 = Infinity;

  // Animals in range: threats (herbivores), prey (predators), mates.
  sim.forEachAnimalNear(a.x, a.z, vision, (b, d2) => {
    if (b === a) return;
    if (a.kind === Kind.Predator && b.kind === Kind.Predator) pc.rivalCount++;
    if (b.speciesId === a.speciesId) {
      pc.kinX += b.x; pc.kinZ += b.z; pc.kinCount++;
      // Alarm signal: a fleeing herd-mate reveals its pursuer.
      if (a.kind === Kind.Herbivore && b.action === Action.Flee && b.targetId > 0 && pc.threatId < 0) {
        const t = sim.byId.get(b.targetId);
        if (t && t.alive && t.kind === Kind.Predator) {
          pc.threatId = t.id; pc.threatX = t.x; pc.threatZ = t.z;
          pc.threatDist = Math.min(vision * 0.9, Math.hypot(t.x - a.x, t.z - a.z));
        }
      }
    }
    if (a.kind === Kind.Herbivore && b.kind === Kind.Predator) {
      // Stalking: a camouflaged predator is noticed later, especially in cover.
      const notice = vision * (1 - 0.55 * b.ph.camouflage * (0.4 + 0.6 * vegetationCover(sim, b.x, b.z)));
      if (d2 > notice * notice) return;
      const d = Math.sqrt(d2);
      // Larger predators are more threatening; prey detect predators at full vision.
      if (d < pc.threatDist) {
        pc.threatDist = d; pc.threatId = b.id; pc.threatX = b.x; pc.threatZ = b.z;
      }
    } else if (a.kind === Kind.Predator && b.kind === Kind.Herbivore) {
      pc.preyCount++;
      const maxPrey = a.ph.size * (0.85 + 0.6 * a.ph.aggression);
      if (b.ph.size > maxPrey) return;
      const range = detectionRange(a, b, vegetationCover(sim, b.x, b.z));
      if (d2 > range * range) return;
      const d = Math.sqrt(d2);
      // Predators favour vulnerable prey: smaller, slower, weaker and less aggressive
      // individuals are safer to attack, even if they yield less energy.
      const vulnerability = Math.min(2, a.ph.size / b.ph.size) ** 2 * (1.5 - b.health * 0.5);
      const value = Math.sqrt(b.energy + b.ph.structure) * vulnerability / (1 + d) * (1.2 - 0.4 * b.ph.aggression) / (0.6 + b.ph.maxSpeed * 3);
      if (value > pc.foodScore) {
        pc.foodScore = value; pc.foodId = b.id; pc.foodX = b.x; pc.foodZ = b.z;
      }
    } else if (ready && b.kind === a.kind && d2 < bestMateD2 && isReceptive(b, sim.lab.reproductionCost)) {
      // Assortative preference: genetically similar partners appear "closer".
      const gd = geneticDistance(a.genome, b.genome);
      const score = d2 * (1 + 12 * gd);
      if (gd <= P.mateCompatibility && score < bestMateD2) {
        bestMateD2 = score; pc.mateId = b.id; pc.mateX = b.x; pc.mateZ = b.z;
      }
    }
  });

  // Mating calls: ready individuals hear receptive conspecifics at 2× vision
  // (4× for wide-ranging predators).
  if (ready && pc.mateId < 0) {
    const callRange = vision * (a.kind === Kind.Predator ? 4 : 2);
    let bd = Infinity;
    sim.forEachAnimalNear(a.x, a.z, callRange, (b, d2) => {
      if (b === a || b.kind !== a.kind || d2 >= bd || !isReceptive(b, sim.lab.reproductionCost)) return;
      if (geneticDistance(a.genome, b.genome) > P.mateCompatibility) return;
      bd = d2; pc.mateId = b.id; pc.mateX = b.x; pc.mateZ = b.z;
    });
  }

  // Plants (herbivores): nearest-first ring search over precomputed offsets;
  // stops two cells beyond the first acceptable plant.
  const cx = Math.floor(a.x), cz = Math.floor(a.z);
  if (a.kind === Kind.Herbivore) {
    let stopAt = vision;
    for (let k = 0; k < RING_OFFSETS.length; k += 3) {
      const d = RING_OFFSETS[k + 2];
      if (d > stopAt) break;
      const x = cx + RING_OFFSETS[k], z = cz + RING_OFFSETS[k + 1];
      if (x < 0 || z < 0 || x >= n || z >= n) continue;
      const pid = sim.plantAt[z * n + x];
      if (!pid) continue;
      const p = sim.byId.get(pid);
      if (!p || !p.alive || p.energy < 2.5) continue;
      const value = (p.energy - 1) * (1 - 0.6 * p.ph.defense) / (1 + d * 0.6);
      if (value > pc.foodScore) {
        pc.foodScore = value; pc.foodId = p.id; pc.foodX = p.x; pc.foodZ = p.z;
        if (stopAt === vision) stopAt = Math.min(vision, d + 2);
      }
    }
  }

  // Water: nearest water cell via distance field gradient (cheap local search).
  const wd = env.waterDist[cz * n + cx];
  if (wd <= vision * 2.5) { // remembered water sources beyond sight
    pc.waterDist = wd;
    // Walk the distance field downhill to find the shore point.
    let bx = cx, bz = cz;
    for (let s = 0; s < 60; s++) {
      let best = env.waterDist[bz * n + bx], nx = bx, nz = bz;
      for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
        const x = bx + ox, z = bz + oz;
        if (x < 0 || z < 0 || x >= n || z >= n) continue;
        const v = env.waterDist[z * n + x];
        if (v < best) { best = v; nx = x; nz = z; }
      }
      if (nx === bx && nz === bz) break;
      bx = nx; bz = nz;
      if (best <= 1) break;
    }
    pc.waterX = bx + 0.5; pc.waterZ = bz + 0.5;
  }

  const t = env.temperature[cz * n + cx];
  pc.thermalStress = 1 - thermalFit(t, a.ph.thermalOptimum, a.ph.thermalTolerance * 1.4);
  return pc;
}

function decide(sim: Simulation, a: Organism): void {
  const pc = sense(sim, a);
  const ph = a.ph;
  if (a.kind === Kind.Predator && pc.rivalCount > 0) {
    // Territorial contests: displays and skirmishes with visible rivals cost energy.
    const contest = Math.min(a.energy, ph.basalCost * P.decisionInterval * 0.15 * Math.min(5, pc.rivalCount) * (0.5 + ph.aggression));
    a.energy -= contest;
    sim.ledger.respiration += contest;
  }
  const energyFrac = a.energy / ph.maxEnergy;
  const hunger = 1 - energyFrac;
  const thirst = 1 - a.hydration;

  let best: Action = Action.Search as Action;
  let bestU = 0.12 + 0.05 * (1 - ph.metabolicEfficiency);
  const consider = (act: Action, u: number) => {
    if (u > bestU) { bestU = u; best = act; }
  };

  // Escape: closer predators → higher utility; aggressive individuals hold ground longer.
  if (pc.threatId >= 0) {
    const proximity = 1 - pc.threatDist / ph.vision;
    consider(Action.Flee, 0.2 + 1.2 * proximity * (1 - 0.55 * ph.aggression));
  }
  if (pc.foodId >= 0) {
    const act = a.kind === Kind.Predator ? Action.Hunt : Action.Forage;
    if (a.kind === Kind.Predator) {
      // Type-III functional response: sparse prey attract little effort (search
      // image), and visible rivals reduce willingness to hunt (territoriality).
      const searchImage = (pc.preyCount * pc.preyCount) / (pc.preyCount * pc.preyCount + 16);
      const territory = 1 / (1 + 0.6 * pc.rivalCount);
      consider(act, Math.pow(hunger, 1.4) * 1.9 * (0.6 + 0.5 * ph.aggression) * searchImage * territory + 0.03);
    }
    else consider(act, Math.pow(hunger, 0.8) * 1.15 + 0.05);
  }
  if (pc.waterDist < Infinity) consider(Action.Drink, Math.pow(thirst, 1.3) * 1.5 * (1 - 0.3 * pc.waterDist / (ph.vision * 2.5)));
  else if (thirst > 0.45) consider(Action.Migrate, thirst * 0.9);
  // Breeding decisions track perceived resources: predators breed only where
  // prey is plentiful relative to rivals; herbivores need visible forage.
  const resourcesOk = a.kind === Kind.Predator ? pc.preyCount >= pc.rivalCount : pc.foodId >= 0;
  if (a.kind === Kind.Predator && isReadyToMate(a, sim.lab.reproductionCost)) { if (pc.mateId < 0) DBG.readyNoMate++; else if (!resourcesOk) DBG.reproFailEarly++; else DBG.decideMate += 0; }
  if (pc.mateId >= 0 && resourcesOk) consider(Action.Mate, 0.55 + 0.6 * ph.reproductionDrive * energyFrac);
  if (pc.thermalStress > 0.35) consider(Action.Migrate, pc.thermalStress * 0.85);
  // Rest when sated and safe; efficient metabolisms rest more readily.
  consider(Action.Rest, energyFrac > 0.55 && thirst < 0.5 ? 0.18 + 0.35 * energyFrac * (1 - 0.5 * ph.aggression) + 0.1 * ph.metabolicEfficiency : 0);
  let scentTarget = false;
  if (pc.foodId < 0 && a.kind === Kind.Predator && hunger > 0.2) {
    // Prey scent: follow the direction with the most herbivores within 2.5× vision.
    if (followScent(sim, a)) { consider(Action.Migrate, 0.3 + hunger * 0.5); scentTarget = best === Action.Migrate; }
  }
  if (pc.foodId < 0 && hunger > 0.5) consider(Action.Migrate, 0.2 + hunger * 0.35);

  a.action = best;
  if (a.kind === Kind.Predator) { if (best === Action.Mate) DBG.decideMate++; if (isReadyToMate(a, sim.lab.reproductionCost) && pc.mateId < 0) DBG.readyNoMate++; }
  switch (best) {
    case Action.Flee: {
      a.targetId = pc.threatId;
      const dx = a.x - pc.threatX, dz = a.z - pc.threatZ;
      const d = Math.hypot(dx, dz) || 1;
      a.targetX = a.x + (dx / d) * 6;
      a.targetZ = a.z + (dz / d) * 6;
      break;
    }
    case Action.Forage:
    case Action.Hunt:
      a.targetId = pc.foodId; a.targetX = pc.foodX; a.targetZ = pc.foodZ;
      break;
    case Action.Mate:
      a.targetId = pc.mateId; a.targetX = pc.mateX; a.targetZ = pc.mateZ;
      break;
    case Action.Drink:
      a.targetId = -1; a.targetX = pc.waterX; a.targetZ = pc.waterZ;
      break;
    case Action.Migrate:
      a.targetId = -1;
      if (scentTarget) { a.targetX = scent.x; a.targetZ = scent.z; }
      else chooseMigrationTarget(sim, a, thirst > 0.45);
      break;
    case Action.Search: {
      a.targetId = -1;
      if (pc.kinCount > 0 && (isReadyToMate(a, sim.lab.reproductionCost) || (a.kind === Kind.Herbivore && pc.kinCount < 4))) {
        // Social attraction: drift toward conspecifics (mate finding, herding).
        a.targetX = pc.kinX / pc.kinCount;
        a.targetZ = pc.kinZ / pc.kinCount;
        a.heading = Math.atan2(a.targetZ - a.z, a.targetX - a.x);
      } else {
        a.heading += (sim.rng.next() - 0.5) * 1.2;
        const r = ph.vision * (isReadyToMate(a, sim.lab.reproductionCost) ? 1.2 : 0.6);
        a.targetX = a.x + Math.cos(a.heading) * r;
        a.targetZ = a.z + Math.sin(a.heading) * r;
      }
      break;
    }
    default:
      a.targetId = -1;
  }
}

const scent = { x: 0, z: 0 };
const octants = new Float32Array(8);
/** Sets `scent` to a point toward the densest herbivore octant; false if none. */
function followScent(sim: Simulation, a: Organism): boolean {
  octants.fill(0);
  const r = a.ph.vision * 2.5;
  let any = false;
  sim.forEachAnimalNear(a.x, a.z, r, (b) => {
    if (b.kind !== Kind.Herbivore) return;
    const ang = Math.atan2(b.z - a.z, b.x - a.x);
    const k = ((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8;
    octants[k]++;
    any = true;
  });
  if (!any) return false;
  let bk = 0;
  for (let k = 1; k < 8; k++) if (octants[k] > octants[bk]) bk = k;
  const ang = bk * (Math.PI / 4);
  const n = sim.env.size;
  scent.x = Math.min(n - 1, Math.max(1, a.x + Math.cos(ang) * a.ph.vision * 1.5));
  scent.z = Math.min(n - 1, Math.max(1, a.z + Math.sin(ang) * a.ph.vision * 1.5));
  return true;
}

/** Score 8 compass points at vision distance by habitat suitability. */
function chooseMigrationTarget(sim: Simulation, a: Organism, seekWater: boolean): void {
  const env = sim.env;
  const n = env.size;
  const r = a.ph.vision * 1.4;
  let bestScore = -Infinity, bx = a.x, bz = a.z;
  for (let k = 0; k < 8; k++) {
    const ang = a.heading + (k * Math.PI) / 4;
    const x = a.x + Math.cos(ang) * r, z = a.z + Math.sin(ang) * r;
    if (x < 1 || z < 1 || x > n - 1 || z > n - 1) continue;
    const i = Math.floor(z) * n + Math.floor(x);
    if (isDeepWater(sim, i)) continue;
    let score = thermalFit(env.temperature[i], a.ph.thermalOptimum, a.ph.thermalTolerance * 1.4);
    score += seekWater ? 1.2 * Math.exp(-env.waterDist[i] / 4) : 0.2 * Math.exp(-env.waterDist[i] / 8);
    if (a.kind === Kind.Herbivore) score += 0.6 * env.moisture[i];
    score += (k === 0 ? 0.08 : 0) + sim.rng.next() * 0.05;
    if (score > bestScore) { bestScore = score; bx = x; bz = z; }
  }
  a.targetX = bx;
  a.targetZ = bz;
  a.heading = Math.atan2(bz - a.z, bx - a.x);
}

/** Deep (lake/sea) water blocks movement; river channels are fordable. */
export function isDeepWater(sim: Simulation, i: number): boolean {
  const env = sim.env;
  return env.isWater[i] === 1 && env.elevation[i] < env.waterLevel + env.waterBoost[i];
}

/** Move toward (tx,tz) at fraction `effort` of max speed. Returns distance moved. */
function moveToward(sim: Simulation, a: Organism, tx: number, tz: number, effort: number): number {
  const dx = tx - a.x, dz = tz - a.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return 0;
  const env = sim.env;
  const n = env.size;
  const ci = Math.floor(a.z) * n + Math.floor(a.x);
  const b = env.biome[ci];
  const terrain = b === Biome.Rock || b === Biome.Snow ? 0.55 : b === Biome.Wetland || b === Biome.ShallowWater ? 0.7 : b === Biome.Forest ? 0.9 : 1;
  const step = Math.min(d, a.ph.maxSpeed * effort * terrain * (0.5 + 0.5 * a.health));
  let nx = a.x + (dx / d) * step, nz = a.z + (dz / d) * step;
  nx = Math.min(n - 0.01, Math.max(0.01, nx));
  nz = Math.min(n - 0.01, Math.max(0.01, nz));
  if (isDeepWater(sim, Math.floor(nz) * n + Math.floor(nx))) {
    // Try sliding along one axis before giving up (shorelines are obstacles).
    if (!isDeepWater(sim, Math.floor(a.z) * n + Math.floor(nx))) nz = a.z;
    else if (!isDeepWater(sim, Math.floor(nz) * n + Math.floor(a.x))) nx = a.x;
    else {
      a.heading += Math.PI * (0.5 + sim.rng.next());
      return 0;
    }
  }
  const moved = Math.hypot(nx - a.x, nz - a.z);
  a.x = nx;
  a.z = nz;
  a.heading = Math.atan2(dz, dx);
  // Locomotion energy: ∝ mass × speed² (speed in units per tick).
  const cost = Math.min(a.energy, P.moveCost * Math.pow(a.ph.mass, 0.75) * moved * moved);
  a.energy -= cost;
  sim.ledger.respiration += cost;
  return moved;
}

function act(sim: Simulation, a: Organism): void {
  switch (a.action) {
    case Action.Flee: {
      const t = sim.byId.get(a.targetId);
      if (t && t.alive) {
        const dx = a.x - t.x, dz = a.z - t.z;
        const d = Math.hypot(dx, dz) || 1;
        moveToward(sim, a, a.x + (dx / d) * 4, a.z + (dz / d) * 4, 1);
      } else moveToward(sim, a, a.targetX, a.targetZ, 1);
      break;
    }
    case Action.Forage: {
      const p = sim.byId.get(a.targetId);
      if (!p || !p.alive) { a.action = Action.Search; break; }
      const d = Math.hypot(p.x - a.x, p.z - a.z);
      if (d > 0.6) moveToward(sim, a, p.x, p.z, 0.65);
      else graze(sim, a, p);
      break;
    }
    case Action.Hunt: {
      const prey = sim.byId.get(a.targetId);
      if (!prey || !prey.alive) { a.action = Action.Search; break; }
      const d = Math.hypot(prey.x - a.x, prey.z - a.z);
      const reach = 0.45 + a.ph.size * 0.3;
      if (d > reach) {
        // Lead the target slightly; give up chases that cannot be won.
        // Stalk unaware prey at low cost; sprint only for the final rush or a chase.
        const sprint = prey.action === Action.Flee || d < 3;
        moveToward(sim, a, prey.x, prey.z, d < 3 ? 1.35 : sprint ? 1 : 0.55); // pounce
        DBG.huntTicks++;
        if (d > a.ph.vision * 1.2) { a.action = Action.Search; DBG.huntGiveUp++; }
      } else attack(sim, a, prey);
      break;
    }
    case Action.Mate: {
      const m = sim.byId.get(a.targetId);
      if (a.kind === Kind.Predator) DBG.actMate++;
      if (!m || !m.alive || !isReceptive(a, sim.lab.reproductionCost) || !isReceptive(m, sim.lab.reproductionCost)) { if (a.kind === Kind.Predator) DBG.mateAbort++; a.action = Action.Search; break; }
      const d = Math.hypot(m.x - a.x, m.z - a.z);
      // Courtship signal: an unoccupied partner turns to meet the initiator.
      if (d < a.ph.vision * 2 && m.targetId !== a.id && (m.action === Action.Search || m.action === Action.Rest || m.action === Action.Migrate || m.action === Action.Forage || m.action === Action.Idle)) {
        m.action = Action.Mate;
        m.targetId = a.id;
      }
      if (d > 0.9) moveToward(sim, a, m.x, m.z, 0.9);
      else if (isReadyToMate(a, sim.lab.reproductionCost)) reproduce(sim, a, m);
      else if (isReadyToMate(m, sim.lab.reproductionCost)) reproduce(sim, m, a);
      else a.action = Action.Search;
      break;
    }
    case Action.Drink: {
      const n = sim.env.size;
      const ci = Math.floor(a.z) * n + Math.floor(a.x);
      if (sim.env.waterDist[ci] <= 1.5) {
        a.hydration = Math.min(1, a.hydration + P.drinkRate);
        if (a.hydration >= 0.98) a.action = Action.Rest;
      } else if (moveToward(sim, a, a.targetX, a.targetZ, 0.7) === 0) a.action = Action.Search;
      break;
    }
    case Action.Migrate:
      moveToward(sim, a, a.targetX, a.targetZ, 0.8);
      break;
    case Action.Search:
      if (moveToward(sim, a, a.targetX, a.targetZ, 0.5) === 0 || Math.hypot(a.targetX - a.x, a.targetZ - a.z) < 0.3) {
        a.heading += (sim.rng.next() - 0.5) * 2;
        a.targetX = a.x + Math.cos(a.heading) * a.ph.vision * 0.6;
        a.targetZ = a.z + Math.sin(a.heading) * a.ph.vision * 0.6;
      }
      break;
    default:
      break;
  }
  // Opportunistic drinking whenever standing at a shoreline.
  if (a.hydration < 0.9 && a.action !== Action.Drink) {
    const n = sim.env.size;
    if (sim.env.waterDist[Math.floor(a.z) * n + Math.floor(a.x)] <= 1.5) a.hydration = Math.min(1, a.hydration + P.drinkRate * 0.5);
  }
}

/** Digestive efficiency rises with body size (longer retention of fibrous food). */
export function herbivoreAssimilation(a: Organism): number {
  return Math.min(0.85, P.herbivoreAssimilation * (0.75 + 0.25 * a.ph.size));
}

/** Herbivory: transfer plant biomass, bounded by plant energy and gut room. */
export function graze(sim: Simulation, a: Organism, p: Organism): void {
  const assim = herbivoreAssimilation(a);
  const room = Math.max(0, a.ph.maxEnergy - a.energy) / assim;
  const capacity = P.herbivoreBite * Math.pow(a.ph.mass, 0.75) * (1 - 0.55 * p.ph.defense) * (1 + 0.25 * a.ph.aggression);
  // Grazers crop rather than uproot: a reserve of biomass is left to regrow.
  const reserve = Math.max(1, 0.25 * p.energy);
  const bite = Math.max(0, Math.min(p.energy - reserve, capacity, room));
  if (bite <= 0) { a.action = room <= 0 ? Action.Rest : Action.Search; return; }
  p.energy -= bite;
  const gained = bite * assim;
  a.energy += gained;
  a.eaten += bite;
  const cell = Math.floor(p.z) * sim.env.size + Math.floor(p.x);
  sim.env.detritus[cell] += bite - gained; // egested fraction
  // Defence compounds impose a small detox cost.
  if (p.ph.defense > 0) {
    const detox = Math.min(a.energy, gained * 0.25 * p.ph.defense);
    a.energy -= detox;
    sim.ledger.respiration += detox;
  }
  if (p.energy < P.plantMinViable) sim.kill(p, DeathCause.Grazed);
}

/** Predation attempt. Success depends on speed, size and aggression. */
export function attack(sim: Simulation, pred: Organism, prey: Organism): void {
  const speedRatio = pred.ph.maxSpeed / Math.max(0.01, prey.ph.maxSpeed);
  const sizeRatio = pred.ph.size / prey.ph.size;
  const pSuccess = clamp01(
    0.06 + 0.16 * Math.min(2, speedRatio) + 0.2 * Math.min(1.8, sizeRatio) + 0.15 * pred.ph.aggression - 0.25 * prey.ph.aggression + 0.2 * (1 - prey.health),
  );
  // Each attack costs a burst of energy.
  // Interference: other predators crowding the prey spoil the attack.
  let rivals = 0;
  sim.forEachAnimalNear(prey.x, prey.z, 3, (o) => { if (o !== pred && o.kind === Kind.Predator) rivals++; });
  const pHit = pSuccess / (1 + 0.35 * rivals);
  const burst = Math.min(pred.energy, pred.ph.basalCost * 2);
  pred.energy -= burst;
  sim.ledger.respiration += burst;
  DBG.attack++; DBG.pSum += pHit;
  if (sim.rng.next() < pHit) {
    DBG.hit++;
    const carcass = Math.max(0, prey.energy) + prey.ph.structure;
    const assim = P.predatorAssimilation;
    const room = Math.max(0, pred.ph.maxEnergy - pred.energy) / assim;
    const intake = Math.min(carcass, room, P.predatorGulp * Math.pow(pred.ph.mass, 0.75) * 4);
    pred.energy += intake * assim;
    pred.eaten += intake;
    pred.kills++;
    const cell = Math.floor(prey.z) * sim.env.size + Math.floor(prey.x);
    sim.env.detritus[cell] += carcass - intake * assim; // waste + uneaten remains
    prey.energy = 0;
    sim.kill(prey, DeathCause.Predation, true);
    pred.action = Action.Rest;
    pred.busy = Math.round(20 + intake * 0.8); // handling & digestion time
  } else {
    // Failed attack: prey escapes; aggressive or large prey can injure the predator.
    const injury = 0.12 * prey.ph.aggression * Math.min(2, prey.ph.size / pred.ph.size);
    if (injury > 0) {
      pred.health -= injury;
      pred.lastDamage = DeathCause.Injury;
    }
    prey.action = Action.Flee;
    prey.targetId = pred.id;
    if (sim.rng.next() < 0.5) pred.action = Action.Search;
  }
}

/**
 * Sexual reproduction. Both parents must be ready; the initiator pays 55%
 * of the litter cost and the partner 45%. Each child costs its starting
 * energy plus body structure (× lab reproduction cost); the litter shrinks
 * if parents cannot afford it while keeping `P.reproductionReserve`.
 */
export function reproduce(sim: Simulation, a: Organism, b: Organism): number {
  if (a.kind === Kind.Predator) DBG.reproCall++;
  if (!isReadyToMate(a, sim.lab.reproductionCost) || !isReceptive(b, sim.lab.reproductionCost) || a.kind !== b.kind) { if (a.kind === Kind.Predator) DBG.reproFailEarly++; return 0; }
  if (geneticDistance(a.genome, b.genome) > P.mateCompatibility) return 0;
  const costMult = sim.lab.reproductionCost;
  let litter = a.ph.litterSize;
  const children: Organism[] = [];
  for (let k = 0; k < litter; k++) {
    if (sim.animalCount + sim.newborns.length + children.length >= sim.config.maxAnimals) break;
    const genome = crossover(a.genome, b.genome, sim.rng);
    mutate(genome, sim.rng, sim.lab.mutationRate);
    const child = createOrganism(sim, a.kind, genome, a.x + (sim.rng.next() - 0.5) * 0.8, a.z + (sim.rng.next() - 0.5) * 0.8, {
      speciesId: a.speciesId,
      generation: Math.max(a.generation, b.generation) + 1,
      parentA: a.id,
      parentB: b.id,
    });
    const cost = (child.energy + child.ph.structure) * costMult;
    const shareA = cost * 0.55, shareB = cost * 0.45;
    if (a.energy - shareA < a.ph.maxEnergy * P.reproductionReserve || b.energy - shareB < b.ph.maxEnergy * P.reproductionReserve) {
      sim.nextOrganismId--; // discard unborn child id (no state was published)
      break;
    }
    a.energy -= shareA;
    b.energy -= shareB;
    // costMult > 1: the surplus is lost as heat. costMult < 1: the lab subsidises the difference.
    const body = child.energy + child.ph.structure;
    if (cost >= body) sim.ledger.respiration += cost - body;
    else sim.ledger.introduced += body - cost;
    const n = sim.env.size;
    child.x = Math.min(n - 0.01, Math.max(0.01, child.x));
    child.z = Math.min(n - 0.01, Math.max(0.01, child.z));
    if (sim.env.isWater[Math.floor(child.z) * n + Math.floor(child.x)]) { child.x = a.x; child.z = a.z; }
    child.speciesId = sim.species.classify(child, a.speciesId, b.speciesId);
    children.push(child);
  }
  litter = children.length;
  if (!litter) { if (a.kind === Kind.Predator) DBG.reproNoAfford++; return 0; }
  if (a.kind === Kind.Predator) DBG.reproOk++;
  for (const c of children) sim.newborns.push(c);
  a.offspring += litter;
  b.offspring += litter;
  a.cooldown = a.ph.gestation;
  b.cooldown = Math.round(b.ph.gestation * 0.7);
  a.action = Action.Rest;
  b.action = Action.Rest;
  return litter;
}

/** Metabolism, temperature stress, hydration, ageing, and death checks. */
export function physiology(sim: Simulation, a: Organism): void {
  const env = sim.env;
  const n = env.size;
  const ci = Math.floor(a.z) * n + Math.floor(a.x);
  const ph = a.ph;
  const t = env.temperature[ci];
  const dev = Math.abs(t - ph.thermalOptimum) - ph.thermalTolerance;
  let basal = ph.basalCost * (a.action === Action.Rest ? P.restMetabolism : 1);
  if (dev > 0) {
    basal *= 1 + dev * 0.12;
    a.health -= dev * P.thermalDamage;
    a.lastDamage = t > ph.thermalOptimum ? DeathCause.Heat : DeathCause.Cold;
  }
  const cost = Math.min(a.energy, basal);
  a.energy -= cost;
  sim.ledger.respiration += cost;

  a.hydration -= P.thirstRate * (1 + Math.max(0, t - 18) / 18) * (1.3 - 0.3 * Math.min(2, ph.size)); // small bodies desiccate faster
  if (a.hydration <= 0) {
    a.hydration = 0;
    a.health -= P.dehydrationDamage;
    a.lastDamage = DeathCause.Dehydration;
  }
  if (isDeepWater(sim, ci)) {
    a.health -= P.drowningDamage;
    a.lastDamage = DeathCause.Drowned;
    // Swim toward the nearest land.
    let best = -1, bd = Infinity;
    for (let oz = -2; oz <= 2; oz++) for (let ox = -2; ox <= 2; ox++) {
      const x = Math.floor(a.x) + ox, z = Math.floor(a.z) + oz;
      if (x < 0 || z < 0 || x >= n || z >= n) continue;
      const i = z * n + x;
      if (!isDeepWater(sim, i) && ox * ox + oz * oz < bd) { bd = ox * ox + oz * oz; best = i; }
    }
    if (best >= 0) {
      a.x = (best % n) + 0.5;
      a.z = Math.floor(best / n) + 0.5;
    }
  }
  if (dev <= 0 && a.hydration > 0.3 && a.energy > ph.maxEnergy * 0.3 && a.health < 1) a.health = Math.min(1, a.health + P.healthRegen);

  a.age++;
  if (a.cooldown > 0) a.cooldown--;

  if (a.energy <= 1e-6) sim.kill(a, DeathCause.Starvation);
  else if (a.health <= 0) sim.kill(a, a.lastDamage === DeathCause.None ? DeathCause.Injury : a.lastDamage);
  else if (a.age > ph.lifespan) sim.kill(a, DeathCause.OldAge);
}
