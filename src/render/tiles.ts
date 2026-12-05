import * as THREE from 'three';
import type { ItemKind, World } from '../world/world';
import { vertexColorMaterial } from './geo';
import { Lanterns, TreeLights, placeLanterns } from './decorations';
import { itemGeometry, snowmanGeometry, starGeometry, treeGeometry } from './models';
import { snowCapGeometry } from './snowcaps';
import { placeTorches, Torches } from './torches';
import { rng, type TextureSet } from './textures';

export const FLOOR_DEPTH = 1.2;
export const WALL_H = 0.6;
export const BLOCK_H = 0.5;
export const ITEM_SCALE = 1.35;

/** Item slots on a tile so several items don't overlap. */
const SLOTS: [number, number][] = [
  [0, 0],
  [0.22, 0.2],
  [-0.22, 0.2],
  [0.22, -0.2],
  [-0.22, -0.2],
];

const key = (x: number, y: number) => `${x},${y}`;

/**
 * The static level geometry (instanced: one mesh per tile type) plus the item meshes,
 * which move around as the robot picks them up and drops them.
 */
export class WorldView {
  readonly group = new THREE.Group();
  readonly items = new THREE.Group();
  private readonly itemMeshes = new Map<string, THREE.Mesh[]>();
  private readonly goals: { x: number; y: number; ring: THREE.Mesh; star: THREE.Mesh; light: THREE.PointLight }[] = [];
  private torches: Torches | null = null;
  private treeLights: TreeLights | null = null;
  private lanterns: Lanterns | null = null;
  private giftVariant = 0;

  private torchLightsInUse = 0;
  /** Dark stand-in lights, so that every map of a level has the same number of lights. */
  private readonly padLights: THREE.PointLight[] = [];

  constructor(
    private world: World,
    private readonly tex: TextureSet,
  ) {
    this.group.add(this.items);
    this.build();
  }

  /** World-space position of the top surface of tile (x, y). */
  tilePos(x: number, y: number, h = this.world.heightAt(x, y)): THREE.Vector3 {
    return new THREE.Vector3(x - (this.world.width - 1) / 2, h * BLOCK_H, y - (this.world.height - 1) / 2);
  }

  private build(): void {
    const w = this.world;
    const r = rng(42);
    const floors: THREE.Vector3[] = [];
    const walls: THREE.Vector3[] = [];
    const trees: THREE.Vector3[] = [];
    const snowmen: THREE.Vector3[] = [];
    for (let y = 0; y < w.height; y++)
      for (let x = 0; x < w.width; x++) {
        const t = w.tiles[y][x];
        const p = this.tilePos(x, y, 0);
        if (t.kind === 'abgrund') continue;
        floors.push(p);
        if (t.kind === 'wand') walls.push(p);
        if (t.kind === 'baum') trees.push(p);
        if (t.kind === 'schneemann') snowmen.push(p);
        if (t.goal) this.addGoal(x, y);
      }

    const m = new THREE.Matrix4();
    const tint = new THREE.Color();
    const lambert = (map: THREE.Texture) => new THREE.MeshLambertMaterial({ map });

    // Floor: one tall box per tile so the island has earthy sides.
    const floorGeo = new THREE.BoxGeometry(1, FLOOR_DEPTH, 1).translate(0, -FLOOR_DEPTH / 2, 0);
    const earth = lambert(this.tex.earth);
    const floorMesh = new THREE.InstancedMesh(
      floorGeo,
      [earth, earth, lambert(this.tex.cobble), new THREE.MeshLambertMaterial({ color: '#3b2c22' }), earth, earth],
      floors.length,
    );
    floors.forEach((p, i) => {
      floorMesh.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z));
      floorMesh.setColorAt(i, tint.setScalar(0.88 + r() * 0.14));
    });
    this.group.add(floorMesh);

    // Walls, with a continuous lumpy snow surface on top (see snowcaps.ts).
    if (walls.length) {
      const bricks = lambert(this.tex.bricks);
      const wallMesh = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, WALL_H, 1).translate(0, WALL_H / 2, 0),
        [bricks, bricks, lambert(this.tex.cobble), bricks, bricks, bricks],
        walls.length,
      );
      walls.forEach((p, i) => {
        wallMesh.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z));
        wallMesh.setColorAt(i, tint.setScalar(0.85 + r() * 0.2));
      });
      this.group.add(wallMesh);
      const snow = snowCapGeometry(w, this.tilePos(0, 0, 0), WALL_H);
      if (snow) this.group.add(new THREE.Mesh(snow, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })));
    }

    if (trees.length) {
      const geo = treeGeometry();
      const treeMesh = new THREE.InstancedMesh(geo.body, vertexColorMaterial, trees.length);
      const glowMesh = new THREE.InstancedMesh(geo.glow, new THREE.MeshBasicMaterial({ vertexColors: true }), trees.length);
      const mats: THREE.Matrix4[] = [];
      trees.forEach((p, i) => {
        const s = 0.85 + r() * 0.3;
        m.compose(p, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * 6), new THREE.Vector3(s, s, s));
        treeMesh.setMatrixAt(i, m);
        glowMesh.setMatrixAt(i, m);
        mats.push(m.clone());
      });
      this.group.add(treeMesh, glowMesh);
      this.treeLights = new TreeLights(mats, this.tex.flake);
      this.group.add(this.treeLights.group);
    }

    const spots = placeTorches(w);
    if (spots.length) {
      this.torches = new Torches(spots, (x, y, h) => this.tilePos(x, y, h), WALL_H, this.tex.flake);
      this.group.add(this.torches.group);
    }
    const lanternSpots = placeLanterns(w, spots);
    if (lanternSpots.length) {
      this.lanterns = new Lanterns(w, lanternSpots, (x, y, h) => this.tilePos(x, y, h), WALL_H, this.tex.flake);
      this.group.add(this.lanterns.group);
    }

    if (snowmen.length) {
      const snowmanMesh = new THREE.InstancedMesh(snowmanGeometry(), vertexColorMaterial, snowmen.length);
      snowmen.forEach((p, i) => {
        // Face roughly towards the camera (south), with a little variation.
        snowmanMesh.setMatrixAt(i, m.makeRotationY((r() - 0.5) * 0.8).setPosition(p.x, p.y, p.z));
      });
      this.group.add(snowmanMesh);
    }

    this.syncCrates();

    // Items.
    for (let y = 0; y < w.height; y++)
      for (let x = 0; x < w.width; x++) for (const item of w.tiles[y][x].items) this.putItem(x, y, this.makeItem(item));
  }

  // ---- Crates: one instanced mesh, rebuilt from the world's block counts whenever they change ----

  private crateMesh: THREE.InstancedMesh | null = null;

  private ensureCrateCapacity(n: number): THREE.InstancedMesh {
    if (this.crateMesh && this.crateMesh.instanceMatrix.count >= n) return this.crateMesh;
    if (this.crateMesh) {
      this.group.remove(this.crateMesh);
      this.crateMesh.dispose();
    }
    const top = new THREE.MeshLambertMaterial({ map: this.tex.crate });
    const side = new THREE.MeshLambertMaterial({ map: this.tex.crateSide });
    this.crateMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.96, BLOCK_H, 0.96),
      [side, side, top, top, side, side],
      Math.max(32, n * 2),
    );
    this.group.add(this.crateMesh);
    return this.crateMesh;
  }

  /**
   * Rebuild all crate instances. `anim` lifts/scales one crate (the one at stack position `level`
   * on tile x,y) for build/remove animations; `extra` draws one more crate that is no longer in the world.
   */
  syncCrates(anim?: { x: number; y: number; level: number; dy: number; scale: number; extra?: boolean }): void {
    const w = this.world;
    const slots: { x: number; y: number; level: number }[] = [];
    for (let y = 0; y < w.height; y++)
      for (let x = 0; x < w.width; x++) for (let l = 0; l < w.tiles[y][x].blocks; l++) slots.push({ x, y, level: l });
    if (anim?.extra) slots.push({ x: anim.x, y: anim.y, level: anim.level });
    const mesh = this.ensureCrateCapacity(slots.length);
    const m = new THREE.Matrix4();
    const tint = new THREE.Color();
    slots.forEach((c, i) => {
      const r = rng(c.x * 7919 + c.y * 104729 + c.level * 31);
      const p = this.tilePos(c.x, c.y, 0).setY(c.level * BLOCK_H + BLOCK_H / 2);
      let s = 1;
      if (anim && anim.x === c.x && anim.y === c.y && anim.level === c.level) {
        p.y += anim.dy;
        s = anim.scale;
      }
      m.makeRotationY(Math.floor(r() * 4) * (Math.PI / 2) + (r() - 0.5) * 0.08)
        .scale(new THREE.Vector3(s, s, s))
        .setPosition(p);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, tint.setScalar(0.85 + r() * 0.2));
    });
    mesh.count = slots.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  /** Move the items on a tile to its current surface height (after a crate was added or removed). */
  relayoutItems(x: number, y: number, liftBy = 0): void {
    const list = this.itemMeshes.get(key(x, y)) ?? [];
    list.forEach((mesh, i) => {
      const [ox, oz] = SLOTS[i % SLOTS.length];
      mesh.position.copy(this.tilePos(x, y)).add(new THREE.Vector3(ox, liftBy, oz));
    });
  }

  private addGoal(x: number, y: number): void {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 0.42, 16).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ffe066', transparent: true, opacity: 0.85 }),
    );
    const star = new THREE.Mesh(
      starGeometry(0.2, 0.09, 0.07),
      new THREE.MeshLambertMaterial({ color: '#ffd84a', emissive: '#8a6a00', flatShading: true }),
    );
    const light = new THREE.PointLight('#ffd84a', 2.6, 3.8, 1.4);
    this.goals.push({ x, y, ring, star, light });
    this.group.add(ring, star, light);
  }

  makeItem(kind: ItemKind): THREE.Mesh {
    const mesh = new THREE.Mesh(itemGeometry(kind, this.giftVariant++), vertexColorMaterial);
    mesh.userData.kind = kind;
    mesh.scale.setScalar(ITEM_SCALE);
    mesh.rotation.y = (Math.random() - 0.5) * 0.8;
    return mesh;
  }

  /** Where the next item dropped on (x, y) will go. */
  nextItemPos(x: number, y: number): THREE.Vector3 {
    const n = this.itemMeshes.get(key(x, y))?.length ?? 0;
    const [ox, oz] = SLOTS[n % SLOTS.length];
    return this.tilePos(x, y).add(new THREE.Vector3(ox, 0, oz));
  }

  putItem(x: number, y: number, mesh: THREE.Mesh, animated = false): void {
    if (!animated) {
      this.items.add(mesh);
      mesh.position.copy(this.nextItemPos(x, y));
      mesh.scale.setScalar(ITEM_SCALE);
    }
    const list = this.itemMeshes.get(key(x, y)) ?? [];
    list.push(mesh);
    this.itemMeshes.set(key(x, y), list);
  }

  takeItem(x: number, y: number): THREE.Mesh | undefined {
    return this.itemMeshes.get(key(x, y))?.pop();
  }

  /** How many torches get a real light (quality preset); the rest only glow. */
  setLightBudget(n: number): void {
    this.torchLightsInUse = this.torches?.setBudget(n) ?? 0;
  }

  /** Point lights this view uses (torches within the budget and goal stars), without padding. */
  get lightCount(): number {
    return this.torchLightsInUse + this.goals.length;
  }

  /**
   * Add dark lights up to `total`. three.js compiles shaders for a fixed number of lights;
   * swapping in a map with a different count would recompile everything (a stutter).
   */
  padLightsTo(total: number): void {
    const need = Math.max(0, total - this.lightCount);
    while (this.padLights.length < need) {
      const l = new THREE.PointLight('#000000', 0, 1);
      l.position.set(0, -50, 0);
      this.padLights.push(l);
      this.group.add(l);
    }
    this.padLights.forEach((l, i) => (l.visible = i < need));
  }

  /**
   * Back to the start of the level with a fresh `world` for the same map: items and crates are
   * put back in place, the static geometry stays (rebuilding it takes many milliseconds).
   */
  restart(world: World): void {
    this.world = world;
    for (const m of [...this.items.children]) this.items.remove(m);
    this.itemMeshes.clear();
    this.giftVariant = 0;
    for (let y = 0; y < world.height; y++)
      for (let x = 0; x < world.width; x++) for (const item of world.tiles[y][x].items) this.putItem(x, y, this.makeItem(item));
    this.syncCrates();
  }

  /** Free per-level GPU resources. Shared textures, the vertex-color material and cached item geometries stay. */
  dispose(): void {
    this.torches?.dispose();
    this.treeLights?.dispose();
    this.lanterns?.dispose();
    this.group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) {
        o.geometry.dispose();
        o.dispose();
        for (const m of [o.material].flat()) if (m !== vertexColorMaterial) m.dispose();
      } else if (o instanceof THREE.Mesh && !o.userData.kind) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }

  update(now: number): void {
    // Follow the tile height: the star may sit on crates, or crates may be built under it.
    for (const g of this.goals) {
      const p = this.tilePos(g.x, g.y);
      g.ring.position.set(p.x, p.y + 0.01, p.z);
      g.star.position.set(p.x, p.y + 0.75 + Math.sin(now / 500) * 0.05, p.z);
      g.star.rotation.y = now / 700;
      g.light.position.set(p.x, p.y + 0.6, p.z);
      g.light.intensity = 2.4 + Math.sin(now / 500) * 0.5;
    }
    this.torches?.update(now);
    this.treeLights?.update(now);
    this.lanterns?.update(now);
  }
}
