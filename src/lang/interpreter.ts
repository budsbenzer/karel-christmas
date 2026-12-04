import type { ActionEvent, World } from '../world/world';
import type { CommandName, Cond, Program, SensorName, Stmt } from './ast';
import { RunError, type RuntimeKind, type Span } from './errors';

/** What the interpreter reports at each pause. The UI animates actions and highlights spans. */
export type Step =
  | { kind: 'action'; command: CommandName; span: Span; event: ActionEvent }
  | { kind: 'cheer'; span: Span }
  | { kind: 'check'; sensor: SensorName; span: Span; value: boolean };

/** One entry of the execution state shown next to the code. */
export type Frame =
  | { kind: 'repeat'; span: Span; i: number; n: number }
  | { kind: 'forever'; span: Span; i: number }
  | { kind: 'while'; span: Span; i: number }
  | { kind: 'call'; span: Span; name: string };

export type Outcome = 'fertig' | 'stop';

export interface Limits {
  /** Max robot actions and checks before giving up (protects against endless programs). */
  maxSteps: number;
  /** Max internal operations (catches loops that never move or check anything). */
  maxOps: number;
  /** Max nesting of procedure calls (recursion). */
  maxDepth: number;
}

export const DEFAULT_LIMITS: Limits = { maxSteps: 10_000, maxOps: 1_000_000, maxDepth: 100 };

class StopSignal {}

const FAIL_TEXT: Record<string, [string, RuntimeKind]> = {
  'vor:wand': ['Autsch! Vor mir ist eine Wand.', 'wand'],
  'vor:zu-hoch': ['Das ist zu hoch für mich! Ich kann nur eine Kiste hoch- oder runterfahren.', 'zu-hoch'],
  'zurueck:wand': ['Autsch! Hinter mir ist eine Wand.', 'wand'],
  'zurueck:zu-hoch': ['Das ist zu hoch für mich! Ich kann nur eine Kiste hoch- oder runterfahren.', 'zu-hoch'],
  'nothing-here': ['Hier liegt nichts, was ich nehmen könnte.', 'nichts-da'],
  'bag-empty': ['Meine Tasche ist leer. Ich kann nichts ablegen.', 'tasche-leer'],
  'build:wand': ['Auf eine Wand kann ich keine Kiste stellen.', 'bauen'],
  'build:abgrund': ['Kisten in den Abgrund werfen? Lieber nicht!', 'bauen'],
  'build:zu-hoch': ['Der Kistenstapel ist schon hoch genug.', 'bauen'],
  'build:keine-kiste': ['Vor mir ist keine Kiste zum Abbauen.', 'bauen'],
};

export class Interpreter {
  /** Current execution state, innermost last. Read it whenever the generator pauses. */
  readonly stack: Frame[] = [];
  /** Actions and checks so far; only used for the endless-program limit. */
  steps = 0;
  /** Robot actions so far (moves, turns, NIMM, ...): the count shown to the kids. Checks don't count. */
  actions = 0;
  private ops = 0;
  private depth = 0;

  constructor(
    private readonly program: Program,
    private readonly world: World,
    private readonly limits: Limits = DEFAULT_LIMITS,
  ) {}

  /** Run the program. Each `next()` advances to the next action or check; errors are thrown as RunError. */
  *run(): Generator<Step, Outcome, void> {
    try {
      yield* this.block(this.program.main);
    } catch (e) {
      if (e instanceof StopSignal) return 'stop';
      throw e;
    }
    return 'fertig';
  }

  private tick(span: Span, step = false): void {
    if (++this.ops > this.limits.maxOps)
      throw new RunError(
        'Diese Schleife dreht sich endlos, ohne dass etwas passiert. Fehlt im Inneren eine Anweisung?',
        span,
        'zu-lange',
      );
    if (step && ++this.steps > this.limits.maxSteps)
      throw new RunError(
        `Das Programm läuft schon ${this.limits.maxSteps.toLocaleString('de-DE')} Schritte. Steckt der Roboter in einer Endlosschleife?`,
        span,
        'zu-lange',
      );
  }

  private *block(stmts: Stmt[]): Generator<Step, void, void> {
    for (const s of stmts) yield* this.stmt(s);
  }

  private *stmt(s: Stmt): Generator<Step, void, void> {
    this.tick(s.span);
    switch (s.type) {
      case 'command':
        return yield* this.command(s.name, s.span);
      case 'call': {
        const proc = this.program.procedures.get(s.name)!;
        if (this.depth >= this.limits.maxDepth)
          throw new RunError(
            `Die Anweisung ${proc.display} ruft sich immer wieder selbst auf – das geht zu tief.`,
            s.span,
            'zu-tief',
          );
        this.depth++;
        this.stack.push({ kind: 'call', span: s.span, name: proc.display });
        try {
          yield* this.block(proc.body);
        } finally {
          this.stack.pop();
          this.depth--;
        }
        return;
      }
      case 'if':
        if (yield* this.cond(s.cond)) yield* this.block(s.then);
        else if (s.else) yield* this.block(s.else);
        return;
      case 'while': {
        const frame: Frame = { kind: 'while', span: s.span, i: 0 };
        this.stack.push(frame);
        try {
          while (yield* this.cond(s.cond)) {
            frame.i++;
            this.tick(s.span);
            yield* this.block(s.body);
          }
        } finally {
          this.stack.pop();
        }
        return;
      }
      case 'repeat': {
        const frame: Frame = { kind: 'repeat', span: s.span, i: 0, n: s.count };
        this.stack.push(frame);
        try {
          for (let i = 1; i <= s.count; i++) {
            frame.i = i;
            this.tick(s.span);
            yield* this.block(s.body);
          }
        } finally {
          this.stack.pop();
        }
        return;
      }
      case 'forever': {
        const frame: Frame = { kind: 'forever', span: s.span, i: 0 };
        this.stack.push(frame);
        try {
          for (;;) {
            frame.i++;
            this.tick(s.span);
            yield* this.block(s.body);
          }
        } finally {
          this.stack.pop();
        }
      }
    }
  }

  private *command(name: CommandName, span: Span): Generator<Step, void, void> {
    const w = this.world;
    if (name === 'STOP') throw new StopSignal();
    this.tick(span, true);
    this.actions++;
    if (name === 'JUBEL') {
      yield { kind: 'cheer', span };
      return;
    }
    const event =
      name === 'VOR' ? w.vor()
      : name === 'ZURUECK' ? w.zurueck()
      : name === 'LINKS' ? w.links()
      : name === 'RECHTS' ? w.rechts()
      : name === 'NIMM' ? w.nimm()
      : name === 'LEGE AB' ? w.legeAb()
      : name === 'BAUE' ? w.baue()
      : w.abbau();
    yield { kind: 'action', command: name, span, event };

    // Failures are reported after the step, so the UI can animate the bump or fall first.
    const prefix = name === 'ZURUECK' ? 'zurueck' : 'vor';
    let key: string | null = null;
    if (event.type === 'bump') key = `${prefix}:${event.reason}`;
    else if (event.type === 'build-fail') key = `build:${event.reason}`;
    else if (event.type === 'nothing-here' || event.type === 'bag-empty') key = event.type;
    else if (event.type === 'fall') throw new RunError('Hilfe! Der Roboter ist in den Abgrund gefallen.', span, 'abgrund', true);
    if (key) {
      const [text, kind] = FAIL_TEXT[key];
      throw new RunError(text, span, kind);
    }
  }

  private *cond(c: Cond): Generator<Step, boolean, void> {
    switch (c.type) {
      case 'not':
        return !(yield* this.cond(c.arg));
      case 'and':
        return (yield* this.cond(c.left)) && (yield* this.cond(c.right));
      case 'or':
        return (yield* this.cond(c.left)) || (yield* this.cond(c.right));
      case 'sensor': {
        this.tick(c.span, true);
        const value = this.sense(c.name);
        yield { kind: 'check', sensor: c.name, span: c.span, value };
        return value;
      }
    }
  }

  private sense(name: SensorName): boolean {
    const w = this.world;
    switch (name) {
      case 'FREI VORN':
        return w.isFree(w.relDir(0));
      case 'FREI LINKS':
        return w.isFree(w.relDir(3));
      case 'FREI RECHTS':
        return w.isFree(w.relDir(1));
      case 'ETWAS AUF BODEN':
        return w.etwasAufBoden();
      case 'ETWAS IN TASCHE':
        return w.bag.length > 0;
      case 'TASCHE LEER':
        return w.bag.length === 0;
      case 'WAND VORN':
        return w.wandVorn();
      case 'KISTE VORN':
        return w.kisteVorn();
      case 'ZIEL ERREICHT':
        return w.zielErreicht();
      case 'BLICK NACH NORDEN':
        return w.robot.dir === 0;
      case 'BLICK NACH OSTEN':
        return w.robot.dir === 1;
      case 'BLICK NACH SUEDEN':
        return w.robot.dir === 2;
      case 'BLICK NACH WESTEN':
        return w.robot.dir === 3;
    }
  }
}

/** Convenience for tests and fast-forward: run to completion without pausing. */
export function runAll(program: Program, world: World, limits?: Limits): { outcome: Outcome; steps: Step[]; interp: Interpreter } {
  const interp = new Interpreter(program, world, limits);
  const gen = interp.run();
  const steps: Step[] = [];
  for (;;) {
    const r = gen.next();
    if (r.done) return { outcome: r.value, steps, interp };
    steps.push(r.value);
  }
}
