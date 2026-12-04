import { describe, expect, it } from 'vitest';
import { parseLevel, parseLevelVariants } from './levelParser';
import { World } from './world';
import { goalMet, goalOf } from './goals';

const lvl = (s: string) => new World(parseLevel(s));

describe('parseLevel', () => {
  it('reads header, grid and robot', () => {
    const l = parseLevel('# Titel: Test\n# Ziel: alles\n####\n#>z#\n####\n');
    expect(l.title).toBe('Test');
    expect(l.meta['ziel']).toBe('alles');
    expect(l.width).toBe(4);
    expect(l.height).toBe(3);
    expect(l.start).toEqual({ x: 1, y: 1, dir: 1 });
    expect(l.tiles[1][2].items).toEqual(['zuckerstange']);
  });

  it('rejects unknown characters and missing robot', () => {
    expect(() => parseLevel('#?#')).toThrow(/Unbekanntes Zeichen/);
    expect(() => parseLevel('###')).toThrow(/keinen Roboter/);
  });
});

describe('World', () => {
  it('moves, turns and bumps into walls', () => {
    const w = lvl('#####\n#>..#\n#####');
    expect(w.vor().type).toBe('move');
    expect(w.vor().type).toBe('move');
    expect(w.vor()).toEqual({ type: 'bump', reason: 'wand' });
    expect(w.robot.x).toBe(3);
    w.links();
    expect(w.robot.dir).toBe(0);
    expect(w.isFree(0)).toBe(false);
  });

  it('falls into the abyss', () => {
    const w = lvl('>_');
    expect(w.isFree(1)).toBe(false);
    expect(w.vor().type).toBe('fall');
    expect(w.fallen).toBe(true);
  });

  it('climbs at most one block', () => {
    const w = lvl('>13');
    expect(w.vor()).toMatchObject({ type: 'move', to: { h: 1 } });
    expect(w.vor()).toEqual({ type: 'bump', reason: 'zu-hoch' });
    w.zurueck();
    expect(w.robot.x).toBe(0);
  });

  it('picks up and drops items', () => {
    const w = lvl('>z');
    expect(w.nimm().type).toBe('nothing-here');
    w.vor();
    expect(w.etwasAufBoden()).toBe(true);
    expect(w.nimm()).toMatchObject({ type: 'pick', item: 'zuckerstange' });
    expect(w.etwasAufBoden()).toBe(false);
    expect(w.bag).toEqual(['zuckerstange']);
    expect(w.legeAb().type).toBe('drop');
    expect(w.legeAb().type).toBe('bag-empty');
  });
});

describe('World blocks', () => {
  it('builds and removes crates in front', () => {
    const w = lvl('>.#');
    expect(w.kisteVorn()).toBe(false);
    expect(w.baue()).toEqual({ type: 'build', at: { x: 1, y: 0 }, h: 1 });
    expect(w.kisteVorn()).toBe(true);
    expect(w.vor()).toMatchObject({ type: 'move', to: { h: 1 } });
    expect(w.wandVorn()).toBe(true);
    expect(w.baue()).toEqual({ type: 'build-fail', reason: 'wand' });
    w.links();
    w.links();
    expect(w.abbau()).toEqual({ type: 'build-fail', reason: 'keine-kiste' });
  });
});

describe('goals', () => {
  it('reads multi-line code headers', () => {
    const l = parseLevel('# Code: VOR\n# Code:   LINKS\n>.');
    expect(l.meta['code']).toBe('VOR\n  LINKS');
  });

  it('checks sammeln / ziel / abliefern', () => {
    const s = lvl('# Ziel: sammeln\n>z');
    expect(goalMet(goalOf(s.level), s)).toBe(false);
    s.vor();
    s.nimm();
    expect(goalMet('sammeln', s)).toBe(true);

    const z = lvl('# Ziel: Ziel erreichen\n>*');
    expect(goalOf(z.level)).toBe('ziel');
    z.vor();
    expect(goalMet('ziel', z)).toBe(true);

    const a = lvl('# Ziel: abliefern\n>g*');
    a.vor();
    a.nimm();
    expect(goalMet('abliefern', a)).toBe(false);
    a.vor();
    expect(goalMet('abliefern', a)).toBe(false); // still in the bag
    a.legeAb();
    expect(goalMet('abliefern', a)).toBe(true);
  });
});

describe('level variants and custom cells', () => {
  it('splits variants on --- and applies custom characters', () => {
    const v = parseLevelVariants('# Zeichen: A = *2, B = zzl\n>AB\n---\n>.A');
    expect(v).toHaveLength(2);
    expect(v[0].tiles[0][1]).toMatchObject({ goal: true, blocks: 2 });
    expect(v[0].tiles[0][2].items).toEqual(['zuckerstange', 'zuckerstange', 'lebkuchen']);
    expect(v[1].tiles[0][2].goal).toBe(true);
  });

  it('snowmen block like walls', () => {
    const w = lvl('>S');
    expect(w.vor()).toEqual({ type: 'bump', reason: 'wand' });
    expect(w.wandVorn()).toBe(true);
  });
});
