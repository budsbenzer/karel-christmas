// Minimal promise-based tween engine. Driven by the render loop's clock.

export type Ease = (k: number) => number;
export const linear: Ease = (k) => k;
export const easeInOut: Ease = (k) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
export const easeOut: Ease = (k) => 1 - (1 - k) ** 2;
export const easeIn: Ease = (k) => k * k;
export const easeOutBack: Ease = (k) => {
  const c = 1.70158;
  return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2;
};

interface Tween {
  start: number;
  dur: number;
  update: (k: number) => void;
  ease: Ease;
  resolve: () => void;
}

export class Animator {
  private tweens: Tween[] = [];
  private now = 0;
  /** Global speed factor (>1 = faster), used later by the speed slider. */
  speed = 1;

  get busy(): boolean {
    return this.tweens.length > 0;
  }

  /** Animate over `ms` milliseconds; `update` receives the eased progress 0..1. */
  tween(ms: number, update: (k: number) => void, ease: Ease = easeInOut): Promise<void> {
    return new Promise((resolve) => {
      this.tweens.push({ start: this.now, dur: Math.max(1, ms / this.speed), update, ease, resolve });
    });
  }

  wait(ms: number): Promise<void> {
    return this.tween(ms, () => {});
  }

  tick(now: number): void {
    this.now = now;
    const done: Tween[] = [];
    for (const t of this.tweens) {
      const k = Math.min(1, Math.max(0, (now - t.start) / t.dur));
      t.update(t.ease(k));
      if (k >= 1) done.push(t);
    }
    if (done.length) {
      this.tweens = this.tweens.filter((t) => !done.includes(t));
      for (const t of done) t.resolve();
    }
  }

  /** Finish everything immediately (e.g. on reset). */
  finishAll(): void {
    const all = this.tweens;
    this.tweens = [];
    for (const t of all) {
      t.update(t.ease(1));
      t.resolve();
    }
  }
}

export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
