import * as THREE from 'three';
import type { ItemKind } from '../world/world';
import { merge, part } from './geo';

// Low-poly models built from primitives, merged into one vertex-colored geometry each.

function cylinderBetween(a: THREE.Vector3, b: THREE.Vector3, r: number, color: string, seg = 6) {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r, r, len * 1.08, seg, 1);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  g.applyQuaternion(q);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return part(g, color);
}

function candyCane(): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 5; i++) pts.push(new THREE.Vector3(0, i * 0.065, 0));
  const top = 0.325;
  const rad = 0.07;
  for (let i = 1; i <= 6; i++) {
    const a = (i / 6) * Math.PI;
    pts.push(new THREE.Vector3(rad - Math.cos(a) * rad, top + Math.sin(a) * rad, 0));
  }
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < pts.length - 1; i++)
    parts.push(cylinderBetween(pts[i], pts[i + 1], 0.028, i % 2 ? '#f4f1ea' : '#d8262e'));
  const g = merge(parts);
  g.rotateZ(0.15);
  g.translate(-0.03, 0.02, 0);
  return g;
}

function gingerbread(): THREE.BufferGeometry {
  const brown = '#b0662a';
  const icing = '#fff7ee';
  const disc = (r: number, x: number, y: number, sx = 1, sy = 1) => {
    const g = new THREE.CylinderGeometry(r, r, 0.05, 8);
    g.rotateX(Math.PI / 2);
    g.scale(sx, sy, 1);
    g.translate(x, y, 0);
    return part(g, brown);
  };
  const dot = (x: number, y: number, r = 0.012) => {
    const g = new THREE.IcosahedronGeometry(r, 0);
    g.translate(x, y, 0.028);
    return part(g, icing);
  };
  const g = merge([
    disc(0.075, 0, 0.32), // head
    disc(0.085, 0, 0.18, 1, 1.15), // body
    disc(0.04, -0.1, 0.22, 1.6, 0.8), // arms
    disc(0.04, 0.1, 0.22, 1.6, 0.8),
    disc(0.045, -0.05, 0.06, 0.9, 1.4), // legs
    disc(0.045, 0.05, 0.06, 0.9, 1.4),
    dot(-0.025, 0.335),
    dot(0.025, 0.335),
    dot(0, 0.21),
    dot(0, 0.15),
  ]);
  g.translate(0, 0.015, 0);
  return g;
}

const GIFT_COLORS = ['#c8283a', '#2f8a4e', '#2d63b5', '#8a3fb0'];

function gift(variant: number): THREE.BufferGeometry {
  const box = GIFT_COLORS[variant % GIFT_COLORS.length];
  const ribbon = '#f2c230';
  const s = 0.3;
  const b = new THREE.BoxGeometry(s, s * 0.85, s);
  b.translate(0, (s * 0.85) / 2, 0);
  const r1 = new THREE.BoxGeometry(s + 0.01, s * 0.85 + 0.01, 0.06);
  r1.translate(0, (s * 0.85) / 2, 0);
  const r2 = new THREE.BoxGeometry(0.06, s * 0.85 + 0.01, s + 0.01);
  r2.translate(0, (s * 0.85) / 2, 0);
  const loop = (rot: number) => {
    const t = new THREE.TorusGeometry(0.05, 0.016, 4, 8);
    t.rotateY(rot);
    t.rotateZ(rot > 0 ? 0.6 : -0.6);
    t.translate(rot > 0 ? 0.045 : -0.045, s * 0.85 + 0.04, 0);
    return part(t, ribbon);
  };
  return merge([part(b, box), part(r1, ribbon), part(r2, ribbon), loop(0.3), loop(-0.3)]);
}

const itemGeoCache = new Map<string, THREE.BufferGeometry>();

/** Geometry for an item; `variant` picks e.g. the gift color. */
export function itemGeometry(kind: ItemKind, variant = 0): THREE.BufferGeometry {
  const key = kind === 'geschenk' ? `${kind}-${variant % GIFT_COLORS.length}` : kind;
  let g = itemGeoCache.get(key);
  if (!g) {
    g = kind === 'zuckerstange' ? candyCane() : kind === 'lebkuchen' ? gingerbread() : gift(variant);
    itemGeoCache.set(key, g);
  }
  return g;
}

/** A Christmas tree: `body` is lit normally, `glow` (baubles and star) is drawn unlit so it shines at dusk. */
export function treeGeometry(): { body: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const parts: THREE.BufferGeometry[] = [];
  const glow: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.08, 0.1, 0.3, 6);
  trunk.translate(0, 0.15, 0);
  parts.push(part(trunk, '#6b4428'));
  const layers = [
    { r: 0.46, h: 0.55, y: 0.25, c: '#2e6b3c' },
    { r: 0.36, h: 0.5, y: 0.55, c: '#357a44' },
    { r: 0.25, h: 0.45, y: 0.85, c: '#3d8a4c' },
  ];
  for (const l of layers) {
    const c = new THREE.ConeGeometry(l.r, l.h, 7);
    c.translate(0, l.y + l.h / 2, 0);
    parts.push(part(c, l.c));
    const snowCap = new THREE.ConeGeometry(l.r * 0.45, l.h * 0.25, 7);
    snowCap.translate(0, l.y + l.h - (l.h * 0.25) / 2 + 0.005, 0);
    parts.push(part(snowCap, '#f1f6fb'));
  }
  const baubles = ['#d8262e', '#f2c230', '#2d63b5', '#d8262e', '#f2c230', '#e07ab8'];
  for (let i = 0; i < baubles.length; i++) {
    const a = i * 2.1;
    const y = 0.32 + (i % 3) * 0.3;
    const rr = 0.42 - (i % 3) * 0.11;
    const s = new THREE.IcosahedronGeometry(0.045, 0);
    s.translate(Math.cos(a) * rr * 0.85, y, Math.sin(a) * rr * 0.85);
    glow.push(part(s, baubles[i]));
  }
  const star = starGeometry(0.09, 0.04, 0.03);
  star.translate(0, 1.36, 0);
  glow.push(part(star, '#ffe066'));
  return { body: merge(parts), glow: merge(glow) };
}

export function starGeometry(outer: number, inner: number, depth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    const r = i % 2 ? inner : outer;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth / 2);
  return g;
}

export function snowmanGeometry(): THREE.BufferGeometry {
  const snow = '#f3f7fc';
  const ball = (r: number, y: number) => part(new THREE.IcosahedronGeometry(r, 1).translate(0, y, 0), snow);
  const coal = (x: number, y: number, z: number, r = 0.022) => part(new THREE.IcosahedronGeometry(r, 0).translate(x, y, z), '#2b2a33');
  const nose = new THREE.ConeGeometry(0.03, 0.14, 6).rotateX(Math.PI / 2).translate(0, 0.84, 0.19);
  const brim = new THREE.CylinderGeometry(0.15, 0.15, 0.025, 10).translate(0, 0.98, 0);
  const hat = new THREE.CylinderGeometry(0.1, 0.11, 0.18, 10).translate(0, 1.08, 0);
  const band = new THREE.CylinderGeometry(0.112, 0.112, 0.04, 10).translate(0, 1.02, 0);
  const scarf = new THREE.TorusGeometry(0.14, 0.04, 5, 12).rotateX(Math.PI / 2).translate(0, 0.66, 0);
  const tail = new THREE.BoxGeometry(0.07, 0.18, 0.03).rotateZ(0.2).translate(0.1, 0.56, 0.15);
  const arm = (side: number) => {
    const a = new THREE.Vector3(side * 0.2, 0.5, 0);
    const b = new THREE.Vector3(side * 0.42, 0.68, 0.02);
    const g = new THREE.CylinderGeometry(0.014, 0.014, a.distanceTo(b), 4);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    const mid = a.clone().add(b).multiplyScalar(0.5);
    return part(g.translate(mid.x, mid.y, mid.z), '#6b4428');
  };
  return merge([
    ball(0.3, 0.26),
    ball(0.22, 0.6),
    ball(0.16, 0.85),
    coal(-0.055, 0.89, 0.14),
    coal(0.055, 0.89, 0.14),
    coal(0, 0.62, 0.215),
    coal(0, 0.5, 0.21),
    coal(0, 0.38, 0.27),
    part(nose, '#f0822a'),
    part(brim, '#2b2a33'),
    part(hat, '#2b2a33'),
    part(band, '#c8283a'),
    part(scarf, '#c8283a'),
    part(tail, '#c8283a'),
    arm(-1),
    arm(1),
  ]);
}
