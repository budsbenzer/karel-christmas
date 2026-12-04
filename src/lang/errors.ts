/** A region of the source code. Offsets are for the editor, line/col (1-based) for messages. */
export interface Span {
  from: number;
  to: number;
  line: number;
  col: number;
}

/** A mistake in the program text, found before running (Syntaxfehler). */
export class LangError extends Error {
  constructor(
    readonly text: string,
    readonly span: Span,
  ) {
    super(`Zeile ${span.line}: ${text}`);
  }
}

export type RuntimeKind =
  | 'wand'
  | 'zu-hoch'
  | 'abgrund'
  | 'nichts-da'
  | 'tasche-leer'
  | 'bauen'
  | 'zu-lange'
  | 'zu-tief';

/** Something went wrong while the robot was running. `gameOver` = the robot is gone (fell off). */
export class RunError extends Error {
  constructor(
    readonly text: string,
    readonly span: Span,
    readonly kind: RuntimeKind,
    readonly gameOver = false,
  ) {
    super(`Zeile ${span.line}: ${text}`);
  }
}

/** Edit distance with transpositions (VRO → VOR is 1), for "Meintest du …?" suggestions. */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

export function suggest(word: string, candidates: Iterable<string>): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const c of candidates) {
    const dd = distance(word, c);
    if (dd < bestD) {
      bestD = dd;
      best = c;
    }
  }
  return best !== null && bestD <= Math.max(1, Math.floor(word.length / 3)) ? best : null;
}
