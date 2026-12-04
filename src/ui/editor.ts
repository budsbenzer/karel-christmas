import { autocompletion, closeBrackets, snippetCompletion, type Completion, type CompletionContext } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, StreamLanguage, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, drawSelection, keymap, lineNumbers, type DecorationSet } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import type { Span } from '../lang/errors';
import type { Frame } from '../lang/interpreter';
import { normalize } from '../lang/lexer';

// ---- Syntax: a small stream tokenizer that also tracks block depth for auto-indentation ----

const OPENERS = new Set(['WENN', 'SOLANGE', 'WIEDERHOLE', 'ANWEISUNG']);
const STRUCTURE = new Set([...OPENERS, 'DANN', 'SONST', 'MACHE', 'MAL', 'IMMER', 'ENDE', 'NICHT', 'UND', 'ODER']);
const COMMANDS = new Set(['VOR', 'ZURUECK', 'LINKS', 'RECHTS', 'NIMM', 'LEGE', 'AB', 'BAUE', 'ABBAU', 'ABBAUEN', 'JUBEL', 'STOP', 'STOPP']);
const SENSORS = new Set(['FREI', 'VORN', 'ETWAS', 'AUF', 'DEM', 'BODEN', 'IN', 'DER', 'TASCHE', 'LEER', 'WAND', 'KISTE', 'ZIEL', 'ERREICHT', 'BLICK', 'NACH', 'NORDEN', 'OSTEN', 'SUEDEN', 'WESTEN']);

interface LexState {
  depth: number;
  /** Previous word, to tell LINKS/RECHTS after FREI (a sensor) from the turn command. */
  prev: string;
}

const robotLanguage = StreamLanguage.define<LexState>({
  name: 'roboter',
  startState: () => ({ depth: 0, prev: '' }),
  copyState: (s) => ({ ...s }),
  token(stream, state) {
    if (stream.eatSpace()) return null;
    if (stream.match('--') || stream.match('//')) {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.match(/^[0-9]+/)) return 'number';
    if (stream.match(/^[A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*/)) {
      const w = normalize(stream.current());
      const prev = state.prev;
      state.prev = w;
      if (OPENERS.has(w)) state.depth++;
      if (w === 'ENDE') state.depth = Math.max(0, state.depth - 1);
      if (STRUCTURE.has(w)) return 'keyword';
      if ((w === 'LINKS' || w === 'RECHTS') && prev === 'FREI') return 'atom';
      if (COMMANDS.has(w)) return 'builtin';
      if (SENSORS.has(w)) return 'atom';
      return 'variableName';
    }
    stream.next();
    return null;
  },
  indent(state, textAfter, cx) {
    const closing = /^\s*(ende|sonst)\b/i.test(textAfter) ? 1 : 0;
    return Math.max(0, state.depth - closing) * cx.unit;
  },
  languageData: {
    indentOnInput: /^\s*(ende|sonst)$/i,
    commentTokens: { line: '--' },
  },
});

const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#8a3fb0', fontWeight: 'bold' },
  { tag: tags.standard(tags.variableName), color: '#1f6fb2', fontWeight: 'bold' },
  { tag: tags.atom, color: '#2f8a4e' },
  { tag: tags.number, color: '#c8283a', fontWeight: 'bold' },
  { tag: tags.comment, color: '#9a94a6', fontStyle: 'italic' },
  { tag: tags.variableName, color: '#b5651d' },
]);

// ---- Autocomplete: commands, conditions, block snippets and the user's own ANWEISUNGEN ----

const word = (label: string, type: string, detail?: string): Completion => ({ label, type, detail, boost: 0 });

const BASE_COMPLETIONS: Completion[] = [
  ...['VOR', 'ZURÜCK', 'LINKS', 'RECHTS', 'NIMM', 'LEGE AB', 'BAUE', 'ABBAU', 'JUBEL', 'STOP'].map((w) => word(w, 'function', 'Befehl')),
  ...[
    'FREI VORN',
    'FREI LINKS',
    'FREI RECHTS',
    'ETWAS AUF BODEN',
    'ETWAS IN TASCHE',
    'TASCHE LEER',
    'WAND VORN',
    'KISTE VORN',
    'ZIEL ERREICHT',
    'BLICK NACH NORDEN',
    'BLICK NACH OSTEN',
    'BLICK NACH SÜDEN',
    'BLICK NACH WESTEN',
  ].map((w) => word(w, 'constant', 'Bedingung')),
  ...['NICHT', 'UND', 'ODER', 'DANN', 'SONST', 'MACHE', 'MAL', 'ENDE'].map((w) => word(w, 'keyword')),
  snippetCompletion('WIEDERHOLE ${3} MAL\n\t${}\nENDE', { label: 'WIEDERHOLE … MAL', type: 'keyword', detail: 'Schleife', boost: 2 }),
  snippetCompletion('WIEDERHOLE IMMER\n\t${}\nENDE', { label: 'WIEDERHOLE IMMER', type: 'keyword', detail: 'Schleife', boost: 1 }),
  snippetCompletion('WENN ${FREI VORN} DANN\n\t${}\nENDE', { label: 'WENN … DANN', type: 'keyword', detail: 'Abfrage', boost: 2 }),
  snippetCompletion('WENN ${FREI VORN} DANN\n\t${}\nSONST\n\t${}\nENDE', { label: 'WENN … SONST', type: 'keyword', detail: 'Abfrage', boost: 1 }),
  snippetCompletion('SOLANGE ${FREI VORN} MACHE\n\t${}\nENDE', { label: 'SOLANGE … MACHE', type: 'keyword', detail: 'Schleife', boost: 2 }),
  snippetCompletion('ANWEISUNG ${Name}\n\t${}\nENDE', { label: 'ANWEISUNG', type: 'keyword', detail: 'neues Wort', boost: 1 }),
];

function completions(ctx: CompletionContext) {
  const before = ctx.matchBefore(/[A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*/);
  if (!before && !ctx.explicit) return null;
  const own = [...ctx.state.doc.toString().matchAll(/ANWEISUNG\s+([A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*)/gi)].map((m) =>
    word(m[1], 'variable', 'eigene Anweisung'),
  );
  return { from: before ? before.from : ctx.pos, options: [...BASE_COMPLETIONS, ...own], validFor: /^[A-Za-zÄÖÜäöüß_]*$/ };
}

// ---- Execution state decorations ----

export interface ExecState {
  /** The statement or condition currently executing. */
  active: Span | null;
  /** Result of a condition check (colors the active span). */
  check: boolean | null;
  frames: Frame[];
  error: Span | null;
}

const EMPTY: ExecState = { active: null, check: null, frames: [], error: null };
const setExec = StateEffect.define<ExecState>();

class BadgeWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: BadgeWidget) {
    return other.text === this.text;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cm-badge';
    el.textContent = this.text;
    return el;
  }
}

function frameBadge(f: Frame): string {
  switch (f.kind) {
    case 'repeat':
      return `Runde ${f.i} von ${f.n}`;
    case 'forever':
    case 'while':
      return `Runde ${f.i}`;
    case 'call':
      return `→ ${f.name}`;
  }
}

function buildDecorations(state: EditorState, s: ExecState): DecorationSet {
  const doc = state.doc;
  const clamp = (n: number) => Math.max(0, Math.min(doc.length, n));
  const decos = [];
  for (const f of s.frames) {
    const line = doc.lineAt(clamp(f.span.from));
    decos.push(Decoration.line({ class: 'cm-frame-line' }).range(line.from));
    decos.push(Decoration.widget({ widget: new BadgeWidget(frameBadge(f)), side: 1 }).range(line.to));
  }
  if (s.active) {
    const line = doc.lineAt(clamp(s.active.from));
    decos.push(Decoration.line({ class: 'cm-exec-line' }).range(line.from));
    const cls = s.check === null ? 'cm-exec-mark' : s.check ? 'cm-check-yes' : 'cm-check-no';
    if (s.active.to > s.active.from) decos.push(Decoration.mark({ class: cls }).range(clamp(s.active.from), clamp(s.active.to)));
  }
  if (s.error) {
    const line = doc.lineAt(clamp(s.error.from));
    decos.push(Decoration.line({ class: 'cm-error-line' }).range(line.from));
    if (s.error.to > s.error.from) decos.push(Decoration.mark({ class: 'cm-error-mark' }).range(clamp(s.error.from), clamp(s.error.to)));
  }
  return Decoration.set(decos, true);
}

const execField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decos, tr) {
    for (const e of tr.effects) if (e.is(setExec)) return buildDecorations(tr.state, e.value);
    return tr.docChanged ? Decoration.none : decos;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ---- The editor ----

export class CodeEditor {
  readonly view: EditorView;
  private readonly editable = new Compartment();

  constructor(parent: HTMLElement, doc: string, onChange: (code: string) => void) {
    const extensions: Extension[] = [
      lineNumbers(),
      history(),
      drawSelection(),
      indentUnit.of('  '),
      robotLanguage,
      syntaxHighlighting(highlight),
      indentOnInput(),
      closeBrackets(),
      autocompletion({ override: [completions], icons: false }),
      keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
      execField,
      this.editable.of(EditorView.editable.of(true)),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) onChange(u.state.doc.toString());
      }),
      EditorView.contentAttributes.of({ spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off' }),
    ];
    this.view = new EditorView({ parent, state: EditorState.create({ doc, extensions }) });
  }

  get code(): string {
    return this.view.state.doc.toString();
  }

  setCode(code: string): void {
    this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: code }, effects: setExec.of(EMPTY) });
  }

  setEditable(on: boolean): void {
    this.view.dispatch({ effects: this.editable.reconfigure(EditorView.editable.of(on)) });
  }

  showExec(s: Partial<ExecState>): void {
    const state = { ...EMPTY, ...s };
    const effects: StateEffect<unknown>[] = [setExec.of(state)];
    const focus = state.error ?? state.active;
    if (focus) effects.push(EditorView.scrollIntoView(Math.min(focus.from, this.view.state.doc.length), { y: 'nearest' }));
    this.view.dispatch({ effects });
  }

  clearExec(): void {
    this.showExec({});
  }

  /** Insert text at the cursor (used by the command palette buttons), on its own line if needed. */
  insert(text: string): void {
    const { state } = this.view;
    const pos = state.selection.main.head;
    const line = state.doc.lineAt(pos);
    const atLineStart = line.text.slice(0, pos - line.from).trim() === '';
    const insert = atLineStart ? text : `\n${text}`;
    this.view.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length } });
    this.view.focus();
  }
}
