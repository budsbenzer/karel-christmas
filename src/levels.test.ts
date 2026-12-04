import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { runAll } from './lang/interpreter';
import { parse } from './lang/parser';
import { goalMet, goalOf } from './world/goals';
import { parseLevel } from './world/levelParser';
import { World } from './world/world';

const dir = new URL('../levels/', import.meta.url);
const load = (f: string) => parseLevel(readFileSync(new URL(f, dir), 'utf8'));

/** Reference solutions: every level must be solvable. */
const SOLUTIONS: Record<string, string> = {
  '01-erste-schritte.txt': 'WIEDERHOLE 4 MAL VOR ENDE',
  '02-um-die-ecke.txt': 'VOR VOR RECHTS VOR VOR VOR',
  '03-zuckerstangen.txt': 'WIEDERHOLE 6 MAL VOR NIMM ENDE',
  '04-kistenberg.txt': 'VOR ABBAU ABBAU VOR VOR VOR',
};

describe('levels', () => {
  const files = readdirSync(dir).filter((f) => f.endsWith('.txt'));

  it.each(files)('%s parses and its starter code parses', (f) => {
    const l = load(f);
    expect(() => parse(l.meta['code'] ?? '')).not.toThrow();
  });

  it.each(Object.entries(SOLUTIONS))('%s is solvable', (f, src) => {
    const l = load(f);
    const w = new World(l);
    // Stop as soon as the goal is met, like the game does.
    const gen = runAll(parse(src), w);
    expect(gen.outcome).toBe('fertig');
    expect(goalMet(goalOf(l), w)).toBe(true);
  });
});
