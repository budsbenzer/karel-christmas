import { parseLevel } from './world/levelParser';
import type { LevelDef } from './world/world';

/** All levels in /levels, sorted by file name (prefix them with numbers). */
const files = import.meta.glob('../levels/*.txt', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

export interface LevelEntry {
  id: string;
  def: LevelDef;
}

export const LEVELS: LevelEntry[] = Object.keys(files)
  .sort()
  .map((path) => ({ id: path.replace(/^.*\/|\.txt$/g, ''), def: parseLevel(files[path]) }));
