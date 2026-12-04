import type { Span } from './errors';

/** Built-in commands. Multi-word commands are written with a space, as in the source. */
export type CommandName =
  | 'VOR'
  | 'ZURUECK'
  | 'LINKS'
  | 'RECHTS'
  | 'NIMM'
  | 'LEGE AB'
  | 'BAUE'
  | 'ABBAU'
  | 'JUBEL'
  | 'STOP';

export type SensorName =
  | 'FREI VORN'
  | 'FREI LINKS'
  | 'FREI RECHTS'
  | 'ETWAS AUF BODEN'
  | 'ETWAS IN TASCHE'
  | 'TASCHE LEER'
  | 'WAND VORN'
  | 'KISTE VORN'
  | 'ZIEL ERREICHT'
  | 'BLICK NACH NORDEN'
  | 'BLICK NACH OSTEN'
  | 'BLICK NACH SUEDEN'
  | 'BLICK NACH WESTEN';

export type Stmt =
  | { type: 'command'; name: CommandName; span: Span }
  | { type: 'call'; name: string; span: Span }
  | { type: 'if'; cond: Cond; then: Stmt[]; else: Stmt[] | null; span: Span }
  | { type: 'while'; cond: Cond; body: Stmt[]; span: Span }
  | { type: 'repeat'; count: number; body: Stmt[]; span: Span }
  | { type: 'forever'; body: Stmt[]; span: Span };

export type Cond =
  | { type: 'sensor'; name: SensorName; span: Span }
  | { type: 'not'; arg: Cond; span: Span }
  | { type: 'and' | 'or'; left: Cond; right: Cond; span: Span };

export interface Procedure {
  /** Normalized name (upper case, umlauts spelled out). */
  name: string;
  /** As first written by the user, for display. */
  display: string;
  body: Stmt[];
  span: Span;
}

export interface Program {
  procedures: Map<string, Procedure>;
  main: Stmt[];
}
