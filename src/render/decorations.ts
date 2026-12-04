import * as THREE from 'three';
import { type World } from '../world/world';
import { merge, part, vertexColorMaterial } from './geo';
import { snowSurface } from './snowcaps';
import { rng } from './textures';
import type { TorchSpot } from './torches';

/*
 * Small glowing decorations that need no real lights: strings of blinking fairy lights spiraling
 * around the Christmas trees, and candle lanterns standing in the snow on top of walls.
 * Bulbs and candle glass are unlit instanced meshes whose instance colors change per frame;
 * soft halos are one additive Points object each.
 */

const BULB_COLORS = ['#ff4040', '#ffd23c', '#4f8bff', '#46e07a', '#ff7ad9'].map((c) => new THREE.Color(c));
const LIGHTS_PER_TREE = 16;

/** Tree layers as in treeGeometry(): skirt radius r at height y, cone height h. */
const TREE_LAYERS = [
  { r: 0.46, h: 0.55, y: 0.25 },
  { r: 0.36, h: 0.5, y: 0.55 },
  { r: 0.25, h: 0.45, y: 0.85 },
];

/** Outer radius of the tree at height y (the widest layer there). */
function treeRadius(y: number): number {
  let r = 0;
  for (const l of TREE_LAYERS) if (y >= l.y && y <= l.y + l.h) r = Math.max(r, l.r * (1 - (y - l.y) / l.h));
  return r;
}

export class TreeLights {
  readonly group = new THREE.Group();
  private readonly bulbs: THREE.InstancedMesh;
  private readonly halos: THREE.Points;
  private readonly base: THREE.Color[] = [];
  private readonly phase: number[] = [];
  private readonly c = new THREE.Color();

  /** `trees`: the instance matrices of the trees (position, random turn and scale). */
  constructor(trees: THREE.Matrix4[], flake: THREE.Texture) {
    const n = trees.length * LIGHTS_PER_TREE;
    this.bulbs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.028, 0), new THREE.MeshBasicMaterial(), n);
    const halo = new Float32Array(n * 3);
    const r = rng(5);
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    let k = 0;
    for (const tm of trees)
      for (let i = 0; i < LIGHTS_PER_TREE; i++, k++) {
        // A spiral from the bottom skirt up to below the star, two and a half turns.
        const f = i / (LIGHTS_PER_TREE - 1);
        const y = 0.32 + f * 0.88;
        const a = f * Math.PI * 5 + r() * 0.3;
        const rad = treeRadius(y) * 0.92 + 0.025;
        p.set(Math.cos(a) * rad, y, Math.sin(a) * rad).applyMatrix4(tm);
        this.bulbs.setMatrixAt(k, m.makeTranslation(p.x, p.y, p.z));
        halo.set([p.x, p.y, p.z], k * 3);
        this.base.push(BULB_COLORS[k % BULB_COLORS.length]);
        // Neighbouring bulbs blink in groups, like a real chain with a few circuits.
        this.phase.push((k % 3) * 2.1 + r() * 0.6);
      }
    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', new THREE.BufferAttribute(halo, 3));
    hg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.halos = new THREE.Points(
      hg,
      new THREE.PointsMaterial({
        size: 0.32,
        map: flake,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.group.add(this.bulbs, this.halos);
    this.update(0);
  }

  update(now: number): void {
    const t = now / 1000;
    const hc = this.halos.geometry.attributes.color as THREE.BufferAttribute;
    for (let i = 0; i < this.base.length; i++) {
      // Soft blinking: mostly on, fading down now and then.
      const s = Math.sin(t * 1.6 + this.phase[i]);
      const on = 0.35 + 0.65 * Math.min(1, Math.max(0, s * 1.8 + 0.6));
      this.bulbs.setColorAt(i, this.c.copy(this.base[i]).multiplyScalar(0.45 + 0.75 * on));
      this.c.copy(this.base[i]).multiplyScalar(0.55 * on);
      hc.setXYZ(i, this.c.r, this.c.g, this.c.b);
    }
    if (this.bulbs.instanceColor) this.bulbs.instanceColor.needsUpdate = true;
    hc.needsUpdate = true;
  }

  dispose(): void {
    this.bulbs.geometry.dispose();
    (this.bulbs.material as THREE.Material).dispose();
    this.halos.geometry.dispose();
    (this.halos.material as THREE.Material).dispose();
  }
}

// ---- Lanterns ----

const MAX_LANTERNS = 6;
const LANTERN_SPACING = 3.5;

/** Wall tops visible from the floor, away from torches, spread out (deterministic per level). */
export function placeLanterns(world: World, torches: TorchSpot[], seed = 23): { x: number; y: number }[] {
  const isWall = (x: number, y: number) => world.inBounds(x, y) && world.tiles[y][x].kind === 'wand';
  const cand: { x: number; y: number }[] = [];
  for (let y = 0; y < world.height; y++)
    for (let x = 0; x < world.width; x++) {
      if (!isWall(x, y)) continue;
      const nextToFloor = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].some(([dx, dy]) => world.inBounds(x + dx, y + dy) && !isWall(x + dx, y + dy) && world.tiles[y + dy][x + dx].kind !== 'abgrund');
      if (nextToFloor) cand.push({ x, y });
    }
  const r = rng(seed + world.width * 17 + world.height * 5);
  for (let i = cand.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [cand[i], cand[j]] = [cand[j], cand[i]];
  }
  const chosen: { x: number; y: number }[] = [];
  for (const c of cand) {
    if (chosen.length >= MAX_LANTERNS) break;
    const farFromTorches = torches.every((t) => Math.hypot(t.x - c.x, t.y - c.y) >= 2);
    if (farFromTorches && chosen.every((o) => Math.hypot(o.x - c.x, o.y - c.y) >= LANTERN_SPACING)) chosen.push(c);
  }
  return chosen;
}

function lanternFrame(): THREE.BufferGeometry {
  const iron = '#2f2b33';
  const parts = [
    part(new THREE.BoxGeometry(0.17, 0.035, 0.17).translate(0, 0.0175, 0), iron),
    part(new THREE.ConeGeometry(0.13, 0.08, 4).rotateY(Math.PI / 4).translate(0, 0.255, 0), iron),
    part(new THREE.TorusGeometry(0.03, 0.008, 4, 8).translate(0, 0.31, 0), iron),
  ];
  for (const [x, z] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ])
    parts.push(part(new THREE.BoxGeometry(0.018, 0.18, 0.018).translate(x * 0.072, 0.125, z * 0.072), iron));
  return merge(parts);
}

export class Lanterns {
  readonly group = new THREE.Group();
  private readonly cores: THREE.InstancedMesh;
  private readonly glows: THREE.Sprite[] = [];
  private readonly phase: number[] = [];
  private readonly c = new THREE.Color();
  private readonly warm = new THREE.Color('#ffc35a');

  constructor(world: World, spots: { x: number; y: number }[], tilePos: (x: number, y: number, h: number) => THREE.Vector3, wallH: number, flake: THREE.Texture) {
    const frames = new THREE.InstancedMesh(lanternFrame(), vertexColorMaterial, spots.length);
    // Glowing glass with a candle inside: one unlit box, its color flickers.
    this.cores = new THREE.InstancedMesh(new THREE.BoxGeometry(0.13, 0.17, 0.13).translate(0, 0.12, 0), new THREE.MeshBasicMaterial(), spots.length);
    const r = rng(spots.length + 3);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    spots.forEach((s, i) => {
      // Somewhere on the tile, sunk a little into the snow.
      const u = 0.3 + r() * 0.4;
      const v = 0.3 + r() * 0.4;
      const snow = Math.max(0, snowSurface(world, s.x, s.y, u, v));
      const p = tilePos(s.x, s.y, 0).add(new THREE.Vector3(u - 0.5, wallH + snow * 0.6, v - 0.5));
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI);
      m.compose(p, q, new THREE.Vector3(1, 1, 1));
      frames.setMatrixAt(i, m);
      this.cores.setMatrixAt(i, m);
      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: flake, color: '#ffae45', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
      );
      glow.position.copy(p).add(new THREE.Vector3(0, 0.13, 0));
      this.glows.push(glow);
      this.group.add(glow);
      this.phase.push(r() * 10);
    });
    this.group.add(frames, this.cores);
    this.update(0);
  }

  update(now: number): void {
    const t = now / 1000;
    this.glows.forEach((g, i) => {
      const p = this.phase[i];
      const f = 0.82 + 0.1 * Math.sin(t * 4.3 + p) + 0.08 * Math.sin(t * 13.1 + p * 3.7);
      this.cores.setColorAt(i, this.c.copy(this.warm).multiplyScalar(0.75 + 0.35 * f));
      g.scale.setScalar(0.55 + 0.2 * f);
      g.material.opacity = 0.45 + 0.35 * f;
    });
    if (this.cores.instanceColor) this.cores.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    for (const g of this.glows) g.material.dispose();
    this.cores.geometry.dispose();
    (this.cores.material as THREE.Material).dispose();
  }
}
