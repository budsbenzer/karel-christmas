import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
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
  /** Camera distance the wheel zoom glides towards (0 = not zooming). */
  private zoomGoal = 0;
  private levelW = 10;
  private levelH = 10;
  /** Debug: ?zoom=2 frames the camera closer. */
  private readonly zoom = Number(new URLSearchParams(location.search).get('zoom')) || 1;
  /** Debug: ?aa=off turns the FXAA pass off, to compare looks and frame rates. */
  private readonly aaOff = new URLSearchParams(location.search).get('aa') === 'off';
  /** Scene → FXAA → sRGB output; only used while the preset asks for FXAA. */
  private readonly composer: EffectComposer;

  constructor(private readonly container: HTMLElement, qualityName: QualityName) {
    this.q = quality(qualityName);
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(this.q.pixelRatio);
    container.appendChild(this.renderer.domElement);
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new FXAAPass());
    this.composer.addPass(new OutputPass());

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
    // Slight inertia: rotating and panning glide out after letting go (factor set per frame).
    this.controls.enableDamping = true;
    // Wheel zoom is done here instead, so it glides too.
    this.controls.enableZoom = false;
    this.renderer.domElement.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    // Two-finger pinch on touch screens: let OrbitControls dolly for touch input only (the
    // container sees the pointer before the canvas, so this is set before the controls react).
    container.addEventListener('pointerdown', (e) => (this.controls.enableZoom = e.pointerType === 'touch'), { capture: true });
    container.addEventListener('wheel', () => (this.controls.enableZoom = false), { capture: true });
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
    this.composer.setPixelRatio(this.q.pixelRatio);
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

  /**
   * When set (phones), a change of the canvas size keeps the picture framed the same: the
   * camera moves closer or farther at once, so the level never gets cropped or shrinks.
   */
  keepFramed = false;

  /** Closest camera distance (along a fixed viewing angle) at which the whole level fits, for an aspect ratio. */
  private fitDistance(aspect: number): number {
    const w = this.levelW / 2;
    const h = this.levelH / 2;
    const target = new THREE.Vector3(0, 0, 0.2);
    const dir = new THREE.Vector3(0, 1, 0.6).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(CAMERA_YAW_DEG));
    const cam = this.camera.clone();
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    // Level box: walls on top, the island's earthy front edge below.
    const corners = [-w, w].flatMap((x) => [-h, h].flatMap((z) => [1, z > 0 ? -1.2 : 0].map((y) => new THREE.Vector3(x, y, z))));
    const fits = (dist: number) => {
      cam.position.copy(target).addScaledVector(dir, dist);
      cam.lookAt(target);
      cam.updateMatrixWorld();
      return corners.every((c) => {
        const p = c.clone().project(cam);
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
    return hi;
  }

  /** Frame the whole level from the default angle. */
  resetCamera(): void {
    this.stopMotion();
    const target = new THREE.Vector3(0, 0, 0.2);
    const dir = new THREE.Vector3(0, 1, 0.6).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(CAMERA_YAW_DEG));
    const hi = this.fitDistance(this.camera.aspect);
    const dist = hi / this.zoom;
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.controls.target.copy(target);
    this.controls.minDistance = Math.min(dist * 0.35, 4);
    this.controls.maxDistance = dist * 1.8;
    this.controls.update();
    if (this.follow) this.startFollow(this.follow);
    this.scene.fog = new THREE.Fog(FOG, dist * 1.5, dist * 3.5);
  }

  /** Drop any leftover glide (before the camera is placed directly). */
  private stopMotion(): void {
    this.zoomGoal = 0;
    this.controls.enableDamping = false;
    this.controls.update(); // without damping, update() applies and clears pending motion
    this.controls.enableDamping = true;
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    // Pixels, lines or pages; touchpad pinch arrives as small ctrl+wheel deltas.
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    const c = this.controls;
    const from = this.zoomGoal || this.camera.position.distanceTo(c.target);
    this.zoomGoal = THREE.MathUtils.clamp(from * Math.pow(1.0012, THREE.MathUtils.clamp(dy, -300, 300)), c.minDistance, c.maxDistance);
  }

  /** Per-frame camera smoothing, independent of the frame rate. */
  private updateCamera(dt: number): void {
    const k = (perFrameAt60: number) => 1 - Math.pow(1 - perFrameAt60, dt * 60);
    const c = this.controls;
    if (this.zoomGoal) {
      const off = this.camera.position.clone().sub(c.target);
      const cur = off.length();
      const next = cur + (this.zoomGoal - cur) * k(0.16);
      this.camera.position.copy(c.target).addScaledVector(off.normalize(), next);
      if (Math.abs(this.zoomGoal - next) < 0.002) this.zoomGoal = 0;
    }
    c.dampingFactor = k(0.1);
    c.update();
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

  /** Pan along with the followed object, easing after it so jumps (teleports) become glides. */
  private updateFollow(dt: number): void {
    if (!this.follow) return;
    const p = this.follow.getWorldPosition(new THREE.Vector3());
    if (p.y < -2) return; // don't chase the robot into the abyss
    const next = this.followLast.clone().lerp(p, 1 - Math.pow(1 - 0.12, dt * 60));
    const d = next.clone().sub(this.followLast);
    this.followLast.copy(next);
    this.camera.position.add(d);
    this.controls.target.add(d);
  }

  private resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(this.q.pixelRatio);
    this.composer.setSize(w, h);
    const before = this.camera.aspect;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.keepFramed && Math.abs(before - this.camera.aspect) > 1e-3) this.keepFraming(before);
  }

  /** After the aspect ratio changed: scale the camera distance so the level is framed as before. */
  private keepFraming(oldAspect: number): void {
    const r = this.fitDistance(this.camera.aspect) / this.fitDistance(oldAspect);
    const c = this.controls;
    c.minDistance *= r;
    c.maxDistance *= r;
    const off = this.camera.position.clone().sub(c.target);
    this.camera.position.copy(c.target).addScaledVector(off, r);
    if (this.zoomGoal) this.zoomGoal *= r;
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near *= r;
      this.scene.fog.far *= r;
    }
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
    this.updateFollow(dt);
    this.updateCamera(dt);
    this.snow.update(dt, now);
    if (this.q.fxaa && !this.aaOff) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  };
}
