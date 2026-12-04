import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Animator } from './anim';
import { makeSky, Snow } from './effects';
import { FrameStats, quality, type Quality, type QualityName } from './quality';
import { makeTextures, type TextureSet } from './textures';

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

  private lastFrame = 0;
  /** When set, the camera pans along with this object (orbit/zoom still work). */
  follow: THREE.Object3D | null = null;
  private readonly followLast = new THREE.Vector3();
  private levelSize = 10;
  /** Debug: ?zoom=2 frames the camera closer. */
  private readonly zoom = Number(new URLSearchParams(location.search).get('zoom')) || 1;

  constructor(private readonly container: HTMLElement, qualityName: QualityName) {
    this.q = quality(qualityName);
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(this.q.pixelRatio);
    container.appendChild(this.renderer.domElement);

    this.textures = makeTextures();
    this.scene.add(makeSky());
    this.scene.fog = new THREE.Fog('#e3d6e6', 20, 60);
    this.scene.add(new THREE.HemisphereLight('#e4ecff', '#7a6450', 2.2));
    const sun = new THREE.DirectionalLight('#fff0d8', 2.4);
    sun.position.set(6, 12, 8);
    this.scene.add(sun);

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
  }

  setSnow(on: boolean): void {
    this.snowEnabled = on;
    this.snow.points.visible = on;
  }

  /** Frame the camera on a level of the given size (in tiles), centered at the origin. */
  frameLevel(size: number): void {
    this.levelSize = size;
    this.resetCamera();
  }

  resetCamera(): void {
    const radius = (this.levelSize * 0.5) / this.zoom;
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    const dist = radius / Math.sin(Math.min(vfov, hfov) / 2);
    const dir = new THREE.Vector3(0, 1, 0.8).normalize();
    this.camera.position.copy(dir.multiplyScalar(dist));
    this.controls.target.set(0, 0, 0.3);
    this.controls.minDistance = dist * 0.35;
    this.controls.maxDistance = dist * 1.6;
    this.controls.update();
    if (this.follow) this.startFollow(this.follow);
    this.scene.fog = new THREE.Fog('#e3d6e6', dist * 1.3, dist * 3);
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
    for (const f of this.onFrame) f(now, dt);
    this.updateFollow();
    this.snow.update(dt, now);
    this.renderer.render(this.scene, this.camera);
  };
}
