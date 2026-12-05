import { LangError, RunError } from '../lang/errors';
import { Interpreter, type Outcome, type Step } from '../lang/interpreter';
import { parse } from '../lang/parser';
import type { GameView } from '../render/gameView';
import { goalMet, goalOf } from '../world/goals';
import type { CodeEditor } from './editor';

/**
 * bereit   – editable, nothing running
 * laeuft   – running continuously
 * pause    – paused mid-program (Schritt continues one step)
 * fertig   – program ended without reaching the goal (or level has none)
 * gewonnen – goal reached
 * fehler   – syntax or runtime error (incl. falling off: `gameOver`)
 */
export type RunState = 'bereit' | 'laeuft' | 'pause' | 'fertig' | 'gewonnen' | 'fehler';

export interface RunnerEvents {
  onState(state: RunState): void;
  /** A message for the status box. */
  onMessage(text: string, kind: 'info' | 'fehler' | 'erfolg'): void;
  onWin(steps: number): void;
  onGameOver(text: string): void;
  onStep(steps: number): void;
}

/** Speed slider positions → animation speed factor. */
export const SPEEDS = [0.5, 1, 2, 4, 8];

export class Runner {
  state: RunState = 'bereit';
  private gen: Generator<Step, Outcome, void> | null = null;
  private interp: Interpreter | null = null;
  private driving = false;
  private inflight: Promise<void> | null = null;
  /** The robot is beaming back to the start; ignore Start/Step meanwhile. */
  private teleporting = false;

  constructor(
    private readonly game: GameView,
    private readonly editor: CodeEditor,
    private readonly ev: RunnerEvents,
  ) {}

  private setState(s: RunState): void {
    this.state = s;
    this.editor.setEditable(s === 'bereit' || s === 'fertig' || s === 'gewonnen' || s === 'fehler');
    this.ev.onState(s);
  }

  get active(): boolean {
    return this.state === 'laeuft' || this.state === 'pause';
  }

  /** Parse the code and set up a fresh run from the level start. Returns false on a syntax error. */
  private async prepare(): Promise<boolean> {
    let program;
    try {
      program = parse(this.editor.code);
    } catch (e) {
      if (!(e instanceof LangError)) throw e;
      this.editor.showExec({ error: e.span });
      this.game.sound.oops();
      this.ev.onMessage(e.message, 'fehler');
      this.setState('fehler');
      return false;
    }
    await this.inflight;
    if (this.game.dirty) await this.teleport();
    this.interp = new Interpreter(program, this.game.world);
    this.gen = this.interp.run();
    this.ev.onMessage('Los geht’s!', 'info');
    this.game.sound.start();
    this.ev.onStep(0);
    return true;
  }

  /** ▶ Start, or continue after a pause. */
  async start(): Promise<void> {
    if (this.state === 'laeuft' || this.teleporting) return;
    if (this.state !== 'pause' && !(await this.prepare())) return;
    this.setState('laeuft');
    void this.drive();
  }

  pause(): void {
    if (this.state === 'laeuft') this.setState('pause');
  }

  /** ⏭ One step: starts a run paused if none is active. */
  async step(): Promise<void> {
    if (this.driving || this.inflight || this.teleporting) return;
    if (!this.active) {
      if (!(await this.prepare())) return;
      this.setState('pause');
    } else if (this.state === 'laeuft') {
      this.setState('pause');
      return;
    }
    await this.advance();
  }

  /** ⏹ Abort the program; the world stays as it is. */
  stop(): void {
    if (!this.active) return;
    this.gen?.return('stop');
    this.gen = null;
    this.editor.clearExec();
    this.ev.onMessage('Angehalten.', 'info');
    this.setState('bereit');
  }

  /**
   * ↺ Abort and beam the robot back to the level start. With `teleport = false` this only
   * stops the run (the caller is about to load another level).
   */
  async reset(teleport = true): Promise<void> {
    this.gen?.return('stop');
    this.gen = null;
    await this.inflight;
    this.editor.clearExec();
    this.ev.onMessage('', 'info');
    this.ev.onStep(0);
    this.setState('bereit');
    if (teleport && !this.teleporting) await this.teleport();
  }

  private async teleport(): Promise<void> {
    this.teleporting = true;
    try {
      await this.game.resetAnimated();
    } finally {
      this.teleporting = false;
    }
  }

  private async drive(): Promise<void> {
    if (this.driving) return;
    this.driving = true;
    try {
      while (this.state === 'laeuft') {
        if (await this.advance()) break;
        await this.game.stage.anim.wait(120);
      }
    } finally {
      this.driving = false;
    }
  }

  /** Execute and animate one step. Returns true when the run is over. */
  private async advance(): Promise<boolean> {
    const gen = this.gen;
    const interp = this.interp;
    if (!gen || !interp) return true;
    let r: IteratorResult<Step, Outcome>;
    try {
      r = gen.next();
    } catch (e) {
      if (!(e instanceof RunError)) throw e;
      this.fail(e);
      return true;
    }
    if (r.done) {
      this.finish(r.value);
      return true;
    }
    const step = r.value;
    this.editor.showExec({ active: step.span, check: step.kind === 'check' ? step.value : null, frames: [...interp.stack] });
    this.ev.onStep(interp.actions);
    this.inflight = this.game.animate(step);
    await this.inflight;
    this.inflight = null;
    if (this.gen !== gen) return true; // stopped or reset meanwhile

    if (step.kind === 'action' && goalMet(goalOf(this.game.level), this.game.world)) {
      gen.return('stop');
      this.gen = null;
      this.editor.clearExec();
      this.setState('gewonnen');
      this.ev.onMessage(`Geschafft! Aufgabe gelöst in ${interp.actions} Schritten.`, 'erfolg');
      this.ev.onWin(interp.actions);
      await this.game.celebrate();
      return true;
    }
    return false;
  }

  private fail(e: RunError): void {
    this.gen = null;
    this.editor.showExec({ error: e.span, frames: [...(this.interp?.stack ?? [])] });
    this.ev.onMessage(e.message, 'fehler');
    this.setState('fehler');
    if (e.gameOver) this.ev.onGameOver(e.text);
    else this.game.bubble(e.text.split(/[.!]/)[0] + '!', 'fehler', 2500);
  }

  private finish(outcome: Outcome): void {
    this.gen = null;
    this.editor.clearExec();
    const goal = goalOf(this.game.level);
    const text =
      outcome === 'stop'
        ? 'Das Programm hat bei STOP angehalten.'
        : goal === 'keins'
          ? 'Fertig! Das Programm ist zu Ende.'
          : 'Das Programm ist zu Ende, aber die Aufgabe ist noch nicht gelöst.';
    this.ev.onMessage(text, 'info');
    this.setState('fertig');
  }
}
