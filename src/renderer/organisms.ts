import {
  Color, ConeGeometry, CylinderGeometry, DynamicDrawUsage, Euler, IcosahedronGeometry, InstancedMesh, Matrix4,
  MeshStandardMaterial, Quaternion, SphereGeometry, Vector3, type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const flat = (g: BufferGeometry): BufferGeometry => (g.index ? g.toNonIndexed() : g);
import { O, ORG_STRIDE } from '../workers/protocol';
import { organismColor } from './palette';
import type { TerrainView } from './terrain';

function plantGeometry(): BufferGeometry {
  const trunk = new CylinderGeometry(0.06, 0.09, 0.5, 5);
  trunk.translate(0, 0.25, 0);
  const crown = new IcosahedronGeometry(0.42, 0);
  crown.scale(1, 1.25, 1);
  crown.translate(0, 0.78, 0);
  const g = mergeGeometries([flat(trunk), flat(crown)]);
  return g!;
}

function herbivoreGeometry(): BufferGeometry {
  const body = new SphereGeometry(0.32, 9, 6);
  body.scale(0.85, 0.75, 1.3);
  body.translate(0, 0.32, 0);
  const head = new SphereGeometry(0.17, 7, 5);
  head.translate(0, 0.45, 0.42);
  const legs: BufferGeometry[] = [];
  for (const [lx, lz] of [[-0.15, -0.22], [0.15, -0.22], [-0.15, 0.22], [0.15, 0.22]]) {
    const l = new CylinderGeometry(0.04, 0.035, 0.22, 4);
    l.translate(lx, 0.1, lz);
    legs.push(flat(l));
  }
  return mergeGeometries([flat(body), flat(head), ...legs])!;
}

function predatorGeometry(): BufferGeometry {
  const body = new SphereGeometry(0.3, 9, 6);
  body.scale(0.7, 0.65, 1.55);
  body.translate(0, 0.33, 0);
  const head = new ConeGeometry(0.16, 0.36, 6);
  head.rotateX(Math.PI / 2);
  head.translate(0, 0.42, 0.55);
  const ears: BufferGeometry[] = [];
  for (const ex of [-0.08, 0.08]) {
    const e = new ConeGeometry(0.05, 0.13, 4);
    e.translate(ex, 0.58, 0.45);
    ears.push(flat(e));
  }
  const tail = new CylinderGeometry(0.03, 0.05, 0.4, 4);
  tail.rotateX(-Math.PI / 3);
  tail.translate(0, 0.42, -0.55);
  const legs: BufferGeometry[] = [];
  for (const [lx, lz] of [[-0.13, -0.26], [0.13, -0.26], [-0.13, 0.26], [0.13, 0.26]]) {
    const l = new CylinderGeometry(0.04, 0.03, 0.24, 4);
    l.translate(lx, 0.11, lz);
    legs.push(flat(l));
  }
  return mergeGeometries([flat(body), flat(head), ...ears, flat(tail), ...legs])!;
}

interface Smoothed { x: number; z: number; h: number; seen: number }

/**
 * Instanced organism rendering: one InstancedMesh per kind. Animal positions
 * are exponentially smoothed toward the latest simulation frame purely for
 * display; the simulation itself is never affected.
 */
export class OrganismView {
  readonly meshes: [InstancedMesh, InstancedMesh, InstancedMesh];
  /** instance index → organism id, per kind. */
  readonly ids: [Int32Array, Int32Array, Int32Array];
  private readonly counts = [0, 0, 0];
  private data: Float32Array = new Float32Array(0);
  private count = 0;
  private smooth = new Map<number, Smoothed>();
  private frameNo = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly s = new Vector3();
  private readonly p = new Vector3();
  private readonly c = new Color();
  highlightSpecies = 0;
  visible = [true, true, true];

  constructor(capacity: [number, number, number]) {
    const mk = (geo: BufferGeometry, cap: number, rough: number) => {
      const mesh = new InstancedMesh(geo, new MeshStandardMaterial({ roughness: rough, metalness: 0, flatShading: true }), cap);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.setColorAt(0, new Color(1, 1, 1));
      return mesh;
    };
    this.meshes = [mk(plantGeometry(), capacity[0], 0.9), mk(herbivoreGeometry(), capacity[1], 0.7), mk(predatorGeometry(), capacity[2], 0.6)];
    this.meshes[0].name = 'plants';
    this.meshes[1].name = 'herbivores';
    this.meshes[2].name = 'predators';
    this.ids = [new Int32Array(capacity[0]), new Int32Array(capacity[1]), new Int32Array(capacity[2])];
  }

  setFrame(data: Float32Array, count: number): void {
    this.data = data;
    this.count = count;
    this.frameNo++;
  }

  /** Display position of an organism (smoothed for animals), if present. */
  positionOf(id: number): { x: number; z: number; h: number } | null {
    const s = this.smooth.get(id);
    if (s) return s;
    for (let i = 0; i < this.count; i++) {
      const b = i * ORG_STRIDE;
      if (this.data[b + O.id] === id) return { x: this.data[b + O.x], z: this.data[b + O.z], h: 0 };
    }
    return null;
  }

  /** Rebuild instance buffers. `alpha` is the smoothing factor for this render frame. */
  update(terrain: TerrainView, alpha: number): void {
    const d = this.data;
    const counts = this.counts;
    counts[0] = counts[1] = counts[2] = 0;
    const hl = this.highlightSpecies;
    for (let i = 0; i < this.count; i++) {
      const b = i * ORG_STRIDE;
      const kind = d[b + O.kind] | 0;
      if (!this.visible[kind]) continue;
      const mesh = this.meshes[kind];
      const k = counts[kind];
      if (k >= mesh.instanceMatrix.count) continue;
      const id = d[b + O.id];
      let x = d[b + O.x], z = d[b + O.z];
      const size = d[b + O.size];
      if (kind !== 0) {
        let s = this.smooth.get(id);
        if (!s) { s = { x, z, h: d[b + O.heading], seen: this.frameNo }; this.smooth.set(id, s); }
        const dx = x - s.x, dz = z - s.z;
        if (dx * dx + dz * dz > 9) { s.x = x; s.z = z; } // teleport (e.g. load) – snap
        else { s.x += dx * alpha; s.z += dz * alpha; }
        let dh = d[b + O.heading] - s.h;
        dh = Math.atan2(Math.sin(dh), Math.cos(dh));
        s.h += dh * alpha;
        s.seen = this.frameNo;
        x = s.x; z = s.z;
        const speed = d[b + O.speed];
        this.e.set(0, -s.h + Math.PI / 2, 0);
        this.q.setFromEuler(this.e);
        const sc = size * 1.5;
        this.s.set(sc * (1 - 0.15 * speed), sc * (1 - 0.15 * speed), sc * (0.9 + 0.45 * speed));
      } else {
        this.e.set(0, (id * 2.399) % (Math.PI * 2), 0);
        this.q.setFromEuler(this.e);
        const sc = Math.max(0.12, size) * 1.2;
        this.s.set(sc, sc * (0.8 + 0.4 * d[b + O.pattern]), sc);
      }
      if (kind === 0) {
        // Display-only jitter so one-producer-per-cell does not read as a grid.
        x += (((id * 0.6180339) % 1) - 0.5) * 0.7;
        z += (((id * 0.7548776) % 1) - 0.5) * 0.7;
      }
      this.p.set(x, terrain.heightAt(x, z) - 0.02, z);
      this.m.compose(this.p, this.q, this.s);
      mesh.setMatrixAt(k, this.m);
      organismColor(kind, d[b + O.hue], d[b + O.camouflage], d[b + O.aggression], d[b + O.energy], this.c);
      if (hl && d[b + O.species] !== hl) this.c.multiplyScalar(0.28);
      else if (hl) this.c.offsetHSL(0, 0.1, 0.1);
      mesh.setColorAt(k, this.c);
      this.ids[kind][k] = id;
      counts[kind]++;
    }
    for (let kind = 0; kind < 3; kind++) {
      const mesh = this.meshes[kind];
      mesh.count = counts[kind];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    // Forget smoothing state for organisms absent for a while.
    if (this.frameNo % 60 === 0) {
      for (const [id, s] of this.smooth) if (this.frameNo - s.seen > 30) this.smooth.delete(id);
    }
  }
}
