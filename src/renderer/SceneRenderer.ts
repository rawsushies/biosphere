import {
  ACESFilmicToneMapping, AmbientLight, Color, DirectionalLight, Fog, HemisphereLight, Mesh, MeshBasicMaterial,
  PCFSoftShadowMap, PerspectiveCamera, Raycaster, RingGeometry, Scene, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
  CylinderGeometry, DoubleSide,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { EnvFrame, StaticWorld } from '../workers/protocol';
import { TerrainView } from './terrain';
import { OrganismView } from './organisms';
import type { OverlayMode } from './palette';

export type PickResult =
  | { type: 'organism'; id: number; kind: number }
  | { type: 'cell'; x: number; z: number };

const SEASON_SKY = [0x22302c, 0x26332b, 0x2b2a24, 0x232a30];

/**
 * Owns the Three.js scene. Pure presentation: it receives frames from the
 * simulation worker and never mutates simulation state.
 */
export class SceneRenderer {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly controls: OrbitControls;
  private terrain: TerrainView | null = null;
  private organisms: OrganismView | null = null;
  private readonly sun: DirectionalLight;
  private readonly raycaster = new Raycaster();
  private readonly pointer = new Vector2();
  private readonly selectionRing: Mesh;
  private readonly selectionBeam: Mesh;
  private readonly brush: Mesh;
  private trackedId: number | null = null;
  private follow = false;
  private raf = 0;
  private lastTime = 0;
  private disposed = false;
  private downAt: { x: number; y: number; t: number } | null = null;
  fps = 0;
  private fpsAcc = 0;
  private fpsFrames = 0;
  onPick: ((p: PickResult) => void) | null = null;
  onHover: ((p: { x: number; z: number } | null) => void) | null = null;
  brushRadius = 0;

  constructor(private readonly container: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.domElement.setAttribute('data-testid', 'world-canvas');
    container.appendChild(this.renderer.domElement);

    this.scene.background = new Color(SEASON_SKY[0]);
    this.scene.fog = new Fog(SEASON_SKY[0], 120, 320);
    this.camera = new PerspectiveCamera(45, 1, 0.5, 1000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 260;
    this.controls.screenSpacePanning = false;

    this.scene.add(new HemisphereLight(0xcfe3d4, 0x3a3226, 0.75));
    this.scene.add(new AmbientLight(0x404a40, 0.25));
    this.sun = new DirectionalLight(0xfff1d6, 2.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0008;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.selectionRing = new Mesh(new RingGeometry(0.7, 0.9, 32), new MeshBasicMaterial({ color: 0xf2c46b, side: DoubleSide, transparent: true, opacity: 0.95, depthTest: false }));
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.renderOrder = 10;
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);
    this.selectionBeam = new Mesh(new CylinderGeometry(0.03, 0.03, 6, 6), new MeshBasicMaterial({ color: 0xf2c46b, transparent: true, opacity: 0.5 }));
    this.selectionBeam.visible = false;
    this.scene.add(this.selectionBeam);
    this.brush = new Mesh(new RingGeometry(0.96, 1, 64), new MeshBasicMaterial({ color: 0x9fd0b8, side: DoubleSide, transparent: true, opacity: 0.8, depthTest: false }));
    this.brush.rotation.x = -Math.PI / 2;
    this.brush.renderOrder = 11;
    this.brush.visible = false;
    this.scene.add(this.brush);

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.handleDown);
    el.addEventListener('pointerup', this.handleUp);
    el.addEventListener('pointermove', this.handleMove);
    el.addEventListener('pointerleave', () => { this.brush.visible = false; this.onHover?.(null); });
    window.addEventListener('resize', this.resize);
    this.resize();
    this.raf = requestAnimationFrame(this.loop);
  }

  setWorld(world: StaticWorld, maxAnimals: number): void {
    if (this.terrain) {
      this.scene.remove(this.terrain.terrain, this.terrain.water);
      this.terrain.terrain.geometry.dispose();
      this.terrain.water.geometry.dispose();
    }
    if (this.organisms) for (const m of this.organisms.meshes) { this.scene.remove(m); m.geometry.dispose(); m.dispose(); }
    const overlay = this.terrain?.overlay ?? 'natural';
    this.terrain = new TerrainView(world);
    this.terrain.setOverlay(overlay);
    this.scene.add(this.terrain.terrain, this.terrain.water);
    const prevVisible = this.organisms?.visible;
    const prevHighlight = this.organisms?.highlightSpecies ?? 0;
    this.organisms = new OrganismView([world.size * world.size, maxAnimals + 64, maxAnimals + 64]);
    if (prevVisible) this.organisms.visible = prevVisible;
    this.organisms.highlightSpecies = prevHighlight;
    for (const m of this.organisms.meshes) this.scene.add(m);
    const n = world.size;
    const c = n / 2;
    this.controls.target.set(c, this.terrain.H * 0.35, c);
    this.camera.position.set(c + n * 0.15, n * 0.75, c + n * 0.95);
    this.sun.position.set(c - n * 0.6, n * 1.1, c - n * 0.25);
    this.sun.target.position.set(c, 0, c);
    const cam = this.sun.shadow.camera;
    cam.left = -n * 0.8; cam.right = n * 0.8; cam.top = n * 0.8; cam.bottom = -n * 0.8;
    cam.near = 1; cam.far = n * 3;
    cam.updateProjectionMatrix();
    this.controls.update();
  }

  setEnv(env: EnvFrame, season: number): void {
    this.terrain?.setEnv(env);
    const sky = new Color(SEASON_SKY[season] ?? SEASON_SKY[0]);
    (this.scene.background as Color).lerp(sky, 0.5);
    (this.scene.fog as Fog).color.copy(this.scene.background as Color);
    this.sun.intensity = [2.1, 2.4, 1.8, 1.4][season] ?? 2;
  }

  setFrame(data: Float32Array, count: number, density: Uint16Array, cols: number): void {
    this.organisms?.setFrame(data, count);
    this.terrain?.setDensity(density, cols);
  }

  setOverlay(mode: OverlayMode): void {
    this.terrain?.setOverlay(mode);
  }

  setHighlightSpecies(id: number): void {
    if (this.organisms) this.organisms.highlightSpecies = id;
  }

  setKindVisible(kind: number, v: boolean): void {
    if (this.organisms) this.organisms.visible[kind] = v;
  }

  track(id: number | null, follow: boolean): void {
    this.trackedId = id;
    this.follow = follow;
  }

  focusOn(x: number, z: number): void {
    if (!this.terrain) return;
    const target = new Vector3(x, this.terrain.heightAt(x, z), z);
    const offset = this.camera.position.clone().sub(this.controls.target);
    if (offset.length() > 40) offset.setLength(40);
    this.controls.target.copy(target);
    this.camera.position.copy(target).add(offset);
  }

  private resize = (): void => {
    const w = this.container.clientWidth || 1, h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  private ndc(ev: PointerEvent): void {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  }

  private handleDown = (ev: PointerEvent): void => {
    this.downAt = { x: ev.clientX, y: ev.clientY, t: performance.now() };
  };

  private handleUp = (ev: PointerEvent): void => {
    const d = this.downAt;
    this.downAt = null;
    if (!d || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 5 || ev.button !== 0) return; // a drag, not a click
    const p = this.pick(ev);
    if (p) this.onPick?.(p);
  };

  private handleMove = (ev: PointerEvent): void => {
    if (!this.terrain) return;
    this.ndc(ev);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObject(this.terrain.terrain, false)[0];
    if (hit) {
      if (this.brushRadius > 0) {
        this.brush.visible = true;
        this.brush.position.set(hit.point.x, hit.point.y + 0.3, hit.point.z);
        this.brush.scale.setScalar(this.brushRadius);
      }
      this.onHover?.({ x: hit.point.x, z: hit.point.z });
    } else {
      this.brush.visible = false;
    }
    if (this.brushRadius <= 0) this.brush.visible = false;
  };

  /** Raycast animals first (they are small), then plants, then terrain. */
  pick(ev: PointerEvent | { clientX: number; clientY: number }): PickResult | null {
    if (!this.terrain || !this.organisms) return null;
    this.ndc(ev as PointerEvent);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (this.brushRadius <= 0) {
      for (const kind of [2, 1, 0]) {
        const mesh = this.organisms.meshes[kind];
        if (!mesh.count || !mesh.visible || !this.organisms.visible[kind]) continue;
        mesh.computeBoundingSphere();
        const hit = this.raycaster.intersectObject(mesh, false)[0];
        if (hit && hit.instanceId !== undefined) {
          return { type: 'organism', id: this.organisms.ids[kind][hit.instanceId], kind };
        }
      }
    }
    const t = this.raycaster.intersectObject(this.terrain.terrain, false)[0];
    if (t) return { type: 'cell', x: t.point.x, z: t.point.z };
    return null;
  }

  private loop = (time: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.1, (time - (this.lastTime || time)) / 1000);
    this.lastTime = time;
    this.fpsAcc += dt;
    this.fpsFrames++;
    if (this.fpsAcc > 0.5) { this.fps = this.fpsFrames / this.fpsAcc; this.fpsAcc = 0; this.fpsFrames = 0; }
    if (this.terrain && this.organisms) {
      this.organisms.update(this.terrain, 1 - Math.exp(-dt * 12));
      if (this.trackedId !== null) {
        const pos = this.organisms.positionOf(this.trackedId);
        if (pos) {
          const y = this.terrain.heightAt(pos.x, pos.z);
          this.selectionRing.visible = true;
          this.selectionBeam.visible = true;
          this.selectionRing.position.set(pos.x, y + 0.08, pos.z);
          this.selectionRing.rotation.z += dt;
          this.selectionBeam.position.set(pos.x, y + 3.5, pos.z);
          if (this.follow) {
            const target = new Vector3(pos.x, y, pos.z);
            const delta = target.sub(this.controls.target).multiplyScalar(1 - Math.exp(-dt * 4));
            this.controls.target.add(delta);
            this.camera.position.add(delta);
          }
        } else {
          this.selectionRing.visible = false;
          this.selectionBeam.visible = false;
        }
      } else {
        this.selectionRing.visible = false;
        this.selectionBeam.visible = false;
      }
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
