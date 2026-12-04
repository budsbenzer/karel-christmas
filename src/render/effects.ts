import * as THREE from 'three';

/** Gradient sky dome via vertex colors: one cheap draw call, no textures. */
export function makeSky(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(80, 16, 12);
  // Dusk: deep blue overhead, a last pink-violet glow at the horizon, dark depths below the island.
  const top = new THREE.Color('#1c2550');
  const horizon = new THREE.Color('#8a6f96');
  const bottom = new THREE.Color('#10132b');
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i) / 80; // -1..1
    if (h >= 0) c.lerpColors(horizon, top, Math.pow(h, 0.6));
    else c.lerpColors(horizon, bottom, Math.pow(-h, 0.5));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const sky = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -1;
  return sky;
}

/** Falling snow: a single Points object, positions updated on the CPU. */
export class Snow {
  readonly points: THREE.Points;
  private readonly speed: Float32Array;
  private readonly phase: Float32Array;

  constructor(
    count: number,
    extent: number,
    flake: THREE.Texture,
  ) {
    const pos = new Float32Array(count * 3);
    this.speed = new Float32Array(count);
    this.phase = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * extent;
      pos[i * 3 + 1] = Math.random() * 8 - 1;
      pos[i * 3 + 2] = (Math.random() - 0.5) * extent;
      this.speed[i] = 0.4 + Math.random() * 0.5;
      this.phase[i] = Math.random() * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ size: 0.09, map: flake, transparent: true, depthWrite: false, color: '#ffffff' }),
    );
    this.points.frustumCulled = false;
  }

  update(dt: number, now: number): void {
    if (!this.points.visible) return;
    const attr = this.points.geometry.attributes.position as THREE.BufferAttribute;
    const a = attr.array as Float32Array;
    const t = now / 1000;
    for (let i = 0; i < this.speed.length; i++) {
      let y = a[i * 3 + 1] - this.speed[i] * dt;
      if (y < -1.5) y += 9;
      a[i * 3 + 1] = y;
      a[i * 3] += Math.sin(t + this.phase[i]) * 0.15 * dt;
    }
    attr.needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

/** A short burst of colorful confetti (one Points object, removed when done). */
export class Confetti {
  readonly points: THREE.Points;
  private readonly vel: Float32Array;
  private age = 0;
  static readonly COLORS = ['#c8283a', '#2f8a4e', '#ffd84a', '#2d63b5', '#e07ab8', '#ffffff'];

  constructor(origin: THREE.Vector3, flake: THREE.Texture, count = 160) {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      pos.set([origin.x, origin.y, origin.z], i * 3);
      const a = Math.random() * Math.PI * 2;
      const up = 2.5 + Math.random() * 2.5;
      const out = 0.6 + Math.random() * 1.4;
      this.vel.set([Math.cos(a) * out, up, Math.sin(a) * out], i * 3);
      c.set(Confetti.COLORS[i % Confetti.COLORS.length]);
      col.set([c.r, c.g, c.b], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ size: 0.13, map: flake, vertexColors: true, transparent: true, depthWrite: false }),
    );
    this.points.frustumCulled = false;
  }

  /** Returns false when the burst is over. */
  update(dt: number): boolean {
    this.age += dt;
    const attr = this.points.geometry.attributes.position as THREE.BufferAttribute;
    const p = attr.array as Float32Array;
    for (let i = 0; i < this.vel.length; i += 3) {
      this.vel[i + 1] -= 6 * dt; // gravity
      this.vel[i] *= 0.985; // air drag
      this.vel[i + 2] *= 0.985;
      p[i] += this.vel[i] * dt;
      p[i + 1] += Math.max(this.vel[i + 1], -1.2) * dt; // flutter down slowly
      p[i + 2] += this.vel[i + 2] * dt;
    }
    attr.needsUpdate = true;
    (this.points.material as THREE.PointsMaterial).opacity = Math.min(1, 3.5 - this.age);
    return this.age < 3.5;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

/**
 * Night sky decorations on the inside of the sky dome: a field of stars and a band of northern
 * lights. The camera looks down steeply, so the band runs below the horizon, around the floating
 * island, where it shows behind the level from any orbit angle. The aurora is a vertex-colored
 * ribbon drawn additively (black = invisible); its curtains shimmer by updating colors and heights.
 */
export class NightSky {
  readonly group = new THREE.Group();
  private readonly aurora: THREE.Mesh;
  private readonly cols = 240;
  private readonly rows = [
    { el: -64, a: 0.0 },
    { el: -57, a: 1.0 },
    { el: -44, a: 0.55 },
    { el: -24, a: 0.0 },
  ];
  private readonly green = new THREE.Color('#38f2a0');
  private readonly violet = new THREE.Color('#9b62ff');
  private readonly c = new THREE.Color();

  constructor(flake: THREE.Texture) {
    // Stars.
    const n = 450;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.randomDirection().multiplyScalar(70);
      pos.set([v.x, v.y, v.z], i * 3);
      const b = 0.5 + Math.random() * 0.5;
      const warm = Math.random() < 0.15;
      col.set(warm ? [b, b * 0.9, b * 0.75] : [b * 0.85, b * 0.92, b], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const stars = new THREE.Points(
      sg,
      new THREE.PointsMaterial({
        size: 3,
        sizeAttenuation: false,
        map: flake,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        fog: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    stars.renderOrder = -1;

    // Aurora ribbon: (cols + 1) columns × rows vertices.
    const R = 74;
    const vcount = (this.cols + 1) * this.rows.length;
    const ag = new THREE.BufferGeometry();
    ag.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vcount * 3), 3));
    ag.setAttribute('color', new THREE.BufferAttribute(new Float32Array(vcount * 3), 3));
    const index: number[] = [];
    const nr = this.rows.length;
    for (let i = 0; i < this.cols; i++)
      for (let j = 0; j < nr - 1; j++) {
        const a = i * nr + j;
        const b = (i + 1) * nr + j;
        index.push(a, b, a + 1, b, b + 1, a + 1);
      }
    ag.setIndex(index);
    this.aurora = new THREE.Mesh(
      ag,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        fog: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.aurora.userData.R = R;
    this.aurora.renderOrder = -1;
    this.aurora.frustumCulled = false;
    this.group.add(stars, this.aurora);
    this.update(0);
  }

  update(now: number): void {
    const t = now / 1000;
    const R = this.aurora.userData.R as number;
    const pos = this.aurora.geometry.attributes.position as THREE.BufferAttribute;
    const col = this.aurora.geometry.attributes.color as THREE.BufferAttribute;
    const nr = this.rows.length;
    const deg = Math.PI / 180;
    for (let i = 0; i <= this.cols; i++) {
      const az = (i / this.cols) * Math.PI * 2;
      // Slow folds of the curtain and a drifting brightness with fine vertical rays.
      const lift = 7 * Math.sin(az * 2 + t * 0.12) + 3 * Math.sin(az * 7 - t * 0.27);
      const sway = 0.02 * Math.sin(az * 5 + t * 0.5);
      const glow =
        Math.max(0, 0.55 + 0.45 * Math.sin(az * 3 - t * 0.09) + 0.25 * Math.sin(az * 11 + t * 0.21)) *
        (0.7 + 0.3 * Math.sin(az * 37 + t * 0.8) * Math.sin(az * 23 - t * 0.6));
      for (let j = 0; j < nr; j++) {
        const row = this.rows[j];
        const el = (row.el + lift * (j / (nr - 1))) * deg;
        const a = az + sway * j;
        const k = i * nr + j;
        pos.setXYZ(k, Math.cos(a) * Math.cos(el) * R, Math.sin(el) * R, Math.sin(a) * Math.cos(el) * R);
        this.c.lerpColors(this.green, this.violet, j / (nr - 1)).multiplyScalar(row.a * glow * 0.42);
        col.setXYZ(k, this.c.r, this.c.g, this.c.b);
      }
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }
}
