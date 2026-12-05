import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeCompletion,
  completionStatus,
  hasNextSnippetField,
  moveCompletionSelection,
  nextSnippetField,
  selectedCompletion,
  snippet,
  snippetCompletion,
  type Completion,
  type CompletionContext,
} from '@codemirror/autocomplete';
import {
  cursorCharLeft,
  cursorCharRight,
  cursorGroupBackward,
  cursorGroupForward,
  cursorLineDown,
  cursorLineEnd,
  cursorLineStart,
  cursorLineUp,
  defaultKeymap,
  deleteLine,
  deleteCharBackward,
  deleteCharForward,
  deleteGroupBackward,
  deleteGroupForward,
  history,
  historyKeymap,
  indentLess,
  indentSelection,
  undo,
} from '@codemirror/commands';
import {
  HighlightStyle,
  IndentContext,
  StreamLanguage,
  getIndentation,
  indentOnInput,
  indentString,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import { Compartment, EditorState, Prec, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, drawSelection, keymap, lineNumbers, type DecorationSet, type Command } from '@codemirror/view';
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
  snippetCompletion('WIEDERHOLE ${1:3} MAL\n\t${}\nENDE', { label: 'WIEDERHOLE … MAL', type: 'keyword', detail: 'Schleife', boost: 2 }),
  snippetCompletion('WIEDERHOLE IMMER\n\t${}\nENDE', { label: 'WIEDERHOLE IMMER', type: 'keyword', detail: 'Schleife', boost: 1 }),
  snippetCompletion('WENN ${FREI VORN} DANN\n\t${}\nENDE', { label: 'WENN … DANN', type: 'keyword', detail: 'Abfrage', boost: 2 }),
  snippetCompletion('WENN ${FREI VORN} DANN\n\t${}\nSONST\n\t${}\nENDE', { label: 'WENN … SONST', type: 'keyword', detail: 'Abfrage', boost: 1 }),
  snippetCompletion('SOLANGE ${FREI VORN} MACHE\n\t${}\nENDE', { label: 'SOLANGE … MACHE', type: 'keyword', detail: 'Schleife', boost: 2 }),
  snippetCompletion('ANWEISUNG ${Name}\n\t${}\nENDE', { label: 'ANWEISUNG', type: 'keyword', detail: 'neues Wort', boost: 1 }),
];

/** What an option is matched against: the label up to a "…" placeholder, normalized (WIEDERHOLE … MAL → WIEDERHOLE). */
const matchKey = (label: string) => normalize(label).replace(/\s*….*$/, '');
const squash = (text: string) => normalize(text).replace(/\s+/g, ' ');

/**
 * Suggestions that understand multi-word phrases: typing "wiederhole i" offers WIEDERHOLE IMMER
 * and replaces both words, "wenn frei l" offers FREI LINKS and replaces "frei l".
 * The longest run of up to three words before the cursor that starts some option wins.
 */
function completions(ctx: CompletionContext) {
  const line = ctx.state.doc.lineAt(ctx.pos);
  const before = line.text.slice(0, ctx.pos - line.from);
  if (!/[A-Za-zÄÖÜäöüß_]\s?$/.test(before) && !ctx.explicit) return null;
  const own = [...ctx.state.doc.toString().matchAll(/ANWEISUNG\s+([A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*)/gi)].map((m) =>
    word(m[1], 'variable', 'eigene Anweisung'),
  );
  const all = [...BASE_COMPLETIONS, ...own];

  // Start offsets of the last three words (and the cursor itself, for explicit requests).
  const starts = [...before.matchAll(/[A-Za-zÄÖÜäöüß_][A-Za-z0-9ÄÖÜäöüß_]*/g)].map((m) => m.index!).slice(-3);
  for (const start of starts) {
    const typed = squash(before.slice(start));
    const options = all.filter((o) => matchKey(o.label).startsWith(typed) || (typed.startsWith(matchKey(o.label)) && typed === matchKey(o.label)));
    if (options.length) return { from: line.from + start, options, filter: false };
  }
  return ctx.explicit ? { from: ctx.pos, options: all, filter: false } : null;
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

// ---- Keys ----

/**
 * Enter with the suggestion list open: take the suggestion if it completes something
 * ("wied" → WIEDERHOLE … MAL). If a plain word is already complete ("vor" with VOR selected),
 * just close the list and fall through to a normal new line. Block templates always expand,
 * so a fully typed "wiederhole immer" + Enter still gets its body line and ENDE.
 */
const enterAccepts: Command = (view) => {
  if (completionStatus(view.state) !== 'active') return false;
  const sel = selectedCompletion(view.state);
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  const before = squash(line.text.slice(0, head - line.from));
  const isTemplate = !!sel && typeof sel.apply === 'function';
  // Already typed out in full (also multi-word, e.g. "etwas auf boden")?
  const key = sel ? matchKey(sel.label) : '';
  const complete = !!sel && !isTemplate && (before === key || before.endsWith(` ${key}`));
  if (complete) {
    closeCompletion(view);
    return false;
  }
  return acceptCompletion(view);
};

/**
 * Enter inside a block template's header (e.g. after typing the count in WIEDERHOLE 5 MAL):
 * jump into the block body instead of breaking the header line.
 */
const enterInSnippetHeader: Command = (view) => {
  if (!hasNextSnippetField(view.state)) return false;
  const line = view.state.doc.lineAt(view.state.selection.main.head).text;
  if (!/^\s*(WIEDERHOLE|WENN|SOLANGE|ANWEISUNG)\b/i.test(line)) return false;
  return nextSnippetField(view);
};

/** Tab: take a suggestion if the list is open, otherwise move the line to its natural indentation. */
const tabCommand: Command = (view) => acceptCompletion(view) || indentSelection(view);

/** Up/down move in the suggestion list while it is open, otherwise move the cursor. */
const orCompletion = (inList: Command, otherwise: Command): Command => (view) => inList(view) || otherwise(view);

const editorKeymap = keymap.of([
  { key: 'Enter', run: (view) => enterAccepts(view) || enterInSnippetHeader(view) },
  { key: 'Tab', run: tabCommand },
  { key: 'Shift-Tab', run: indentLess },
  { key: 'ArrowDown', run: moveCompletionSelection(true) },
  { key: 'ArrowUp', run: moveCompletionSelection(false) },
  { key: 'Escape', run: closeCompletion },
  // Emacs-style movement and editing.
  { key: 'Ctrl-f', run: cursorCharRight, preventDefault: true },
  { key: 'Ctrl-b', run: cursorCharLeft, preventDefault: true },
  { key: 'Alt-f', run: cursorGroupForward, preventDefault: true },
  { key: 'Alt-b', run: cursorGroupBackward, preventDefault: true },
  // Line down/up: C-n/C-p where the browser lets them through (it may keep them for
  // "new window" / "print"), M-n/M-p as an alternative that always works.
  { key: 'Ctrl-n', run: orCompletion(moveCompletionSelection(true), cursorLineDown), preventDefault: true },
  { key: 'Ctrl-p', run: orCompletion(moveCompletionSelection(false), cursorLineUp), preventDefault: true },
  { key: 'Alt-n', run: orCompletion(moveCompletionSelection(true), cursorLineDown), preventDefault: true },
  { key: 'Alt-p', run: orCompletion(moveCompletionSelection(false), cursorLineUp), preventDefault: true },
  { key: 'Ctrl-a', run: cursorLineStart, preventDefault: true },
  { key: 'Ctrl-e', run: cursorLineEnd, preventDefault: true },
  { key: 'Ctrl-d', run: deleteCharForward, preventDefault: true },
  { key: 'Ctrl-h', run: deleteCharBackward, preventDefault: true },
  { key: 'Alt-d', run: deleteGroupForward, preventDefault: true },
  { key: 'Ctrl-Alt-h', run: deleteGroupBackward, preventDefault: true },
]);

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
      autocompletion({ override: [completions], icons: false, defaultKeymap: false }),
      Prec.high(editorKeymap),
      keymap.of([...defaultKeymap, ...historyKeymap]),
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

  // ---- Touch command bar (phones): inserts that work without the on-screen keyboard ----

  /**
   * Move the cursor onto a line of its own (the current one if it is empty, else a new,
   * correctly indented line after it), ready for a command or block.
   */
  private freshLine(): void {
    const { state } = this.view;
    const line = state.doc.lineAt(state.selection.main.head);
    if (line.text.trim() === '') {
      const indent = indentString(state, getIndentation(state, line.from) ?? 0);
      this.view.dispatch({ changes: { from: line.from, to: line.to, insert: indent }, selection: { anchor: line.from + indent.length } });
      return;
    }
    // An empty line right below (like the body of a block just inserted) is taken as it is.
    if (line.number < state.doc.lines) {
      const next = state.doc.line(line.number + 1);
      if (next.text.trim() === '' && next.length > 0) {
        this.view.dispatch({ selection: { anchor: next.to } });
        return;
      }
    }
    const cx = new IndentContext(state, { simulateBreak: line.to, simulateDoubleBreak: false });
    const indent = `\n${indentString(state, getIndentation(cx, line.to) ?? 0)}`;
    this.view.dispatch({ changes: { from: line.to, insert: indent }, selection: { anchor: line.to + indent.length }, userEvent: 'input' });
  }

  /** A command (VOR, LEGE AB …) on its own line. */
  insertCommand(text: string): void {
    this.freshLine();
    this.view.dispatch(this.view.state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input' });
  }

  /** A block template ("WIEDERHOLE ${1:3} MAL\n\t${}\nENDE") with its fields, on its own line. */
  insertBlock(template: string): void {
    this.freshLine();
    const pos = this.view.state.selection.main.head;
    snippet(template)(this.view, null as unknown as Completion, pos, pos);
    this.view.dispatch({ scrollIntoView: true });
  }

  /** A word inside a line (a condition, NICHT, UND …), replacing a selected template field. */
  insertWord(text: string): void {
    const { state } = this.view;
    const { from, to } = state.selection.main;
    const before = state.sliceDoc(Math.max(0, from - 1), from);
    const after = state.sliceDoc(to, to + 1);
    const insert = `${before && !/\s/.test(before) ? ' ' : ''}${text}${after && !/\s/.test(after) ? ' ' : ''}`;
    this.view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: 'input' });
  }

  undo(): void {
    undo(this.view);
  }

  deleteLine(): void {
    deleteLine(this.view);
  }

  /** Put the cursor at the end of the program (before anything was tapped, it sits at the very start). */
  cursorToEnd(): void {
    const end = this.view.state.doc.length;
    this.view.dispatch({ selection: { anchor: end }, scrollIntoView: true });
  }
}
