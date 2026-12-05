import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Dir } from '../world/world';
import { Animator, easeIn, easeOut, easeOutBack, lerp, linear } from './anim';
import { merge, part, vertexColorMaterial } from './geo';

// The cartoon robot: teal chassis on treads, cream head with a screen face, glowing eyes,
// a wobbly antenna and a Santa hat. Built from a handful of merged primitives (~15 draw calls).

const C = {
  teal: '#3fa7a0',
  tealDark: '#2d7f7a',
  cream: '#f1e6cf',
  screen: '#1d2733',
  tread: '#3a3f4a',
  metal: '#b9c0c9',
  orange: '#f0a23a',
  red: '#d8262e',
  white: '#f7f7f2',
};

const glow = (color: string) => new THREE.MeshBasicMaterial({ color });

function rbox(w: number, h: number, d: number, r: number, color: string, x = 0, y = 0, z = 0) {
  const g = new RoundedBoxGeometry(w, h, d, 2, r);
  g.translate(x, y, z);
  return part(g, color);
}

function box(w: number, h: number, d: number, color: string, x = 0, y = 0, z = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return part(g, color);
}

/** Idle time before the robot dozes off. */
const SLEEP_AFTER = 25_000;

function zTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  g.font = 'bold 28px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 5;
  g.strokeStyle = '#1c2550';
  g.strokeText('Z', 16, 17);
  g.fillStyle = '#e8f4ff';
  g.fillText('Z', 16, 17);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const dirToRotation = (d: Dir) => (-d * Math.PI) / 2;

export class Robot {
  readonly root = new THREE.Group(); // positioned on the tile, rotated to face
  private readonly body = new THREE.Group(); // bob / squash / lean
  private readonly head = new THREE.Group();
  private readonly antenna = new THREE.Group();
  private readonly armL = new THREE.Group();
  private readonly armR = new THREE.Group();
  private readonly eyes: THREE.Mesh[] = [];
  private readonly mouth: THREE.Mesh;
  private readonly wheels: THREE.Mesh[] = [];
  private readonly shadow: THREE.Mesh;
  /** Carried items are parented here, in front of the hands. */
  readonly holder = new THREE.Group();

  /**
   * The robot's own lamp: a cool light that pulses gently. It lives in the scene, not in the
   * robot, and follows it every frame: hiding a light would change the scene's light count,
   * which makes three.js recompile every lit shader (a visible stutter). It fades instead.
   */
  readonly lamp = new THREE.PointLight('#cfeeff', 3.2, 4.5, 1.3);
  private readonly lampOffset = new THREE.Vector3(0, 1.05, -0.15);
  private lampFade = 1;

  private nextBlink = 2000;
  private eyeSquint = 1; // multiplied into eye scale (blink, happy, ouch)
  private moving = false;

  // Mood. Targets are set by events; the face eases towards them every frame.
  private sad = false;
  private happyUntil = 0;
  private lastActive = performance.now();
  private readonly face = { smile: 0, droop: 0, sleep: 0 };
  private lastFrame = 0;
  private readonly zzz: THREE.Sprite[] = [];

  constructor(
    private readonly anim: Animator,
    shadowTex: THREE.Texture,
  ) {
    this.root.add(this.body);

    // Chassis: treads, body, belly panel, neck.
    const chassis = new THREE.Mesh(
      merge([
        rbox(0.12, 0.15, 0.44, 0.04, C.tread, -0.2, 0.075, 0),
        rbox(0.12, 0.15, 0.44, 0.04, C.tread, 0.2, 0.075, 0),
        rbox(0.36, 0.27, 0.3, 0.06, C.teal, 0, 0.275, 0),
        box(0.38, 0.04, 0.32, C.tealDark, 0, 0.16, 0),
        rbox(0.17, 0.1, 0.03, 0.01, C.orange, 0, 0.29, -0.15),
        box(0.035, 0.035, 0.02, C.red, -0.04, 0.29, -0.167),
        box(0.035, 0.035, 0.02, '#3cc46a', 0.02, 0.29, -0.167),
        part(new THREE.CylinderGeometry(0.05, 0.06, 0.08, 8).translate(0, 0.44, 0), C.metal),
      ]),
      vertexColorMaterial,
    );
    this.body.add(chassis);

    // Wheel hubs on the outside of the treads; they spin while driving.
    const wheelGeo = part(new THREE.CylinderGeometry(0.045, 0.045, 0.02, 6).rotateZ(Math.PI / 2), C.metal);
    for (const x of [-0.265, 0.265])
      for (const z of [-0.14, 0, 0.14]) {
        const w = new THREE.Mesh(wheelGeo, vertexColorMaterial);
        w.position.set(x, 0.075, z);
        this.wheels.push(w);
        this.body.add(w);
      }

    // Head.
    this.head.position.set(0, 0.47, 0);
    this.body.add(this.head);
    const hat = merge([
      part(new THREE.ConeGeometry(0.15, 0.28, 8).translate(0, 0.14, 0), C.red),
      part(new THREE.TorusGeometry(0.145, 0.035, 5, 10).rotateX(Math.PI / 2), C.white),
      part(new THREE.IcosahedronGeometry(0.045, 0).translate(0, 0.29, 0), C.white),
    ])
      .rotateZ(-0.45)
      .translate(0.07, 0.31, 0.02);
    this.head.add(
      new THREE.Mesh(
        merge([
          rbox(0.44, 0.31, 0.34, 0.07, C.cream, 0, 0.155, 0),
          rbox(0.35, 0.21, 0.03, 0.03, C.screen, 0, 0.155, -0.163),
          part(new THREE.CylinderGeometry(0.045, 0.045, 0.05, 8).rotateZ(Math.PI / 2).translate(-0.235, 0.155, 0), C.orange),
          part(new THREE.CylinderGeometry(0.045, 0.045, 0.05, 8).rotateZ(Math.PI / 2).translate(0.235, 0.155, 0), C.orange),
          hat,
        ]),
        vertexColorMaterial,
      ),
    );
    const eyeGeo = new THREE.SphereGeometry(0.042, 8, 6);
    const eyeMat = glow('#8ff6ff');
    for (const x of [-0.075, 0.075]) {
      const e = new THREE.Mesh(eyeGeo, eyeMat);
      e.position.set(x, 0.175, -0.178);
      e.scale.set(1, 1.3, 0.35);
      this.eyes.push(e);
      this.head.add(e);
    }
    // Double-sided, because a negative y scale turns the smile into a frown.
    const mouthMat = eyeMat.clone();
    mouthMat.side = THREE.DoubleSide;
    this.mouth = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.009, 4, 8, Math.PI).rotateZ(Math.PI), mouthMat);
    this.mouth.position.set(0, 0.105, -0.178);
    this.head.add(this.mouth);

    // Antenna (wobbles) with a glowing ball.
    this.antenna.position.set(-0.11, 0.3, 0);
    this.antenna.add(new THREE.Mesh(part(new THREE.CylinderGeometry(0.012, 0.012, 0.14, 5).translate(0, 0.07, 0), C.metal), vertexColorMaterial));
    const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(0.038, 1), glow('#ff5a5a'));
    ball.position.y = 0.16;
    this.antenna.add(ball);
    this.head.add(this.antenna);

    // Arms hang from the shoulders; rotating x > 0 swings them forward.
    const armGeo = merge([
      part(new THREE.CylinderGeometry(0.028, 0.028, 0.17, 6).translate(0, -0.085, 0), C.metal),
      part(new THREE.IcosahedronGeometry(0.048, 0).translate(0, -0.19, 0), C.orange),
    ]);
    for (const [arm, x] of [
      [this.armL, -0.215],
      [this.armR, 0.215],
    ] as const) {
      arm.position.set(x, 0.36, 0);
      arm.rotation.z = x < 0 ? -0.12 : 0.12;
      arm.add(new THREE.Mesh(armGeo, vertexColorMaterial));
      this.body.add(arm);
    }
    this.holder.position.set(0, 0.17, -0.3);
    this.body.add(this.holder);

    // Fake blob shadow: no shadow maps on old GPUs.
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.75, 0.75).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }),
    );
    this.shadow.position.y = 0.01;
    this.root.add(this.shadow);


    // "Zzz" when it falls asleep.
    const zTex = zTexture();
    for (let i = 0; i < 3; i++) {
      const z = new THREE.Sprite(new THREE.SpriteMaterial({ map: zTex, transparent: true, depthWrite: false, fog: false }));
      z.visible = false;
      this.zzz.push(z);
      this.root.add(z);
    }
  }

  /** Something happened: wake up. */
  private poke(): void {
    this.lastActive = performance.now();
  }

  /** After a mistake: droopy antenna, sad eyes and a frown, until the next reset. */
  setSad(): void {
    this.sad = true;
    this.poke();
  }

  private beHappy(ms = 1600): void {
    this.happyUntil = performance.now() + ms;
    this.poke();
  }

  place(pos: THREE.Vector3, dir: Dir): void {
    this.root.position.copy(pos);
    this.root.rotation.set(0, dirToRotation(dir), 0);
    this.root.scale.setScalar(1);
    this.root.visible = true;
    this.body.position.set(0, 0, 0);
    this.body.rotation.set(0, 0, 0);
    this.body.scale.setScalar(1);
    this.shadow.visible = true;
    this.setArms(0);
    this.eyeSquint = 1;
    this.sad = false;
    this.happyUntil = 0;
    this.poke();
  }

  /** Called every frame: idle bob, antenna wobble, blinking. */
  update(now: number): void {
    const t = now / 1000;
    if (!this.moving) this.body.position.y = Math.sin(t * 2.2) * 0.008;
    this.antenna.rotation.z = Math.sin(t * 3.1) * 0.12;
    this.lamp.intensity = 3.2 * (1 + 0.1 * Math.sin(t * 2.4) + 0.04 * Math.sin(t * 5.3));
    this.antenna.rotation.x = Math.sin(t * 2.3) * 0.08;
    let blink = 1;
    if (now > this.nextBlink) {
      const k = (now - this.nextBlink) / 140;
      if (k < 1) blink = Math.abs(1 - 2 * k) * 0.9 + 0.1;
      else this.nextBlink = now + 2500 + Math.random() * 3000;
    }
    this.updateFace(now, t, blink);
  }

  private updateFace(now: number, t: number, blink: number): void {
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    const asleep = now - this.lastActive > SLEEP_AFTER && this.root.visible;
    const target = {
      smile: now < this.happyUntil ? 1 : this.sad ? -1 : 0,
      droop: this.sad ? 1 : 0,
      sleep: asleep ? 1 : 0,
    };
    const f = this.face;
    const ease = (cur: number, to: number, rate: number) => cur + (to - cur) * Math.min(1, dt * rate);
    f.smile = ease(f.smile, target.smile, 8);
    f.droop = ease(f.droop, target.droop, 4);
    f.sleep = ease(f.sleep, target.sleep, asleep ? 1.2 : 8); // dozes off slowly, wakes up quickly

    // Eyes: happy arches, sad half-closed, closed when asleep.
    const happy = Math.max(0, f.smile);
    const open = 1.3 * blink * this.eyeSquint * (1 - 0.45 * happy) * (1 - 0.4 * f.droop) * (1 - 0.88 * f.sleep);
    for (const e of this.eyes) {
      e.scale.y = open;
      e.position.y = 0.175 - 0.015 * f.droop;
    }
    // Mouth: big smile, flat, frown; a small "o" while asleep.
    const sy = f.smile >= 0 ? 0.75 + 0.55 * f.smile : 0.75 + 1.5 * f.smile;
    this.mouth.scale.set(1 + 0.3 * happy - 0.35 * f.sleep, sy * (1 - f.sleep) + 0.6 * f.sleep, 1);
    // Antenna droops to the side when sad and sags while asleep; head hangs and nods.
    this.antenna.rotation.z += f.droop * 1.25 + f.sleep * 0.5;
    this.antenna.rotation.x += f.droop * 0.3;
    this.head.rotation.x = -(0.14 * f.droop + f.sleep * (0.22 + 0.06 * Math.sin(t * 1.3)));
    // The lamp follows the robot and dims with it (beaming away, falling).
    const shown = this.root.visible ? Math.min(1, this.root.scale.x) : 0;
    this.lampFade = ease(this.lampFade, shown, 12);
    this.root.updateMatrixWorld();
    this.lamp.position.copy(this.lampOffset).applyMatrix4(this.root.matrixWorld);
    this.lamp.intensity *= (1 - 0.45 * f.sleep) * this.lampFade;

    // Zzz rising from the head, one after the other.
    this.zzz.forEach((z, i) => {
      const k = (t * 0.35 + i / 3) % 1;
      z.visible = f.sleep > 0.5;
      z.position.set(0.18 + 0.12 * k + 0.03 * Math.sin(t * 2 + i), 0.95 + 0.55 * k, 0);
      z.scale.setScalar((0.1 + 0.14 * k) * f.sleep);
      z.material.opacity = Math.sin(k * Math.PI) * f.sleep;
    });
  }

  private setArms(k: number, up = false): void {
    // k: 0 = rest, 1 = reach forward (or up when `up`)
    const angle = up ? -2.6 * k : 1.25 * k;
    this.armL.rotation.x = this.armR.rotation.x = angle;
  }

  private spinWheels(dist: number): void {
    for (const w of this.wheels) w.rotation.x = -dist / 0.045;
  }

  async driveTo(target: THREE.Vector3, ms = 450): Promise<void> {
    this.poke();
    const from = this.root.position.clone();
    const climb = target.y - from.y;
    this.moving = true;
    await this.anim.tween(ms, (k) => {
      this.root.position.lerpVectors(from, target, k);
      if (Math.abs(climb) > 0.01) {
        // hop up or down a block, with a little squash
        this.root.position.y += Math.sin(Math.PI * k) * 0.3;
        this.body.scale.y = 1 - Math.sin(Math.PI * k) * 0.08;
      } else {
        this.body.position.y = Math.abs(Math.sin(k * Math.PI * 2)) * 0.015;
      }
      this.spinWheels(k);
    });
    this.body.scale.y = 1;
    this.moving = false;
  }

  async turnTo(dir: Dir, ms = 300): Promise<void> {
    this.poke();
    const from = this.root.rotation.y;
    let to = dirToRotation(dir);
    while (to - from > Math.PI) to -= Math.PI * 2;
    while (to - from < -Math.PI) to += Math.PI * 2;
    await this.anim.tween(ms, (k) => {
      this.root.rotation.y = lerp(from, to, k);
      this.spinWheels(k * 0.3);
    });
  }

  /** Bump against a wall: lurch forward, squint, shake head. */
  async bump(ms = 500): Promise<void> {
    this.poke();
    this.eyeSquint = 0.35;
    await this.anim.tween(ms * 0.3, (k) => (this.body.position.z = -0.12 * k), easeIn);
    await this.anim.tween(ms * 0.7, (k) => {
      this.body.position.z = -0.12 * (1 - k);
      this.head.rotation.y = Math.sin(k * Math.PI * 4) * 0.25 * (1 - k);
    });
    this.eyeSquint = 1;
  }

  /** Reach down and take `item` from where it is into the hands. */
  async pick(item: THREE.Object3D, ms = 600): Promise<void> {
    this.beHappy(ms + 1400);
    const start = new THREE.Vector3();
    item.getWorldPosition(start);
    await this.anim.tween(ms * 0.4, (k) => {
      this.setArms(k);
      this.body.rotation.x = -0.25 * k;
    });
    this.holder.attach(item); // keeps world transform
    const from = item.position.clone();
    const fromScale = item.scale.x;
    await this.anim.tween(ms * 0.6, (k) => {
      item.position.lerpVectors(from, new THREE.Vector3(0, 0, 0), k);
      item.scale.setScalar(lerp(fromScale, 0.7, k));
      this.setArms(1 - k * 0.5);
      this.body.rotation.x = -0.25 * (1 - k);
    });
  }

  /** Put the held `item` down at world position `target`, re-parenting it to `parent`. */
  async drop(item: THREE.Object3D, parent: THREE.Object3D, target: THREE.Vector3, restScale = 1, ms = 600): Promise<void> {
    this.poke();
    parent.attach(item);
    const from = item.position.clone();
    const local = parent.worldToLocal(target.clone());
    const fromScale = item.scale.x;
    await this.anim.tween(ms, (k) => {
      item.position.lerpVectors(from, local, k);
      item.scale.setScalar(lerp(fromScale, restScale, k));
      this.setArms(0.5 + Math.sin(k * Math.PI) * 0.5 - k * 0.5);
      this.body.rotation.x = -0.25 * Math.sin(k * Math.PI);
    });
    this.setArms(0);
  }

  /** Drive off the edge and tumble into the depths. */
  async fall(edge: THREE.Vector3): Promise<void> {
    this.eyeSquint = 1.25;
    await this.driveTo(edge, 400);
    this.shadow.visible = false;
    const y0 = this.root.position.y;
    await this.anim.tween(
      1300,
      (k) => {
        this.root.position.y = y0 - k * k * 9;
        this.body.rotation.x = -k * 4;
        this.body.rotation.z = k * 1.5;
        this.root.scale.setScalar(1 - k * 0.6);
        this.setArms(Math.min(1, k * 3), true);
      },
      linear,
    );
    this.root.visible = false;
  }

  /** Beam in at a spot (after a reset). */
  async appear(pos: THREE.Vector3, dir: Dir): Promise<void> {
    this.place(pos, dir);
    this.root.scale.set(0.01, 2.6, 0.01); // no full-size frame before the tween starts
    // The mirror image of vanish(): thin and tall, then pops into shape.
    await this.anim.tween(450, (k) => {
      const w = Math.max(0.01, easeOutBack(k));
      this.root.scale.set(w, 1 + (1 - k) * 1.6, w);
    }, linear);
    this.root.scale.setScalar(1);
  }

  /** Beam away: stretch up thin and shrink to nothing. */
  async vanish(): Promise<void> {
    this.poke();
    await this.anim.tween(
      380,
      (k) => {
        this.root.scale.set(1 - k, 1 + k * 1.6, 1 - k).max(new THREE.Vector3(0.01, 0.01, 0.01));
        this.root.rotation.y += 0.25 * k;
      },
      easeIn,
    );
    this.root.visible = false;
  }

  /** Happy dance: hop, spin, arms up, smiling eyes. */
  async cheer(): Promise<void> {
    const rot = this.root.rotation.y;
    this.sad = false;
    this.beHappy(2500);
    await this.anim.tween(900, (k) => {
      this.body.position.y = Math.abs(Math.sin(k * Math.PI * 2)) * 0.25;
      this.root.rotation.y = rot + k * Math.PI * 2;
      this.setArms(Math.sin(k * Math.PI), true);
    });
    this.root.rotation.y = rot;
    await this.anim.tween(200, (k) => (this.body.position.y = 0.0 * k), easeOut);
  }

  /** "No": shake the head with squinting eyes (nothing to pick up, empty bag, ...). */
  async headShake(ms = 600): Promise<void> {
    this.poke();
    this.eyeSquint = 0.5;
    await this.anim.tween(ms, (k) => (this.head.rotation.y = Math.sin(k * Math.PI * 4) * 0.35 * (1 - k)), linear);
    this.eyeSquint = 1;
  }

  /** Reach forward with both arms while `during` runs (building or removing a crate in front). */
  async work(during: (k: number) => void, ms = 650): Promise<void> {
    this.poke();
    await this.anim.tween(ms, (k) => {
      const reach = Math.sin(Math.min(1, k * 1.3) * Math.PI);
      this.setArms(reach * 0.9);
      this.body.rotation.x = -0.15 * reach;
      during(k);
    });
    this.setArms(0);
    this.body.rotation.x = 0;
  }

  /** Stop all ongoing poses (for resets). */
  relax(): void {
    this.setArms(0);
    this.body.rotation.set(0, 0, 0);
    this.head.rotation.set(0, 0, 0);
    this.moving = false;
  }
}
