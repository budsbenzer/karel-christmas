import * as THREE from 'three';
import { DX, DY, type Dir, type World } from '../world/world';
import { merge, part, vertexColorMaterial } from './geo';
import { rng } from './textures';

/*
 * Wall torches: a wooden handle on an iron bracket, a flickering flame (unlit, so it always
 * glows), an additive glow sprite, and optionally a real orange point light. Real lights cost
 * per-pixel work on every surface, so only the first `budget` torches get one (quality preset).
 */

const MIN_SPACING = 3.2; // tiles between torches
const MAX_TORCHES = 12;

export interface TorchSpot {
  x: number;
  y: number;
  /** Direction from the wall tile towards the floor tile it lights. */
  dir: Dir;
}

/** Pick wall faces next to walkable floor, spread out evenly (deterministic per level). */
export function placeTorches(world: World, seed = 11): TorchSpot[] {
  const candidates: TorchSpot[] = [];
  for (let y = 0; y < world.height; y++)
    for (let x = 0; x < world.width; x++) {
      if (world.tiles[y][x].kind !== 'wand') continue;
      for (const dir of [0, 1, 2, 3] as Dir[]) {
        const nx = x + DX[dir];
        const ny = y + DY[dir];
        if (world.inBounds(nx, ny) && world.tiles[ny][nx].kind === 'boden') candidates.push({ x, y, dir });
      }
    }
  // Shuffle deterministically, then greedily keep spots far enough from the ones already chosen.
  const r = rng(seed + world.width * 31 + world.height);
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  const chosen: TorchSpot[] = [];
  for (const c of candidates) {
    if (chosen.length >= MAX_TORCHES) break;
    if (chosen.every((o) => Math.hypot(o.x - c.x, o.y - c.y) >= MIN_SPACING)) chosen.push(c);
  }
  return chosen;
}

function handleGeometry(): THREE.BufferGeometry {
  // Built pointing up along +y at the origin; tilted outwards when placed.
  return merge([
    part(new THREE.CylinderGeometry(0.035, 0.025, 0.32, 6).translate(0, 0.16, 0), '#6b4428'),
    part(new THREE.CylinderGeometry(0.05, 0.04, 0.07, 6).translate(0, 0.3, 0), '#3d3a40'), // iron cup
    part(new THREE.BoxGeometry(0.06, 0.05, 0.12).translate(0, 0.12, -0.07), '#3d3a40'), // wall bracket
  ]);
}

function flameGeometry(): THREE.BufferGeometry {
  return merge([
    part(new THREE.ConeGeometry(0.06, 0.2, 6).translate(0, 0.1, 0), '#ff8a1f'),
    part(new THREE.ConeGeometry(0.035, 0.13, 6).translate(0, 0.07, 0.004), '#ffe27a'),
  ]);
}

export class Torches {
  readonly group = new THREE.Group();
  private readonly flames: THREE.InstancedMesh;
  private readonly glows: THREE.Sprite[] = [];
  private readonly lights: THREE.PointLight[] = [];
  private readonly flameBase: THREE.Matrix4[] = [];
  private readonly phase: number[] = [];

  constructor(
    spots: TorchSpot[],
    tilePos: (x: number, y: number, h: number) => THREE.Vector3,
    wallH: number,
    glowTex: THREE.Texture,
  ) {
    const handles = new THREE.InstancedMesh(handleGeometry(), vertexColorMaterial, spots.length);
    this.flames = new THREE.InstancedMesh(flameGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true }), spots.length);
    const glowMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: '#ff9a3c',
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    });
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    spots.forEach((s, i) => {
      // On the wall face, a bit below the top, leaning out towards the floor.
      const out = new THREE.Vector3(DX[s.dir], 0, DY[s.dir]);
      const base = tilePos(s.x, s.y, 0).addScaledVector(out, 0.56).setY(wallH * 0.45);
      const yaw = Math.atan2(out.x, out.z);
      q.setFromEuler(new THREE.Euler(0.35, yaw, 0, 'YXZ'));
      m.compose(base, q, new THREE.Vector3(1, 1, 1));
      handles.setMatrixAt(i, m);
      const tip = new THREE.Vector3(0, 0.33, 0).applyQuaternion(q).add(base);
      const fm = new THREE.Matrix4().compose(tip, new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
      this.flameBase.push(fm);
      this.flames.setMatrixAt(i, fm);
      this.phase.push(i * 1.7 + 0.3);

      const glow = new THREE.Sprite(glowMat.clone());
      glow.position.copy(tip).add(new THREE.Vector3(0, 0.08, 0));
      glow.scale.setScalar(0.9);
      this.glows.push(glow);

      const light = new THREE.PointLight('#ff9440', 0, 5.5, 1.3);
      light.position.copy(tip).addScaledVector(out, 0.25).add(new THREE.Vector3(0, 0.15, 0));
      this.lights.push(light);
      this.group.add(glow, light);
    });
    this.group.add(handles, this.flames);
  }

  /** Give real lights to the first `n` torches; the others only glow. Returns the lights in use. */
  setBudget(n: number): number {
    this.lights.forEach((l, i) => (l.visible = i < n));
    return Math.min(n, this.lights.length);
  }

  update(now: number): void {
    const t = now / 1000;
    const m = new THREE.Matrix4();
    const s = new THREE.Vector3();
    this.lights.forEach((light, i) => {
      const p = this.phase[i];
      // Layered sines: a slow sway plus fast irregular flicker.
      const f = 0.82 + 0.1 * Math.sin(t * 3.1 + p) + 0.06 * Math.sin(t * 11.7 + p * 2.3) + 0.04 * Math.sin(t * 23.3 + p * 5.1);
      light.intensity = 4.2 * f;
      s.set(0.9 + 0.15 * f, 0.75 + 0.45 * f, 0.9 + 0.15 * f);
      m.copy(this.flameBase[i]).scale(s);
      this.flames.setMatrixAt(i, m);
      const g = this.glows[i];
      g.scale.setScalar(0.75 + 0.3 * f);
      (g.material as THREE.SpriteMaterial).opacity = 0.55 + 0.35 * f;
    });
    this.flames.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const g of this.glows) g.material.dispose();
    this.flames.material instanceof THREE.Material && this.flames.material.dispose();
  }
}
