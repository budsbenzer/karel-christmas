import type { LevelDef, World } from './world';

/**
 * What a level asks for, from its `# Ziel:` header:
 *   sammeln    – pick up every item (nothing left on the floor)
 *   ziel       – reach a goal tile (star)
 *   abliefern  – every item lies on a goal tile
 *   (missing)  – free play, no win condition
 */
export type GoalKind = 'sammeln' | 'ziel' | 'abliefern' | 'keins';

export function goalOf(level: LevelDef): GoalKind {
  const z = (level.meta['ziel'] ?? '').trim().toLowerCase();
  if (z.startsWith('sammel') || z.startsWith('alles')) return 'sammeln';
  if (z.startsWith('ziel') || z.startsWith('stern')) return 'ziel';
  if (z.startsWith('abliefer') || z.startsWith('bring')) return 'abliefern';
  return 'keins';
}

export function goalText(goal: GoalKind): string {
  switch (goal) {
    case 'sammeln':
      return 'Sammle alles ein, was auf dem Boden liegt.';
    case 'ziel':
      return 'Fahre zum leuchtenden Stern.';
    case 'abliefern':
      return 'Bringe alle Sachen zum leuchtenden Stern.';
    case 'keins':
      return 'Freies Spiel – probiere aus, was du willst!';
  }
}

export function goalMet(goal: GoalKind, w: World): boolean {
  if (w.fallen) return false;
  switch (goal) {
    case 'keins':
      return false;
    case 'ziel':
      return w.here().goal;
    case 'sammeln':
      return w.tiles.every((row) => row.every((t) => t.items.length === 0));
    case 'abliefern':
      return w.bag.length === 0 && w.tiles.every((row) => row.every((t) => t.goal || t.items.length === 0));
  }
}
