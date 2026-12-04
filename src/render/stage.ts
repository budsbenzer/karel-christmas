import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Animator } from './anim';
import { makeSky, NightSky, Snow } from './effects';
import { FrameStats, quality, type Quality, type QualityName } from './quality';
import { makeTextures, type TextureSet } from './textures';

const FOG = '#4b4f78';
/** Initial camera rotation around the vertical axis (positive = counter-clockwise seen from above). */
const CAMERA_YAW_DEG = -15;

/**
 * Renderer, camera, lights, sky, snow and the frame loop.
 * Level content (WorldView, Robot) is added by the caller into `scene`.
 */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
  readonly controls: OrbitControls;
  readonly anim = new Animator();
  readonly stats = new FrameStats();
  readonly textures: TextureSet;
  q: Quality;
  snow: Snow;
  snowEnabled = true;
  /** Extra per-frame callbacks (robot idle animation, goal star, ...). */
  readonly onFrame: ((now: number, dt: number) => void)[] = [];
  /** Called when the quality preset changes. */
  readonly onQuality: ((q: Quality) => void)[] = [];

  private lastFrame = 0;
  /** When set, the camera pans along with this object (orbit/zoom still work). */
  follow: THREE.Object3D | null = null;
  private readonly followLast = new THREE.Vector3();
  private levelW = 10;
  private levelH = 10;
  /** Debug: ?zoom=2 frames the camera closer. */
  private readonly zoom = Number(new URLSearchParams(location.search).get('zoom')) || 1;

  constructor(private readonly container: HTMLElement, qualityName: QualityName) {
    this.q = quality(qualityName);
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(this.q.pixelRatio);
    container.appendChild(this.renderer.domElement);

    this.textures = makeTextures();
    this.scene.add(makeSky());
    const night = new NightSky(this.textures.flake);
    this.scene.add(night.group);
    this.onFrame.push((now) => night.update(now));
    this.scene.fog = new THREE.Fog(FOG, 20, 60);
    // Dusk: dim bluish sky light and a cool moon from the side; torches and lamps add warm pools.
    this.scene.add(new THREE.HemisphereLight('#7385c0', '#3b2f3a', 0.95));
    const moon = new THREE.DirectionalLight('#b8c8ff', 0.9);
    moon.position.set(-7, 10, 5);
    this.scene.add(moon);

    this.snow = new Snow(this.q.snowCount, 24, this.textures.flake);
    this.scene.add(this.snow.points);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.minPolarAngle = 0.25;
    this.controls.maxPolarAngle = 1.25;
    this.controls.screenSpacePanning = false;

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    requestAnimationFrame(this.frame);
  }

  setQuality(name: QualityName): void {
    this.q = quality(name);
    this.renderer.setPixelRatio(this.q.pixelRatio);
    this.resize();
    this.scene.remove(this.snow.points);
    this.snow.dispose();
    this.snow = new Snow(this.q.snowCount, 24, this.textures.flake);
    this.snow.points.visible = this.snowEnabled;
    this.scene.add(this.snow.points);
    this.stats.reset();
    for (const f of this.onQuality) f(this.q);
  }

  setSnow(on: boolean): void {
    this.snowEnabled = on;
    this.snow.points.visible = on;
  }

  /** Frame the camera on a level of w × h tiles, centered at the origin. */
  frameLevel(w: number, h: number): void {
    this.levelW = w;
    this.levelH = h;
    this.resetCamera();
  }

  /** Closest camera distance (along a fixed viewing angle) at which the whole level fits on screen. */
  resetCamera(): void {
    const w = this.levelW / 2;
    const h = this.levelH / 2;
    const target = new THREE.Vector3(0, 0, 0.2);
    const dir = new THREE.Vector3(0, 1, 0.6).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(CAMERA_YAW_DEG));
    // Level box: walls on top, the island's earthy front edge below.
    const corners = [-w, w].flatMap((x) => [-h, h].flatMap((z) => [1, z > 0 ? -1.2 : 0].map((y) => new THREE.Vector3(x, y, z))));
    const fits = (dist: number) => {
      this.camera.position.copy(target).addScaledVector(dir, dist);
      this.camera.lookAt(target);
      this.camera.updateMatrixWorld();
      return corners.every((c) => {
        const p = c.clone().project(this.camera);
        return Math.abs(p.x) < 0.94 && Math.abs(p.y) < 0.88 && p.z < 1;
      });
    };
    let lo = 2;
    let hi = 120;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    const dist = hi / this.zoom;
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.controls.target.copy(target);
    this.controls.minDistance = Math.min(dist * 0.35, 4);
    this.controls.maxDistance = dist * 1.8;
    this.controls.update();
    if (this.follow) this.startFollow(this.follow);
    this.scene.fog = new THREE.Fog(FOG, dist * 1.5, dist * 3.5);
  }

  startFollow(obj: THREE.Object3D | null): void {
    this.follow = obj;
    if (!obj) return;
    obj.getWorldPosition(this.followLast);
    const offset = this.camera.position.clone().sub(this.controls.target);
    this.controls.target.copy(this.followLast);
    this.camera.position.copy(this.followLast).add(offset);
    this.controls.update();
  }

  private updateFollow(): void {
    if (!this.follow) return;
    const p = this.follow.getWorldPosition(new THREE.Vector3());
    if (p.y < -2) return; // don't chase the robot into the abyss
    const d = p.clone().sub(this.followLast);
    this.followLast.copy(p);
    this.camera.position.add(d);
    this.controls.target.add(d);
  }

  private resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    const elapsed = now - this.lastFrame;
    if (this.q.fpsCap && elapsed < 1000 / this.q.fpsCap - 2) return;
    if (this.lastFrame && elapsed < 500) this.stats.record(elapsed); // ignore tab-switch gaps
    this.lastFrame = now;
    const dt = Math.min(0.1, elapsed / 1000);

    this.anim.tick(now);
    for (const f of [...this.onFrame]) f(now, dt); // copy: callbacks may remove themselves
    this.updateFollow();
    this.snow.update(dt, now);
    this.renderer.render(this.scene, this.camera);
  };
}
