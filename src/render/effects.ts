import * as THREE from 'three';

/** Gradient sky dome via vertex colors: one cheap draw call, no textures. */
export function makeSky(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(80, 16, 12);
  const top = new THREE.Color('#7f9fd6');
  const horizon = new THREE.Color('#e9d9e6');
  const bottom = new THREE.Color('#2a2f55');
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
