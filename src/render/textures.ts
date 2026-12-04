import * as THREE from 'three';

// Small procedural pixel-art textures (32x32, nearest filtering): cheap on old iGPUs, lofi-RPG look.

const SIZE = 32;

/** Deterministic PRNG so textures look the same on every load. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type RGB = [number, number, number];

function hex(c: string): RGB {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shade([r, g, b]: RGB, f: number): RGB {
  return [r * f, g * f, b * f];
}

class Pixels {
  readonly data: Uint8ClampedArray;
  constructor(readonly w = SIZE, readonly h = SIZE) {
    this.data = new Uint8ClampedArray(w * h * 4);
  }
  set(x: number, y: number, [r, g, b]: RGB) {
    x = ((x % this.w) + this.w) % this.w;
    y = ((y % this.h) + this.h) % this.h;
    const i = (y * this.w + x) * 4;
    this.data[i] = r;
    this.data[i + 1] = g;
    this.data[i + 2] = b;
    this.data[i + 3] = 255;
  }
  rect(x0: number, y0: number, w: number, h: number, c: RGB | ((x: number, y: number) => RGB)) {
    for (let y = y0; y < y0 + h; y++)
      for (let x = x0; x < x0 + w; x++) this.set(x, y, typeof c === 'function' ? c(x, y) : c);
  }
  toTexture(): THREE.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = this.w;
    canvas.height = this.h;
    canvas.getContext('2d')!.putImageData(new ImageData(this.data as never, this.w, this.h), 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestMipmapLinearFilter;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }
}

/** Stone bricks for wall sides. */
function bricks(): THREE.Texture {
  const r = rng(1);
  const p = new Pixels();
  const mortar = hex('#4b4038');
  p.rect(0, 0, SIZE, SIZE, mortar);
  const bases = ['#9a8b7a', '#8c7d6d', '#a39484', '#857565'].map(hex);
  for (let row = 0; row < 4; row++) {
    const off = row % 2 ? 8 : 0;
    for (let col = -1; col < 2; col++) {
      const base = shade(bases[Math.floor(r() * bases.length)], 0.92 + r() * 0.16);
      const x0 = col * 16 + off + 1;
      const y0 = row * 8 + 1;
      p.rect(x0, y0, 15, 7, (x, y) => {
        let f = 0.94 + r() * 0.1;
        if (y === y0) f += 0.12; // top highlight
        if (y === y0 + 6 || x === x0 + 14) f -= 0.12; // bottom/right shadow
        return shade(base, f);
      });
    }
  }
  return p.toTexture();
}

/** Fresh snow, for wall tops and caps. */
function snow(): THREE.Texture {
  const r = rng(2);
  const p = new Pixels();
  p.rect(0, 0, SIZE, SIZE, () => shade(hex('#eef4fb'), 0.95 + r() * 0.07));
  for (let i = 0; i < 18; i++) p.set(Math.floor(r() * SIZE), Math.floor(r() * SIZE), hex('#c9d8ea'));
  return p.toTexture();
}

/** Cobblestone with a bit of snow between the stones, for floor tops. */
function cobble(): THREE.Texture {
  const r = rng(3);
  const p = new Pixels();
  p.rect(0, 0, SIZE, SIZE, (_x, _y) => (r() < 0.12 ? hex('#cfd6de') : hex('#6a6158')));
  const stones = ['#a89c8a', '#a19684', '#ab9f8c', '#9d9280', '#a69a86'].map(hex);
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      const x0 = gx * 8 + (gy % 2 ? 4 : 0) + Math.floor(r() * 2);
      const y0 = gy * 8 + Math.floor(r() * 2);
      const w = 6 + Math.floor(r() * 2);
      const h = 6;
      const base = stones[Math.floor(r() * stones.length)];
      p.rect(x0, y0, w, h, (x, y) => {
        // round the corners a little
        const cx = x === x0 || x === x0 + w - 1;
        const cy = y === y0 || y === y0 + h - 1;
        if (cx && cy) return hex('#6a6158');
        let f = 0.96 + r() * 0.06;
        if (y === y0) f += 0.07;
        if (y === y0 + h - 1) f -= 0.1;
        return shade(base, f);
      });
    }
  }
  return p.toTexture();
}

/** Earth and rock for the sides of the floating island. */
function earth(): THREE.Texture {
  const r = rng(4);
  const p = new Pixels();
  p.rect(0, 0, SIZE, SIZE, (_x, y) => {
    const band = Math.floor(y / 6) % 2 ? 0.92 : 1;
    return shade(hex('#6e4f3a'), band * (0.9 + r() * 0.15));
  });
  for (let i = 0; i < 10; i++) {
    const x = Math.floor(r() * SIZE);
    const y = 6 + Math.floor(r() * 24);
    p.rect(x, y, 2 + Math.floor(r() * 2), 2, shade(hex('#8b8378'), 0.9 + r() * 0.2));
  }
  p.rect(0, 0, SIZE, 2, hex('#e8eef5')); // snow rim along the top edge
  for (let x = 0; x < SIZE; x++) if (r() < 0.4) p.set(x, 2, hex('#e8eef5'));
  return p.toTexture();
}

/** Wooden crate for stackable blocks (h = 16 gives the 2:1 side face). */
function crate(h = SIZE): THREE.Texture {
  const r = rng(5 + h);
  const W = SIZE;
  const p = new Pixels(W, h);
  const plank = hex('#b9803f');
  p.rect(0, 0, W, h, (_x, y) => shade(plank, y % 8 === 7 ? 0.65 : 0.92 + r() * 0.12));
  const frame = hex('#7a4f26');
  p.rect(0, 0, W, 3, frame);
  p.rect(0, h - 3, W, 3, frame);
  p.rect(0, 0, 3, h, frame);
  p.rect(W - 3, 0, 3, h, frame);
  for (let i = 3; i < W - 3; i++) {
    const y = Math.round(3 + ((i - 3) / (W - 7)) * (h - 7));
    p.set(i, y, frame);
    p.set(i, y + 1, frame);
  }
  for (const [x, y] of [
    [1, 1],
    [W - 2, 1],
    [1, h - 2],
    [W - 2, h - 2],
  ])
    p.set(x, y, hex('#d9d2c0')); // nails
  return p.toTexture();
}

/** Soft round blob, used for fake shadows and snowflakes (linear canvas, not pixel art). */
function radial(inner: string, outer: string, size = 64): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

export interface TextureSet {
  bricks: THREE.Texture;
  snow: THREE.Texture;
  cobble: THREE.Texture;
  earth: THREE.Texture;
  crate: THREE.Texture;
  crateSide: THREE.Texture;
  shadow: THREE.Texture;
  flake: THREE.Texture;
}

export function makeTextures(): TextureSet {
  return {
    bricks: bricks(),
    snow: snow(),
    cobble: cobble(),
    earth: earth(),
    crate: crate(),
    crateSide: crate(16),
    shadow: radial('rgba(20,20,40,0.55)', 'rgba(20,20,40,0)'),
    flake: radial('rgba(255,255,255,1)', 'rgba(255,255,255,0)', 32),
  };
}
