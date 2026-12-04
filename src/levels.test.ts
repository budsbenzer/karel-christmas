import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { Interpreter } from './lang/interpreter';
import { parse } from './lang/parser';
import { goalMet, goalOf } from './world/goals';
import { parseLevelVariants } from './world/levelParser';
import { World, type LevelDef } from './world/world';

const dir = new URL('../levels/', import.meta.url);
const load = (f: string) => parseLevelVariants(readFileSync(new URL(f, dir), 'utf8'));

/** Run like the game: stop with success as soon as the goal is met after an action. */
function solves(src: string, level: LevelDef): boolean {
  const w = new World(level);
  const goal = goalOf(level);
  const gen = new Interpreter(parse(src), w).run();
  try {
    for (let r = gen.next(); !r.done; r = gen.next()) if (r.value.kind === 'action' && goalMet(goal, w)) return true;
  } catch {
    return false;
  }
  return false;
}

const FOLLOW_PATH = `
  WENN FREI VORN DANN VOR
  SONST
    WENN FREI LINKS DANN LINKS SONST RECHTS ENDE
  ENDE`;

/** Reference solutions: every variant of every level must be solvable. */
const SOLUTIONS: Record<string, string> = {
  '01-erste-schritte.txt': 'VOR VOR VOR VOR',
  '02-um-die-ecke.txt': 'VOR VOR RECHTS VOR VOR VOR',
  '03-zuckerstangen.txt': 'WIEDERHOLE 6 MAL VOR NIMM ENDE',
  '04-post-fuer-den-stern.txt': 'VOR VOR NIMM VOR RECHTS VOR VOR LEGE AB',
  '05-kistenberg.txt': 'VOR ABBAU ABBAU VOR VOR VOR',
  '06-kistentreppe.txt': 'VOR VOR BAUE BAUE VOR VOR',
  '07-schneetreppe.txt': 'ANWEISUNG Stufe VOR RECHTS VOR LINKS ENDE WIEDERHOLE 4 MAL Stufe ENDE VOR',
  '08-lebkuchen-lotterie.txt': 'WIEDERHOLE 7 MAL VOR WENN ETWAS AUF BODEN DANN NIMM ENDE ENDE',
  '09-bis-zur-wand.txt': 'SOLANGE FREI VORN MACHE VOR ENDE',
  '10-verschneiter-pfad.txt': `SOLANGE NICHT ZIEL ERREICHT MACHE ${FOLLOW_PATH} ENDE`,
  '11-geschenke-express.txt': `
    SOLANGE FREI VORN MACHE
      SOLANGE ETWAS AUF BODEN MACHE NIMM ENDE
      VOR
    ENDE
    SOLANGE ETWAS IN TASCHE MACHE LEGE AB ENDE`,
  '12-grosse-bescherung.txt': `
    SOLANGE NICHT ZIEL ERREICHT MACHE
      SOLANGE ETWAS AUF BODEN MACHE NIMM ENDE
      ${FOLLOW_PATH}
    ENDE
    SOLANGE ETWAS IN TASCHE MACHE LEGE AB ENDE`,
  '13-labyrinth.txt': `
    SOLANGE NICHT ZIEL ERREICHT MACHE
      WENN FREI RECHTS DANN
        RECHTS
        VOR
      SONST
        WENN FREI VORN DANN VOR SONST LINKS ENDE
      ENDE
    ENDE`,
};

/** Starter code that must NOT solve the level (so the level really teaches something). */
const NOT_SOLVED_BY_STARTER = ['01-erste-schritte.txt', '03-zuckerstangen.txt', '08-lebkuchen-lotterie.txt', '09-bis-zur-wand.txt', '10-verschneiter-pfad.txt', '13-labyrinth.txt'];

describe('levels', () => {
  const files = readdirSync(dir).filter((f) => f.endsWith('.txt'));

  it.each(files)('%s parses, variants share size, starter code parses', (f) => {
    const variants = load(f);
    for (const v of variants) {
      expect([v.width, v.height]).toEqual([variants[0].width, variants[0].height]);
    }
    expect(() => parse(variants[0].meta['code'] ?? '')).not.toThrow();
  });

  it('every numbered level has a solution', () => {
    // 9x levels are free play without a task.
    expect(Object.keys(SOLUTIONS).sort()).toEqual(files.filter((f) => /^\d\d-/.test(f) && !f.startsWith('9')).sort());
  });

  it.each(Object.entries(SOLUTIONS))('%s is solvable in every variant', (f, src) => {
    for (const v of load(f)) expect(solves(src, v)).toBe(true);
  });

  it.each(NOT_SOLVED_BY_STARTER)('%s is not solved by its starter code', (f) => {
    const variants = load(f);
    expect(variants.some((v) => !solves(v.meta['code'] ?? '', v))).toBe(true);
  });

  it('variant levels need loops: a fixed program fails on some variant', () => {
    // Hand-solving variant 1 of "Bis zur Wand" fails on the others.
    const variants = load('09-bis-zur-wand.txt');
    expect(solves('VOR VOR VOR VOR', variants[0])).toBe(true);
    expect(variants.every((v) => solves('VOR VOR VOR VOR', v))).toBe(false);
  });
});
