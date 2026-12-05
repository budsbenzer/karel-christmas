import { EditorView } from '@codemirror/view';
import type { CodeEditor } from './editor';

/**
 * Phone support. Laptops and tablets keep the side-by-side layout untouched; on phones the
 * body gets a `data-layout`:
 *
 *   stapel  – portrait phone: world above, program below
 *   kompakt – landscape phone: side by side, but with a slimmer program pane
 *
 * plus `data-view` (welt / beides / code: which panes are shown) and `data-tastatur`
 * while the on-screen keyboard is open. The app is sized to the visible part of the
 * screen (the visual viewport), so the keyboard never covers the editor.
 */

export type View = 'welt' | 'beides' | 'code';
export type Layout = '' | 'stapel' | 'kompakt';

/** The command bar: what a tap inserts. `${…}` are template fields (as in the autocomplete). */
const KEYS: { label: string; kind: 'cmd' | 'block' | 'word'; text?: string }[] = [
  { label: 'VOR', kind: 'cmd' },
  { label: 'LINKS', kind: 'cmd' },
  { label: 'RECHTS', kind: 'cmd' },
  { label: 'ZURÜCK', kind: 'cmd' },
  { label: 'NIMM', kind: 'cmd' },
  { label: 'LEGE AB', kind: 'cmd' },
  { label: 'BAUE', kind: 'cmd' },
  { label: 'ABBAU', kind: 'cmd' },
  { label: 'JUBEL', kind: 'cmd' },
  { label: 'WIEDERHOLE … MAL', kind: 'block', text: 'WIEDERHOLE ${1:3} MAL\n\t${}\nENDE' },
  { label: 'WIEDERHOLE IMMER', kind: 'block', text: 'WIEDERHOLE IMMER\n\t${}\nENDE' },
  { label: 'WENN … DANN', kind: 'block', text: 'WENN ${FREI VORN} DANN\n\t${}\nENDE' },
  { label: 'WENN … SONST', kind: 'block', text: 'WENN ${FREI VORN} DANN\n\t${}\nSONST\n\t${}\nENDE' },
  { label: 'SOLANGE … MACHE', kind: 'block', text: 'SOLANGE ${FREI VORN} MACHE\n\t${}\nENDE' },
  { label: 'ANWEISUNG', kind: 'block', text: 'ANWEISUNG ${Name}\n\t${}\nENDE' },
  { label: 'FREI VORN', kind: 'word' },
  { label: 'FREI LINKS', kind: 'word' },
  { label: 'FREI RECHTS', kind: 'word' },
  { label: 'WAND VORN', kind: 'word' },
  { label: 'KISTE VORN', kind: 'word' },
  { label: 'ETWAS AUF BODEN', kind: 'word' },
  { label: 'TASCHE LEER', kind: 'word' },
  { label: 'ZIEL ERREICHT', kind: 'word' },
  { label: 'BLICK NACH NORDEN', kind: 'word' },
  { label: 'NICHT', kind: 'word' },
  { label: 'UND', kind: 'word' },
  { label: 'ODER', kind: 'word' },
];

/** Keyboard counts as open when the visible height shrinks by at least this much. */
const KEYBOARD_MIN_PX = 150;

export class Mobile {
  layout: Layout = '';
  view: View;
  /** Has the user put the cursor somewhere in this level's program yet? */
  private cursorPlaced = false;
  /** Tallest visible height seen at the current width (= height without keyboard). */
  private fullHeight = 0;
  private lastWidth = 0;
  private layoutWidth = 0;
  private readonly coarse = matchMedia('(pointer: coarse)');

  constructor(
    private readonly editor: CodeEditor,
    private readonly store: { get(k: string): string | null; set(k: string, v: string): void },
    /** Called after the layout or view changed (e.g. to re-frame the camera). */
    private readonly onChange: () => void,
  ) {
    const saved = store.get('ansicht');
    this.view = saved === 'welt' || saved === 'code' ? saved : 'beides';

    document.querySelectorAll<HTMLButtonElement>('#view-switch button').forEach((b) =>
      b.addEventListener('click', () => this.setView(b.dataset.view as View)),
    );
    this.buildKeybar();
    // The task is cut to two lines on phones: tap it to read it all.
    document.getElementById('task')!.addEventListener('click', (e) => {
      if (this.active && !(e.target as HTMLElement).closest('button')) document.getElementById('task')!.classList.toggle('open');
    });

    const content = editor.view.contentDOM;
    content.addEventListener('focus', () => {
      this.cursorPlaced = true;
      this.measure();
    });
    content.addEventListener('blur', () => this.measure());

    const update = () => {
      this.updateLayout();
      this.measure();
    };
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    screen.orientation?.addEventListener?.('change', update);
    window.visualViewport?.addEventListener('resize', () => this.measure());
    window.visualViewport?.addEventListener('scroll', () => this.measure());
    this.coarse.addEventListener?.('change', update);
    update();
    this.applyView();
  }

  get active(): boolean {
    return this.layout !== '';
  }

  /** A new level was loaded: the next tap on the command bar appends at the end again. */
  levelLoaded(): void {
    this.cursorPlaced = false;
  }

  setView(v: View, remember = true): void {
    if (v === this.view) return;
    this.view = v;
    if (remember) this.store.set('ansicht', v);
    if (v === 'welt') this.closeKeyboard();
    this.applyView();
  }

  /** Before the program runs: close the keyboard and make sure the world is visible. */
  beforeRun(): void {
    if (!this.active) return;
    this.closeKeyboard();
    this.showWorld();
  }

  /** The world shows something important (win, crash): bring it on screen. */
  showWorld(): void {
    if (this.active && this.view === 'code') this.setView('beides');
  }

  /** An error is marked in the program: bring it on screen. */
  showCode(): void {
    if (this.active && this.view === 'welt') this.setView('beides');
  }

  closeKeyboard(): void {
    this.editor.view.contentDOM.blur();
  }

  private applyView(): void {
    document.body.dataset.view = this.view;
    document.querySelectorAll<HTMLButtonElement>('#view-switch button').forEach((b) =>
      b.classList.toggle('active', b.dataset.view === this.view),
    );
    this.onChange();
  }

  private updateLayout(): void {
    const w = window.innerWidth;
    // The keyboard only ever changes the height: while typing, keep the layout as it is.
    if (w === this.layoutWidth && this.editorFocused) return;
    this.layoutWidth = w;
    const portrait = window.innerHeight >= w;
    const phoneSized = Math.min(screen.width, screen.height) <= 500;
    const layout: Layout = w <= 700 && portrait ? 'stapel' : this.coarse.matches && phoneSized && !portrait ? 'kompakt' : '';
    if (layout === this.layout) return;
    this.layout = layout;
    if (layout) document.body.dataset.layout = layout;
    else delete document.body.dataset.layout;
    this.onChange();
  }

  /** Size the app to the visible area and notice the on-screen keyboard. */
  private measure(): void {
    const vv = window.visualViewport;
    const h = vv ? vv.height : window.innerHeight;
    const w = window.innerWidth;
    if (w !== this.lastWidth) {
      this.lastWidth = w;
      this.fullHeight = 0;
    }
    // With the keyboard open on Android (resizes-content) even innerHeight is small: remember the largest.
    this.fullHeight = Math.max(this.fullHeight, h, this.editorFocused ? 0 : window.innerHeight);
    const root = document.documentElement.style;
    root.setProperty('--app-h', `${Math.round(h)}px`);
    root.setProperty('--app-top', `${Math.round(vv?.offsetTop ?? 0)}px`);
    const keyboard = this.active && this.editorFocused && h < this.fullHeight - KEYBOARD_MIN_PX;
    if (keyboard !== (document.body.dataset.tastatur === '1')) {
      if (keyboard) document.body.dataset.tastatur = '1';
      else delete document.body.dataset.tastatur;
      this.onChange();
      if (keyboard) requestAnimationFrame(() => this.editor.view.dispatch({ scrollIntoView: true }));
    }
  }

  private get editorFocused(): boolean {
    return document.activeElement === this.editor.view.contentDOM;
  }

  private buildKeybar(): void {
    const scroll = document.getElementById('keybar-scroll')!;
    for (const k of KEYS) {
      const b = document.createElement('button');
      b.textContent = k.label;
      b.className = `key-${k.kind}`;
      b.addEventListener('click', () => {
        if (!this.editor.view.state.facet(EditorView.editable)) return;
        if (!this.cursorPlaced) {
          this.editor.cursorToEnd();
          this.cursorPlaced = true;
        }
        if (k.kind === 'cmd') this.editor.insertCommand(k.label);
        else if (k.kind === 'block') this.editor.insertBlock(k.text!);
        else this.editor.insertWord(k.label);
      });
      scroll.append(b);
    }
    const bar = document.getElementById('keybar')!;
    // Tapping the bar must not take the focus from the editor (that would close the keyboard),
    // nor give it focus (that would open it).
    bar.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) e.preventDefault();
    });
    bar.querySelector('[data-act=undo]')!.addEventListener('click', () => this.editor.undo());
    bar.querySelector('[data-act=delete]')!.addEventListener('click', () => this.editor.deleteLine());
    bar.querySelector('[data-act=done]')!.addEventListener('click', () => this.closeKeyboard());
  }
}
