import * as THREE from 'three';

/*
 * Tread tracks behind the robot. One instanced mesh of small flat marks drawn with multiply
 * blending: a white mark changes nothing, a grey-blue one darkens the ground. Fading a mark is
 * just moving its instance color back to white, so no per-instance alpha is needed.
 * A ring buffer reuses the oldest marks.
 */

const CAPACITY = 600;
const LIFETIME = 30_000; // ms until a mark has faded away ("snowed over")
const FADE_IN = 120;

export class Tracks {
  readonly mesh: THREE.InstancedMesh;
  private readonly born = new Float64Array(CAPACITY).fill(-1);
  private next = 0;
  private readonly hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly color = new THREE.Color();

  constructor() {
    // One cleat of the tread pattern.
    const geo = new THREE.PlaneGeometry(0.12, 0.075).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      // result = ground × mark color (white leaves the ground unchanged)
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.SrcColorFactor,
      fog: false,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, CAPACITY);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < CAPACITY; i++) {
      this.mesh.setMatrixAt(i, this.hidden);
      this.mesh.setColorAt(i, this.color.set('#ffffff'));
    }
  }

  /** Lay one mark at `pos` (on the ground), rotated by `yaw`, appearing at time `at`. */
  add(pos: THREE.Vector3, yaw: number, at: number): void {
    const i = this.next;
    this.next = (this.next + 1) % CAPACITY;
    this.born[i] = at;
    const m = new THREE.Matrix4().makeRotationY(yaw + (Math.random() - 0.5) * 0.06).setPosition(pos.x, pos.y + 0.012, pos.z);
    this.mesh.setMatrixAt(i, m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Marks for a move from `from` to `to` (world positions on the ground, heights may differ),
   * spread over `ms` milliseconds starting `now` so they appear under the treads as it drives.
   */
  addMove(from: THREE.Vector3, to: THREE.Vector3, now: number, ms: number): void {
    const dir = to.clone().sub(from).setY(0);
    const yaw = Math.atan2(dir.x, dir.z);
    const side = new THREE.Vector3(dir.z, 0, -dir.x).normalize().multiplyScalar(0.2);
    const steps = 8;
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps;
      const p = from.clone().lerp(to, t).setY(t < 0.5 ? from.y : to.y);
      const at = now + t * ms;
      this.add(p.clone().add(side), yaw, at);
      this.add(p.clone().sub(side), yaw, at);
    }
  }

  update(now: number): void {
    let changed = false;
    for (let i = 0; i < CAPACITY; i++) {
      const b = this.born[i];
      if (b < 0) continue;
      const age = now - b;
      let dark = 0;
      if (age >= LIFETIME) {
        this.born[i] = -1;
        this.mesh.setMatrixAt(i, this.hidden);
        this.mesh.instanceMatrix.needsUpdate = true;
      } else if (age > 0) {
        dark = 0.6 * Math.min(1, age / FADE_IN) * (1 - age / LIFETIME);
      }
      // Slightly bluish shadow, like pressed snow. Colors are linear (the output is sRGB),
      // so lift the display-space factor to the power 2.2.
      const f = (k: number) => Math.pow(1 - dark * k, 2.2);
      this.mesh.setColorAt(i, this.color.setRGB(f(1), f(0.93), f(0.75)));
      changed = true;
    }
    if (changed && this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear(): void {
    this.born.fill(-1);
    for (let i = 0; i < CAPACITY; i++) this.mesh.setMatrixAt(i, this.hidden);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
