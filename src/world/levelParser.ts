import type { Dir, ItemKind, LevelDef, RobotState, Tile } from './world';

/*
 * Level text format:
 *
 *   # Titel: Die erste Zuckerstange      <- header lines: "# Key: value" (hash, space)
 *   # Ziel: sammeln                      <- sammeln | ziel | abliefern (see goals.ts)
 *   # Aufgabe: Hol dir die Zuckerstange! <- task text shown to the kids (optional)
 *   # Code: VOR                          <- starter code; repeat the header for more lines
 *   #####                                <- grid lines: no spaces
 *   #>.z#
 *   #####
 *
 * Legend:
 *   #  wall          T  tree (blocks like a wall)
 *   .  floor         _  abyss (falls off the island)
 *   ^ > v <  robot facing N/E/S/W (R = ^)
 *   z  candy cane    l  gingerbread    g  gift
 *   1-9  stack of n blocks (crates)
 *   *  goal tile     S  snowman (blocks like a wall)
 *
 * More headers:
 *   # Tipp: ...                 hint, shown on request
 *   # Zeichen: A = *2, B = zzz  custom cells combining the base characters above,
 *                               e.g. a star on two crates, or three candy canes on one tile
 *
 * Variants: several maps separated by a line "---". The game picks one at random on each run,
 * so only programs with loops and conditions solve the level reliably.
 */

const ROBOT_DIRS: Record<string, Dir> = { '^': 0, R: 0, '>': 1, v: 2, '<': 3 };
const ITEMS: Record<string, ItemKind> = { z: 'zuckerstange', l: 'lebkuchen', g: 'geschenk' };

export class LevelParseError extends Error {}

function floor(): Tile {
  return { kind: 'boden', blocks: 0, items: [], goal: false };
}

type Custom = Record<string, string>;

function parseCell(ch: string, x: number, y: number, custom: Custom): { tile: Tile; robot?: RobotState } {
  const t = floor();
  if (ch === '.') return { tile: t };
  if (ch === '#') return { tile: { ...t, kind: 'wand' } };
  if (ch === 'T') return { tile: { ...t, kind: 'baum' } };
  if (ch === 'S') return { tile: { ...t, kind: 'schneemann' } };
  if (ch === '_') return { tile: { ...t, kind: 'abgrund' } };
  if (ch === '*') return { tile: { ...t, goal: true } };
  if (ch in ITEMS) return { tile: { ...t, items: [ITEMS[ch]] } };
  if (ch >= '1' && ch <= '9') return { tile: { ...t, blocks: Number(ch) } };
  if (ch in ROBOT_DIRS) return { tile: t, robot: { x, y, dir: ROBOT_DIRS[ch] } };
  if (ch in custom) {
    let robot: RobotState | undefined;
    for (const c of custom[ch]) {
      if (c === '*') t.goal = true;
      else if (c in ITEMS) t.items.push(ITEMS[c]);
      else if (c >= '1' && c <= '9') t.blocks = Number(c);
      else if (c in ROBOT_DIRS) robot = { x, y, dir: ROBOT_DIRS[c] };
      else if (c !== '.') throw new LevelParseError(`Zeichen '${ch}': '${c}' ist hier nicht erlaubt`);
    }
    return { tile: t, robot };
  }
  throw new LevelParseError(`Unbekanntes Zeichen '${ch}' in Zeile ${y + 1}, Spalte ${x + 1}`);
}

function parseCustom(spec: string | undefined): Custom {
  const custom: Custom = {};
  for (const part of (spec ?? '').split(',')) {
    const m = /^\s*(\S)\s*=\s*(\S+)\s*$/.exec(part);
    if (m) custom[m[1]] = m[2];
    else if (part.trim()) throw new LevelParseError(`Zeichen-Angabe '${part.trim()}' verstehe ich nicht (Beispiel: A = *2)`);
  }
  return custom;
}

function parseGrid(rows: string[], meta: Record<string, string>, custom: Custom): LevelDef {
  const width = Math.max(...rows.map((r) => r.length));
  let start: RobotState | undefined;
  const tiles = rows.map((row, y) =>
    Array.from(row.padEnd(width, '_'), (ch, x) => {
      const { tile, robot } = parseCell(ch, x, y, custom);
      if (robot) {
        if (start) throw new LevelParseError('Level hat mehr als einen Roboter');
        start = robot;
      }
      return tile;
    }),
  );
  if (!start) throw new LevelParseError('Level hat keinen Roboter (^ > v < oder R)');
  return { title: meta['titel'] ?? 'Ohne Titel', meta, width, height: rows.length, tiles, start };
}

/** All variants of a level file (usually just one). */
export function parseLevelVariants(text: string): LevelDef[] {
  const meta: Record<string, string> = {};
  const grids: string[][] = [[]];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const header = /^#\s+([^:]+):(.*)$/.exec(line);
    if (header) {
      const key = header[1].trim().toLowerCase();
      // Code keeps its indentation (only the space after the colon is dropped); repeated lines are joined.
      const value = key === 'code' ? header[2].replace(/^ /, '') : header[2].trim();
      if (key in meta && key === 'code') meta[key] += `\n${value}`;
      else if (key in meta && (key === 'aufgabe' || key === 'tipp')) meta[key] += ` ${value}`;
      else if (key in meta && key === 'zeichen') meta[key] += `, ${value}`;
      else meta[key] = value;
    } else if (/^---/.test(line.trim())) {
      grids.push([]);
    } else if (line.trim() !== '') {
      grids[grids.length - 1].push(line.trim());
    }
  }
  const nonEmpty = grids.filter((g) => g.length);
  if (nonEmpty.length === 0) throw new LevelParseError('Level hat keine Karte');
  const custom = parseCustom(meta['zeichen']);
  return nonEmpty.map((rows) => parseGrid(rows, meta, custom));
}

/** The first (or only) variant of a level file. */
export function parseLevel(text: string): LevelDef {
  return parseLevelVariants(text)[0];
}
