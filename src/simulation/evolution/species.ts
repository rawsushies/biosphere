import { Kind, P, SPECIES_RECORD_CAPACITY } from '../core/constants';
import type { Rng } from '../core/rng';
import type { Organism, SpeciesRecord } from '../core/types';
import { GENE_COUNT, G, geneticDistance } from './genome';

/**
 * Deterministic 2-means over member genomes. Seeds: the member farthest from
 * the mean, then the member farthest from that one. Returns the minority
 * cluster, the distance between centroids and the mean within-cluster
 * distance to centroid.
 */
export function twoMeans(members: Organism[]): {
  minority: Organism[];
  dist: number;
  spread: number;
  minorityCentroid: Float32Array;
  majorityCentroid: Float32Array;
} | null {
  const n = members.length;
  const mean = new Float32Array(GENE_COUNT);
  for (const o of members) for (let i = 0; i < GENE_COUNT; i++) mean[i] += o.genome[i] / n;
  let a = 0, best = -1;
  for (let k = 0; k < n; k++) {
    const d = geneticDistance(members[k].genome, mean);
    if (d > best) { best = d; a = k; }
  }
  let b = 0;
  best = -1;
  for (let k = 0; k < n; k++) {
    const d = geneticDistance(members[k].genome, members[a].genome);
    if (d > best) { best = d; b = k; }
  }
  if (a === b) return null;
  const ca = Float32Array.from(members[a].genome);
  const cb = Float32Array.from(members[b].genome);
  const assign = new Uint8Array(n);
  for (let iter = 0; iter < 6; iter++) {
    for (let k = 0; k < n; k++) assign[k] = geneticDistance(members[k].genome, ca) <= geneticDistance(members[k].genome, cb) ? 0 : 1;
    const sa = new Float64Array(GENE_COUNT), sb = new Float64Array(GENE_COUNT);
    let na = 0, nb = 0;
    for (let k = 0; k < n; k++) {
      const g = members[k].genome;
      if (assign[k] === 0) { na++; for (let i = 0; i < GENE_COUNT; i++) sa[i] += g[i]; }
      else { nb++; for (let i = 0; i < GENE_COUNT; i++) sb[i] += g[i]; }
    }
    if (!na || !nb) return null;
    for (let i = 0; i < GENE_COUNT; i++) { ca[i] = sa[i] / na; cb[i] = sb[i] / nb; }
  }
  let spread = 0;
  const A: Organism[] = [], B: Organism[] = [];
  for (let k = 0; k < n; k++) {
    if (assign[k] === 0) { A.push(members[k]); spread += geneticDistance(members[k].genome, ca); }
    else { B.push(members[k]); spread += geneticDistance(members[k].genome, cb); }
  }
  spread /= n;
  const minorityIsA = A.length < B.length || (A.length === B.length && A[0].id > B[0].id);
  const minority = minorityIsA ? A : B;
  const minorityCentroid = minorityIsA ? ca : cb;
  // Sort minority so the founder is the member nearest its centroid.
  minority.sort((p, q) => geneticDistance(p.genome, minorityCentroid) - geneticDistance(q.genome, minorityCentroid) || p.id - q.id);
  return { minority, dist: geneticDistance(ca, cb), spread, minorityCentroid, majorityCentroid: minorityIsA ? cb : ca };
}

/**
 * Species are genetic clusters of interbreeding organisms.
 *
 * - Offspring inherit the species of the initiating parent. Hybrids of two
 *   species join whichever parental centroid is genetically closer.
 * - At each census, every species with enough members is tested for a split:
 *   a deterministic 2-means clustering of member genomes. If the two cluster
 *   centroids are at least `P.speciationThreshold` apart, the separation is
 *   large relative to within-cluster spread (bimodality, not just variance),
 *   and the minority cluster has at least `MIN_SPLIT` members, the minority
 *   becomes a daughter species (cladogenesis).
 * - Mating requires individual genetic distance ≤ `P.mateCompatibility`, so
 *   diverging clusters become reproductively isolated as they separate.
 */
export const MIN_SPLIT = 6;
export const SEPARATION_RATIO = 1.15;
export class SpeciesRegistry {
  readonly records = new Map<number, SpeciesRecord>();
  nextId = 1;

  create(kind: Kind, founder: Organism, parentId: number, tick: number, rng: Rng): SpeciesRecord {
    const rec: SpeciesRecord = {
      id: this.nextId++,
      kind,
      name: speciesName(rng, kind),
      parentId,
      founderId: founder.id,
      originTick: tick,
      extinctTick: -1,
      population: 0,
      peakPopulation: 0,
      totalBorn: 0,
      centroid: Float32Array.from(founder.genome),
      hue: founder.genome[G.hue],
      meanGeneration: founder.generation,
    };
    this.records.set(rec.id, rec);
    return rec;
  }

  get(id: number): SpeciesRecord | undefined {
    return this.records.get(id);
  }

  /** Species for an offspring of parents in species `a` and `b`. */
  classify(child: Organism, a: number, b: number = a): number {
    if (a === b) return a;
    const ra = this.records.get(a), rb = this.records.get(b);
    if (!ra || !rb) return ra ? a : b;
    return geneticDistance(child.genome, ra.centroid) <= geneticDistance(child.genome, rb.centroid) ? a : b;
  }

  /**
   * Test every extant species for a split. Returns the new species created.
   * Members of a new species have their speciesId reassigned in place.
   */
  detectSplits(organisms: Organism[], tick: number, rng: Rng): SpeciesRecord[] {
    const groups = new Map<number, Organism[]>();
    for (const o of organisms) {
      if (!o.alive) continue;
      let g = groups.get(o.speciesId);
      if (!g) groups.set(o.speciesId, (g = []));
      g.push(o);
    }
    const created: SpeciesRecord[] = [];
    for (const [sid, members] of groups) {
      if (members.length < MIN_SPLIT * 2) continue;
      const split = twoMeans(members);
      if (!split) continue;
      const { minority, dist, spread } = split;
      if (minority.length < MIN_SPLIT || dist < P.speciationThreshold || dist < SEPARATION_RATIO * spread) continue;
      // Founder: the minority member closest to the minority centroid (lowest id on ties).
      const parent = this.records.get(sid);
      if (!parent) continue;
      const rec = this.create(parent.kind, minority[0], sid, tick, rng);
      rec.centroid.set(split.minorityCentroid);
      rec.hue = split.minorityCentroid[G.hue];
      for (const o of minority) {
        o.speciesId = rec.id;
        parent.population--;
        rec.population++;
      }
      rec.peakPopulation = rec.population;
      rec.totalBorn = rec.population;
      parent.centroid.set(split.majorityCentroid);
      created.push(rec);
    }
    return created;
  }

  addMember(id: number): void {
    const r = this.records.get(id);
    if (!r) return;
    r.population++;
    r.totalBorn++;
    if (r.population > r.peakPopulation) r.peakPopulation = r.population;
  }

  /** Decrement; returns true when the species just went extinct. */
  removeMember(id: number, tick: number): boolean {
    const r = this.records.get(id);
    if (!r) return false;
    r.population = Math.max(0, r.population - 1);
    if (r.population === 0 && r.extinctTick < 0) {
      r.extinctTick = tick;
      return true;
    }
    return false;
  }

  /** Recompute centroids from living members (in id order: deterministic). */
  census(organisms: Organism[]): void {
    const sums = new Map<number, { s: Float64Array; n: number; gen: number }>();
    for (const o of organisms) {
      if (!o.alive) continue;
      let e = sums.get(o.speciesId);
      if (!e) {
        e = { s: new Float64Array(GENE_COUNT), n: 0, gen: 0 };
        sums.set(o.speciesId, e);
      }
      for (let i = 0; i < GENE_COUNT; i++) e.s[i] += o.genome[i];
      e.n++;
      e.gen += o.generation;
    }
    for (const [id, e] of sums) {
      const r = this.records.get(id);
      if (!r) continue;
      for (let i = 0; i < GENE_COUNT; i++) r.centroid[i] = e.s[i] / e.n;
      r.meanGeneration = e.gen / e.n;
    }
  }

  extant(kind?: Kind): SpeciesRecord[] {
    const out: SpeciesRecord[] = [];
    for (const r of this.records.values()) if (r.extinctTick < 0 && (kind === undefined || r.kind === kind)) out.push(r);
    return out;
  }

  /**
   * Bound memory: drop the oldest extinct species that have no descendants
   * still referenced, once the registry exceeds its capacity.
   */
  prune(): void {
    if (this.records.size <= SPECIES_RECORD_CAPACITY) return;
    const referenced = new Set<number>();
    for (const r of this.records.values()) if (r.parentId) referenced.add(r.parentId);
    const candidates = [...this.records.values()]
      .filter((r) => r.extinctTick >= 0 && !referenced.has(r.id))
      .sort((a, b) => a.extinctTick - b.extinctTick || a.id - b.id);
    let excess = this.records.size - SPECIES_RECORD_CAPACITY;
    for (const c of candidates) {
      if (excess-- <= 0) break;
      this.records.delete(c.id);
    }
  }
}

const PREFIX = ['Ver', 'Sil', 'Mor', 'Cal', 'Thal', 'Ner', 'Pyr', 'Aur', 'Lum', 'Fer', 'Ost', 'Vel', 'Crypt', 'Hal', 'Zor', 'Quin', 'Bry', 'Lith', 'Ceph', 'Dra', 'Xan', 'Eri', 'Tor', 'Gal'];
const MID = ['a', 'o', 'i', 'e', 'u', 'ae', 'io', 'y'];
const GENUS_SUFFIX: Record<number, string[]> = {
  [Kind.Plant]: ['phyta', 'thallus', 'phyllum', 'carpa', 'gramma', 'dendron'],
  [Kind.Herbivore]: ['theria', 'pus', 'lagus', 'cerus', 'mys', 'dorsa'],
  [Kind.Predator]: ['raptor', 'odon', 'felis', 'lycos', 'venator', 'gnathus'],
};
const EPITHET = ['viridis', 'borealis', 'australis', 'minor', 'major', 'velox', 'lenta', 'ferox', 'mitis', 'umbra', 'aurea', 'silvestris', 'paludis', 'montana', 'arida', 'gelida', 'calida', 'nova', 'tenebris', 'lucida', 'agilis', 'robusta', 'gracilis', 'vagans'];

export function speciesName(rng: Rng, kind: Kind): string {
  const genus = PREFIX[rng.int(PREFIX.length)] + MID[rng.int(MID.length)] + GENUS_SUFFIX[kind][rng.int(6)];
  return `${genus} ${EPITHET[rng.int(EPITHET.length)]}`;
}
