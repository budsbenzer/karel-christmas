import * as THREE from 'three';
import type { World } from '../world/world';

/*
 * Snow on the wall tops as one continuous, lumpy surface.
 *
 * A smooth 2D noise field over the whole level decides how much snow lies where. Each wall
 * top gets a small grid mesh whose height follows that field; where the field is low the mesh
 * dips just below the stone, so the visible outline of each snow puddle is the (round,
 * irregular) line where it meets the wall. Because the field is continuous, snow flows across
 * the seam between neighbouring wall blocks. Near edges that drop off (no wall next door)
 * the snow thins out, so it never hangs in the air.
 */

const GRID = 10; // subdivisions per tile edge
const MAX_DEPTH = 0.14; // thickest snow
const SINK = 0.025; // how far below the wall top the mesh dips where there is no snow

/** Hash of integer lattice coordinates → [0, 1). */
function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Snow amount at a point in tile coordinates, roughly 0..1. */
function snowField(x: number, y: number, seed: number): number {
  return valueNoise(x * 1.05, y * 1.05, seed) * 0.78 + valueNoise(x * 2.3 + 17, y * 2.3 + 5, seed + 1) * 0.22;
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const SEED = 7;

const isWallAt = (world: World, x: number, y: number) => world.inBounds(x, y) && world.tiles[y][x].kind === 'wand';

/**
 * Height of the snow surface relative to the wall top, at point (u, v) ∈ [0,1]² of wall tile
 * (tx, ty). Negative where there is no snow. Shared by the mesh and by things standing on walls.
 */
export function snowSurface(world: World, tx: number, ty: number, u: number, v: number, seed = SEED): number {
  const isWall = (x: number, y: number) => isWallAt(world, x, y);
  // Edges and inner corners that drop off: snow fades out towards them.
  const open = { n: !isWall(tx, ty - 1), s: !isWall(tx, ty + 1), w: !isWall(tx - 1, ty), e: !isWall(tx + 1, ty) };
  let d = Infinity;
  if (open.n) d = Math.min(d, v);
  if (open.s) d = Math.min(d, 1 - v);
  if (open.w) d = Math.min(d, u);
  if (open.e) d = Math.min(d, 1 - u);
  if (!open.n && !open.w && !isWall(tx - 1, ty - 1)) d = Math.min(d, Math.hypot(u, v));
  if (!open.n && !open.e && !isWall(tx + 1, ty - 1)) d = Math.min(d, Math.hypot(u - 1, v));
  if (!open.s && !open.w && !isWall(tx - 1, ty + 1)) d = Math.min(d, Math.hypot(u, v - 1));
  if (!open.s && !open.e && !isWall(tx + 1, ty + 1)) d = Math.min(d, Math.hypot(u - 1, v - 1));

  const gx = tx + u;
  const gy = ty + v;
  const s = (snowField(gx, gy, seed) - 0.45) * 1.3; // > 0 means snow
  // Wavy falloff towards open edges, so outlines don't run parallel to the wall edge.
  const wobble = (valueNoise(gx * 4.1 + 3, gy * 4.1 + 11, seed + 3) - 0.5) * 0.22;
  const fade = smoothstep(0.02, 0.26, d + wobble);
  // Gradual mound with small bumps on top, instead of a flat pillow.
  const bumps = 0.7 + 0.6 * valueNoise(gx * 5.3, gy * 5.3, seed + 2);
  const depth = s > 0 ? MAX_DEPTH * (1 - Math.exp(-s * 6)) * bumps : s;
  return Math.max(-SINK, depth * fade - SINK * (1 - fade));
}

export function snowCapGeometry(world: World, origin: THREE.Vector3, top: number, seed = SEED): THREE.BufferGeometry | null {
  const positions: number[] = [];
  const colors: number[] = [];
  const deep = new THREE.Color('#dfe7f1');
  const thin = new THREE.Color('#b4c3d6');
  const c = new THREE.Color();

  for (let ty = 0; ty < world.height; ty++)
    for (let tx = 0; tx < world.width; tx++) {
      if (!isWallAt(world, tx, ty)) continue;
      const height = (i: number, j: number) => snowSurface(world, tx, ty, i / GRID, j / GRID, seed);

      const h: number[][] = [];
      for (let j = 0; j <= GRID; j++) {
        h.push([]);
        for (let i = 0; i <= GRID; i++) h[j].push(height(i, j));
      }

      const px = (i: number) => origin.x + tx - 0.5 + i / GRID;
      const pz = (j: number) => origin.z + ty - 0.5 + j / GRID;
      const tri = (a: [number, number], b: [number, number], d: [number, number]) => {
        const ha = h[a[1]][a[0]];
        const hb = h[b[1]][b[0]];
        const hd = h[d[1]][d[0]];
        if (ha <= 0 && hb <= 0 && hd <= 0) return; // entirely below the stone
        for (const [[i, j], hh] of [
          [a, ha],
          [b, hb],
          [d, hd],
        ] as const) {
          positions.push(px(i), top + hh, pz(j));
          c.lerpColors(thin, deep, Math.min(1, Math.max(0, hh / MAX_DEPTH)));
          colors.push(c.r, c.g, c.b);
        }
      };
      for (let j = 0; j < GRID; j++)
        for (let i = 0; i < GRID; i++) {
          // Alternate the diagonal for a less regular, more organic triangulation.
          if ((i + j) % 2) {
            tri([i, j], [i, j + 1], [i + 1, j]);
            tri([i + 1, j], [i, j + 1], [i + 1, j + 1]);
          } else {
            tri([i, j], [i, j + 1], [i + 1, j + 1]);
            tri([i, j], [i + 1, j + 1], [i + 1, j]);
          }
        }
    }

  if (!positions.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}
