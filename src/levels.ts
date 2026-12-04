import { parseLevelVariants } from './world/levelParser';
import type { LevelDef } from './world/world';

/** All levels in /levels, sorted by file name (prefix them with numbers). */
const files = import.meta.glob('../levels/*.txt', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

export interface LevelEntry {
  id: string;
  /** One or more maps; with several, each run picks one at random. */
  variants: LevelDef[];
  def: LevelDef;
}

export const LEVELS: LevelEntry[] = Object.keys(files)
  .sort()
  .map((path) => {
    const variants = parseLevelVariants(files[path]);
    return { id: path.replace(/^.*\/|\.txt$/g, ''), variants, def: variants[0] };
  });
