import { describe, expect, it } from 'vitest';
import { parseLevel } from '../world/levelParser';
import { World } from '../world/world';
import { LangError, RunError } from './errors';
import { Interpreter, runAll } from './interpreter';
import { lex } from './lexer';
import { parse } from './parser';

const world = (map: string) => new World(parseLevel(map));
const run = (src: string, map: string, limits?: Parameters<typeof runAll>[2]) => {
  const w = world(map);
  const r = runAll(parse(src), w, limits);
  return { ...r, w };
};
const parseError = (src: string): LangError => {
  try {
    parse(src);
  } catch (e) {
    if (e instanceof LangError) return e;
    throw e;
  }
  throw new Error('expected a LangError');
};
const runError = (src: string, map: string): RunError => {
  try {
    run(src, map);
  } catch (e) {
    if (e instanceof RunError) return e;
    throw e;
  }
  throw new Error('expected a RunError');
};

describe('lexer', () => {
  it('normalizes case and umlauts, skips comments and semicolons', () => {
    const t = lex('zurück; Vor -- Kommentar\n// noch einer\nWiederhole 3 mal');
    expect(t.map((x) => x.norm)).toEqual(['ZURUECK', 'VOR', 'WIEDERHOLE', '3', 'MAL', '']);
    expect(t[2].span).toMatchObject({ line: 3, col: 1 });
  });

  it('reports unknown characters with position', () => {
    expect(() => lex('VOR\nVOR!')).toThrow('Zeile 2: Das Zeichen „!“ verstehe ich nicht.');
  });

  it('wants a space between number and word', () => {
    expect(() => lex('WIEDERHOLE 3MAL')).toThrow(/Leerzeichen/);
  });
});

describe('parser', () => {
  it('parses all statement forms', () => {
    const p = parse(`
      ANWEISUNG Umdrehen
        LINKS LINKS
      ENDE
      WIEDERHOLE 2 MAL VOR ENDE
      WENN FREI VORN UND NICHT (ETWAS AUF BODEN ODER WAND VORN) DANN VOR SONST umdrehen ENDE
      SOLANGE NICHT ZIEL ERREICHT MACHE VOR ENDE
      WIEDERHOLE IMMER LEGE AB ENDE
    `);
    expect(p.procedures.get('UMDREHEN')?.body).toHaveLength(2);
    expect(p.main.map((s) => s.type)).toEqual(['repeat', 'if', 'while', 'forever']);
    const iff = p.main[1];
    expect(iff.type === 'if' && iff.cond.type).toBe('and');
  });

  it('accepts optional DEM / DER and spelled-out umlauts', () => {
    expect(() => parse('WENN ETWAS AUF DEM BODEN DANN NIMM ENDE WENN ETWAS IN DER TASCHE DANN LEGE AB ENDE')).not.toThrow();
    expect(() => parse('WENN BLICK NACH SÜDEN DANN ZURUECK ENDE WENN BLICK NACH SUEDEN DANN ZURÜCK ENDE')).not.toThrow();
  });

  it('allows calling a procedure before it is defined', () => {
    expect(() => parse('HUEPFEN\nANWEISUNG HÜPFEN VOR ENDE')).not.toThrow();
  });

  it.each([
    ['WIEDERHOLE 3 MAL\n  VOR\n', 'Zeile 1: Zu WIEDERHOLE in Zeile 1 fehlt das ENDE.'],
    ['VOR\nENDE', 'Zeile 2: Dieses ENDE gehört zu nichts. Vielleicht ist es eins zu viel?'],
    ['WIEDERHOLE 3\nVOR\nENDE', 'Zeile 2: Nach WIEDERHOLE 3 fehlt das Wort MAL.'],
    ['WIEDERHOLE VOR ENDE', 'Zeile 1: Nach WIEDERHOLE kommt eine Zahl (z. B. WIEDERHOLE 3 MAL) oder IMMER.'],
    ['WENN FREI VORN\nVOR\nENDE', 'Zeile 2: Nach der Bedingung von WENN fehlt DANN (statt „VOR“).'],
    ['SOLANGE FREI VORN VOR ENDE', 'Zeile 1: Nach der Bedingung von SOLANGE fehlt MACHE (statt „VOR“).'],
    ['WENN VOR DANN ENDE', 'Zeile 1: Nach WENN erwarte ich eine Bedingung wie FREI VORN oder ETWAS AUF BODEN, nicht „VOR“.'],
    ['WENN FREI DANN ENDE', 'Zeile 1: Nach FREI kommt VORN, LINKS oder RECHTS.'],
    ['FREI VORN', 'Zeile 1: „FREI“ ist eine Frage (Bedingung). Sie gehört hinter WENN oder SOLANGE.'],
    ['LEGE', 'Zeile 1: Meintest du LEGE AB?'],
    ['VOR\nVRO', 'Zeile 2: Das Wort „VRO“ kenne ich nicht. Meintest du VOR?'],
    ['Tanzen', 'Zeile 1: Das Wort „Tanzen“ kenne ich nicht. Mit ANWEISUNG kannst du es mir beibringen.'],
    ['ANWEISUNG Drehen LINKS ENDE\nDrehn', 'Zeile 2: Das Wort „Drehn“ kenne ich nicht. Meintest du Drehen?'],
    ['ANWEISUNG VOR LINKS ENDE', 'Zeile 1: „VOR“ ist schon ein Wort der Roboter-Sprache. Wähle einen anderen Namen.'],
    ['ANWEISUNG A ENDE\nANWEISUNG a ENDE', 'Zeile 2: Die Anweisung „a“ gibt es schon (Zeile 1).'],
    ['WIEDERHOLE 2 MAL\nANWEISUNG X ENDE\nENDE', 'Zeile 2: Eine ANWEISUNG darf nur ganz außen stehen, nicht innerhalb von WENN, SOLANGE oder WIEDERHOLE.'],
    ['WENN FREI VORN DANN VOR SONST LINKS SONST RECHTS ENDE', 'Zeile 1: SONST gibt es nur innerhalb von WENN … DANN … ENDE (und nur einmal).'],
    ['WENN (FREI VORN DANN VOR ENDE', 'Zeile 1: Hier fehlt eine schließende Klammer „)“.'],
    ['3', 'Zeile 1: Was soll die Zahl 3 hier? Meintest du WIEDERHOLE 3 MAL?'],
  ])('error: %j', (src, message) => {
    expect(parseError(src).message).toBe(message);
  });

  it('error spans point at the offending token', () => {
    const e = parseError('VOR\n  VRO');
    expect(e.span).toMatchObject({ line: 2, col: 3, from: 6, to: 9 });
  });
});

describe('interpreter', () => {
  const corridor = '#######\n#>....#\n#######';

  it('runs commands and repeat loops', () => {
    const { w, outcome, steps } = run('WIEDERHOLE 3 MAL VOR ENDE', corridor);
    expect(outcome).toBe('fertig');
    expect(w.robot.x).toBe(4);
    expect(steps.map((s) => s.kind)).toEqual(['action', 'action', 'action']);
  });

  it('runs while loops with sensor checks', () => {
    const { w, steps } = run('SOLANGE FREI VORN MACHE VOR ENDE', corridor);
    expect(w.robot.x).toBe(5);
    const checks = steps.filter((s) => s.kind === 'check');
    expect(checks.map((c) => c.kind === 'check' && c.value)).toEqual([true, true, true, true, false]);
  });

  it('runs if/else and procedures', () => {
    const src = `
      ANWEISUNG Umdrehen LINKS LINKS ENDE
      WENN WAND VORN DANN VOR SONST Umdrehen ENDE`;
    const { w } = run(src, corridor);
    expect(w.robot.dir).toBe(3);
  });

  it('counts only robot actions, not condition checks', () => {
    const { interp } = run('SOLANGE FREI VORN MACHE VOR ENDE JUBEL', corridor);
    expect(interp.actions).toBe(5); // 4 × VOR + JUBEL; the 5 checks don't count
    expect(interp.steps).toBe(10);
  });

  it('short-circuits UND / ODER', () => {
    const { steps } = run('WENN WAND VORN UND FREI VORN DANN VOR ENDE WENN FREI VORN ODER WAND VORN DANN VOR ENDE', corridor);
    expect(steps.filter((s) => s.kind === 'check')).toHaveLength(2);
  });

  it('collects candy with a classic loop', () => {
    const src = `
      SOLANGE FREI VORN MACHE
        VOR
        SOLANGE ETWAS AUF BODEN MACHE NIMM ENDE
      ENDE`;
    const { w } = run(src, '#######\n#>z.zz#\n#######');
    expect(w.bag).toHaveLength(3);
  });

  it('stops on STOP and forever loops can be left that way', () => {
    const { w, outcome } = run('WIEDERHOLE IMMER WENN WAND VORN DANN STOP ENDE VOR ENDE', corridor);
    expect(outcome).toBe('stop');
    expect(w.robot.x).toBe(5);
  });

  it('reports bumping into a wall after the bump step', () => {
    const gen = new Interpreter(parse('VOR\nVOR'), world('>.#')).run();
    expect(gen.next().value).toMatchObject({ kind: 'action', event: { type: 'move' } });
    expect(gen.next().value).toMatchObject({ kind: 'action', event: { type: 'bump' }, span: { line: 2 } });
    expect(() => gen.next()).toThrow('Zeile 2: Autsch! Vor mir ist eine Wand.');
  });

  it('falling into the abyss is game over', () => {
    const e = runError('VOR', '>_');
    expect(e.gameOver).toBe(true);
    expect(e.kind).toBe('abgrund');
  });

  it.each([
    ['NIMM', '>.', 'Hier liegt nichts, was ich nehmen könnte.'],
    ['LEGE AB', '>.', 'Meine Tasche ist leer. Ich kann nichts ablegen.'],
    ['VOR', '>2', 'Das ist zu hoch für mich! Ich kann nur eine Kiste hoch- oder runterfahren.'],
    ['ZURÜCK', '#>.', 'Autsch! Hinter mir ist eine Wand.'],
    ['BAUE', '>#', 'Auf eine Wand kann ich keine Kiste stellen.'],
    ['ABBAU', '>.', 'Vor mir ist keine Kiste zum Abbauen.'],
  ])('runtime error for %s', (src, map, text) => {
    expect(runError(src, map).text).toBe(text);
  });

  it('catches endless programs', () => {
    expect(runError('WIEDERHOLE IMMER ENDE', '>.').kind).toBe('zu-lange');
    expect(runError('WIEDERHOLE IMMER LINKS ENDE', '>.').kind).toBe('zu-lange');
    expect(runError('ANWEISUNG X X ENDE\nX', '>.').kind).toBe('zu-tief');
  });

  it('exposes loop counters and the call stack while paused', () => {
    const interp = new Interpreter(parse('ANWEISUNG Zwei WIEDERHOLE 2 MAL LINKS ENDE ENDE\nWIEDERHOLE 3 MAL Zwei ENDE'), world('>.'));
    const gen = interp.run();
    gen.next();
    gen.next();
    gen.next(); // 2nd outer iteration, 1st inner
    expect(interp.stack.map((f) => ('i' in f ? `${f.kind}:${f.i}` : `call:${f.name}`))).toEqual(['repeat:2', 'call:Zwei', 'repeat:1']);
  });

  it('BLICK NACH, TASCHE and ZIEL sensors', () => {
    const r = run(
      `SOLANGE NICHT BLICK NACH OSTEN MACHE LINKS ENDE
       WENN TASCHE LEER UND NICHT ETWAS IN TASCHE DANN VOR ENDE
       WENN ZIEL ERREICHT DANN JUBEL ENDE`,
      'v*',
    );
    expect(r.w.robot).toEqual({ x: 1, y: 0, dir: 1 });
    expect(r.steps.at(-1)).toMatchObject({ kind: 'cheer' });
  });
});
