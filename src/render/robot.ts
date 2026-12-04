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

  /** The robot's own lamp: a cool light that pulses gently. */
  private readonly lamp = new THREE.PointLight('#cfeeff', 3.2, 4.5, 1.3);

  private nextBlink = 2000;
  private eyeSquint = 1; // multiplied into eye scale (blink, happy, ouch)
  private moving = false;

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
    this.mouth = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.009, 4, 8, Math.PI).rotateZ(Math.PI), eyeMat);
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

    this.lamp.position.set(0, 1.05, -0.15);
    this.root.add(this.lamp);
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
    for (const e of this.eyes) e.scale.y = 1.3 * blink * this.eyeSquint;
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
    await this.anim.tween(500, (k) => this.root.scale.setScalar(Math.max(0.01, k)), easeOutBack);
  }

  /** Happy dance: hop, spin, arms up, smiling eyes. */
  async cheer(): Promise<void> {
    const rot = this.root.rotation.y;
    this.eyeSquint = 0.45;
    await this.anim.tween(900, (k) => {
      this.body.position.y = Math.abs(Math.sin(k * Math.PI * 2)) * 0.25;
      this.root.rotation.y = rot + k * Math.PI * 2;
      this.setArms(Math.sin(k * Math.PI), true);
    });
    this.root.rotation.y = rot;
    await this.anim.tween(200, (k) => (this.body.position.y = 0.0 * k), easeOut);
    this.eyeSquint = 1;
  }

  /** "No": shake the head with squinting eyes (nothing to pick up, empty bag, ...). */
  async headShake(ms = 600): Promise<void> {
    this.eyeSquint = 0.5;
    await this.anim.tween(ms, (k) => (this.head.rotation.y = Math.sin(k * Math.PI * 4) * 0.35 * (1 - k)), linear);
    this.eyeSquint = 1;
  }

  /** Reach forward with both arms while `during` runs (building or removing a crate in front). */
  async work(during: (k: number) => void, ms = 650): Promise<void> {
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
