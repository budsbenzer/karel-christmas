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
 *   *  goal tile
 */

const ROBOT_DIRS: Record<string, Dir> = { '^': 0, R: 0, '>': 1, v: 2, '<': 3 };
const ITEMS: Record<string, ItemKind> = { z: 'zuckerstange', l: 'lebkuchen', g: 'geschenk' };

export class LevelParseError extends Error {}

function floor(): Tile {
  return { kind: 'boden', blocks: 0, items: [], goal: false };
}

function parseCell(ch: string, x: number, y: number): { tile: Tile; robot?: RobotState } {
  const t = floor();
  if (ch === '.') return { tile: t };
  if (ch === '#') return { tile: { ...t, kind: 'wand' } };
  if (ch === 'T') return { tile: { ...t, kind: 'baum' } };
  if (ch === '_') return { tile: { ...t, kind: 'abgrund' } };
  if (ch === '*') return { tile: { ...t, goal: true } };
  if (ch in ITEMS) return { tile: { ...t, items: [ITEMS[ch]] } };
  if (ch >= '1' && ch <= '9') return { tile: { ...t, blocks: Number(ch) } };
  if (ch in ROBOT_DIRS) return { tile: t, robot: { x, y, dir: ROBOT_DIRS[ch] } };
  throw new LevelParseError(`Unbekanntes Zeichen '${ch}' in Zeile ${y + 1}, Spalte ${x + 1}`);
}

export function parseLevel(text: string): LevelDef {
  const meta: Record<string, string> = {};
  const rows: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const header = /^#\s+([^:]+):(.*)$/.exec(line);
    if (header) {
      const key = header[1].trim().toLowerCase();
      // Code keeps its indentation (only the space after the colon is dropped); repeated lines are joined.
      const value = key === 'code' ? header[2].replace(/^ /, '') : header[2].trim();
      if (key in meta && key === 'code') meta[key] += `\n${value}`;
      else if (key in meta && key === 'aufgabe') meta[key] += ` ${value}`;
      else meta[key] = value;
    } else if (line.trim() !== '') {
      rows.push(line.trim());
    }
  }
  if (rows.length === 0) throw new LevelParseError('Level hat keine Karte');

  const width = Math.max(...rows.map((r) => r.length));
  let start: RobotState | undefined;
  const tiles = rows.map((row, y) =>
    Array.from(row.padEnd(width, '_'), (ch, x) => {
      const { tile, robot } = parseCell(ch, x, y);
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
