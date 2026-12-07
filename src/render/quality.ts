// Quality presets and frame statistics for the graphics test.

export type QualityName = 'niedrig' | 'mittel' | 'hoch';

export interface Quality {
  name: QualityName;
  /** Renderer pixel ratio; < 1 renders at lower resolution and upscales pixelated. */
  pixelRatio: number;
  /** Frame cap in fps (0 = vsync only). */
  fpsCap: number;
  snowCount: number;
  /** Torches with a real point light (each costs per-pixel work everywhere). */
  torchLights: number;
  /** FXAA edge smoothing as a post pass (off on "niedrig": it would blur the pixelated look). */
  fxaa: boolean;
}

export function quality(name: QualityName): Quality {
  const dpr = window.devicePixelRatio || 1;
  switch (name) {
    case 'niedrig':
      return { name, pixelRatio: 0.5, fpsCap: 30, snowCount: 250, torchLights: 0, fxaa: false };
    case 'mittel':
      return { name, pixelRatio: Math.min(dpr, 1), fpsCap: 0, snowCount: 700, torchLights: 4, fxaa: true };
    case 'hoch':
      return { name, pixelRatio: Math.min(dpr, 2), fpsCap: 0, snowCount: 1500, torchLights: 8, fxaa: true };
  }
}

export function parseQuality(s: string | null): QualityName | null {
  if (s === 'low' || s === 'niedrig') return 'niedrig';
  if (s === 'medium' || s === 'mittel') return 'mittel';
  if (s === 'high' || s === 'hoch') return 'hoch';
  return null;
}

/** Rolling frame-time statistics over the last ~2 seconds. */
export class FrameStats {
  private samples: number[] = [];

  record(dtMs: number): void {
    this.samples.push(dtMs);
    if (this.samples.length > 240) this.samples.shift();
  }

  reset(): void {
    this.samples = [];
  }

  get count(): number {
    return this.samples.length;
  }

  /** Average fps, mean frame time, and the worst 5% frame time (stutter indicator). */
  summary(): { fps: number; avgMs: number; worstMs: number } {
    const s = this.samples.slice(-120);
    if (!s.length) return { fps: 0, avgMs: 0, worstMs: 0 };
    const avg = s.reduce((a, b) => a + b, 0) / s.length;
    const sorted = [...s].sort((a, b) => b - a);
    const worst = sorted[Math.floor(sorted.length * 0.05)];
    return { fps: 1000 / avg, avgMs: avg, worstMs: worst };
  }
}

export function gpuName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
}
