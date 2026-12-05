/*
 * Small synthesized sound effects (WebAudio, no audio files, so the single-file build stays
 * small and offline). Browsers only allow audio after a user gesture: the context is created
 * lazily and resumed on the first click or key press.
 */

type Wave = OscillatorType;

interface ToneOpts {
  type?: Wave;
  /** Start time offset in seconds. */
  at?: number;
  dur: number;
  freq: number;
  /** Glide to this frequency over the duration. */
  to?: number;
  vol?: number;
  attack?: number;
}

// Notes (Hz) for the little melodies.
const N = { C4: 261.6, D4: 293.7, E4: 329.6, F4: 349.2, G4: 392.0, A4: 440.0, C5: 523.3, D5: 587.3, E5: 659.3, G5: 784.0, C6: 1046.5 };

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private lastMove = 0;
  enabled = true;
  /** Speed factor of the animations: faster runs get shorter, quieter sounds. */
  speed = 1;

  constructor() {
    const unlock = () => {
      this.ensure();
      void this.ctx?.resume();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.master) this.master.gain.value = on ? 0.5 : 0;
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.enabled ? 0.5 : 0;
    // A soft compressor so overlapping sounds don't clip.
    const comp = this.ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(this.ctx.destination);
    const len = this.ctx.sampleRate;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return this.ctx;
  }

  /** The audio context if sound can play right now. */
  private live(): AudioContext | null {
    if (!this.enabled) return null;
    const ctx = this.ensure();
    return ctx && ctx.state === 'running' ? ctx : null;
  }

  private tone(o: ToneOpts): void {
    const ctx = this.live();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime + (o.at ?? 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.freq, t0);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + o.dur);
    const vol = o.vol ?? 0.3;
    const a = o.attack ?? 0.005;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + o.dur + 0.02);
  }

  private noise(o: { at?: number; dur: number; vol?: number; freq: number; to?: number; q?: number; type?: BiquadFilterType }): void {
    const ctx = this.live();
    if (!ctx || !this.master || !this.noiseBuf) return;
    const t0 = ctx.currentTime + (o.at ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = o.type ?? 'bandpass';
    f.Q.value = o.q ?? 1;
    f.frequency.setValueAtTime(o.freq, t0);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t0 + o.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(o.vol ?? 0.3, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t0, Math.random() * 0.5);
    src.stop(t0 + o.dur + 0.02);
  }

  /** A sleigh-bell like shimmer: a few high, slightly detuned pings. */
  private bell(freq: number, at: number, vol = 0.18, dur = 0.6): void {
    this.tone({ freq, at, dur, vol, type: 'sine' });
    this.tone({ freq: freq * 2.76, at, dur: dur * 0.4, vol: vol * 0.3, type: 'sine' });
    this.tone({ freq: freq * 5.4, at, dur: dur * 0.2, vol: vol * 0.15, type: 'sine' });
  }

  // ---- Game events ----

  /** Treads rolling: a short filtered rumble with a little motor whine. */
  move(): void {
    const now = performance.now();
    if (now - this.lastMove < 60) return; // very fast runs: don't stack up
    this.lastMove = now;
    const dur = Math.max(0.12, 0.42 / this.speed);
    this.noise({ dur, freq: 260, to: 180, q: 0.8, vol: 0.16, type: 'lowpass' });
    this.tone({ freq: 140, to: 170, dur, vol: 0.035, type: 'sawtooth', attack: 0.04 });
  }

  turn(): void {
    const dur = Math.max(0.1, 0.25 / this.speed);
    this.tone({ freq: 520, to: 760, dur, vol: 0.05, type: 'triangle', attack: 0.02 });
  }

  bump(): void {
    this.tone({ freq: 180, to: 55, dur: 0.35, vol: 0.5, type: 'sine' });
    this.noise({ dur: 0.08, freq: 1800, q: 0.7, vol: 0.25 });
  }

  fall(): void {
    // Slide whistle down, then a far-away thud.
    this.tone({ freq: 1100, to: 120, dur: 1.3, vol: 0.18, type: 'triangle', attack: 0.05 });
    this.tone({ freq: 90, to: 40, at: 1.3, dur: 0.4, vol: 0.35 });
    this.noise({ at: 1.3, dur: 0.3, freq: 400, vol: 0.15, type: 'lowpass' });
  }

  pick(): void {
    this.bell(N.E5, 0, 0.16, 0.35);
    this.bell(N.C6, 0.08, 0.16, 0.5);
  }

  drop(): void {
    this.bell(N.G5, 0, 0.14, 0.3);
    this.bell(N.C5, 0.09, 0.14, 0.45);
  }

  /** Wooden "tock" of a crate landing. */
  build(): void {
    this.noise({ at: 0.18, dur: 0.12, freq: 700, q: 2, vol: 0.4 });
    this.tone({ at: 0.18, freq: 220, to: 120, dur: 0.15, vol: 0.25, type: 'triangle' });
  }

  unbuild(): void {
    this.noise({ dur: 0.35, freq: 400, to: 2400, q: 1.5, vol: 0.15 });
    this.tone({ freq: 300, to: 900, dur: 0.3, vol: 0.06, type: 'triangle' });
  }

  /** "Nö-nö": can't do that. */
  no(): void {
    this.tone({ freq: 220, dur: 0.14, vol: 0.12, type: 'square' });
    this.tone({ freq: 185, at: 0.17, dur: 0.2, vol: 0.12, type: 'square' });
  }

  /** Sensor question answered: a tiny high blip for yes, a lower one for no. */
  check(yes: boolean): void {
    this.tone({ freq: yes ? 1320 : 660, dur: 0.07, vol: 0.05, type: 'sine' });
  }

  /** The program has a mistake (before running). */
  oops(): void {
    this.tone({ freq: 330, to: 260, dur: 0.25, vol: 0.1, type: 'triangle' });
  }

  /** Beam out (`up`) or in: a shimmering sweep with a fast tremolo. */
  teleport(up: boolean): void {
    const dur = Math.max(0.15, 0.4 / this.speed);
    for (let i = 0; i < 6; i++) {
      const k = i / 5;
      const f = up ? 500 * Math.pow(3.2, k) : 1600 / Math.pow(3.2, k);
      this.tone({ freq: f, to: f * (up ? 1.25 : 0.8), at: k * dur * 0.8, dur: dur * 0.35, vol: 0.06, type: 'sine' });
    }
    this.noise({ dur, freq: up ? 2500 : 6000, to: up ? 6000 : 2500, q: 4, vol: 0.05 });
  }

  start(): void {
    this.tone({ freq: N.C5, dur: 0.12, vol: 0.08, type: 'triangle' });
    this.tone({ freq: N.G5, at: 0.09, dur: 0.18, vol: 0.08, type: 'triangle' });
  }

  /** JUBEL: a quick happy arpeggio. */
  cheer(): void {
    [N.C5, N.E5, N.G5, N.C6].forEach((f, i) => this.bell(f, i * 0.08, 0.12, 0.35));
  }

  /** Level solved: the start of "Jingle Bells" on bells, with sleigh-bell shakes. */
  win(): void {
    const beat = 0.17;
    const tune: [number, number][] = [
      [N.E5, 1], [N.E5, 1], [N.E5, 2],
      [N.E5, 1], [N.E5, 1], [N.E5, 2],
      [N.E5, 1], [N.G5, 1], [N.C5, 1.5], [N.D5, 0.5], [N.E5, 4],
    ];
    let t = 0;
    for (const [f, len] of tune) {
      this.bell(f, t, 0.2, Math.min(1.2, len * beat * 2.5));
      t += len * beat;
    }
    for (let i = 0; i < 8; i++) this.noise({ at: i * beat * 2, dur: 0.12, freq: 7000, q: 3, vol: 0.06, type: 'bandpass' });
  }
}
