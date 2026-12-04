// Pure game logic. No rendering here: the renderer animates the events returned by the actions.

/** 0 = Norden, 1 = Osten, 2 = Süden, 3 = Westen. Norden is row-1 (towards the top of the level file). */
export type Dir = 0 | 1 | 2 | 3;
export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;

export type ItemKind = 'zuckerstange' | 'lebkuchen' | 'geschenk';
export type TileKind = 'boden' | 'wand' | 'baum' | 'schneemann' | 'abgrund';

/** Walls, trees and snowmen block the robot. */
export const isSolid = (k: TileKind) => k === 'wand' || k === 'baum' || k === 'schneemann';

export interface Tile {
  kind: TileKind;
  /** Number of stacked blocks (crates). The robot stands on top of them. */
  blocks: number;
  items: ItemKind[];
  goal: boolean;
}

export interface Pos {
  x: number;
  y: number;
}

export interface RobotState extends Pos {
  dir: Dir;
}

export interface LevelDef {
  title: string;
  meta: Record<string, string>;
  width: number;
  height: number;
  tiles: Tile[][]; // [y][x]
  start: RobotState;
}

/** Maximum height difference (in blocks) the robot can climb up or down in one step. */
export const MAX_CLIMB = 1;
/** Highest stack of crates allowed on a tile. */
export const MAX_BLOCKS = 9;

export type BlockReason = 'wand' | 'zu-hoch';
export type BuildFailReason = 'wand' | 'abgrund' | 'zu-hoch' | 'keine-kiste';

export type ActionEvent =
  | { type: 'move'; from: Pos & { h: number }; to: Pos & { h: number } }
  | { type: 'turn'; from: Dir; to: Dir }
  | { type: 'bump'; reason: BlockReason }
  | { type: 'fall'; to: Pos }
  | { type: 'pick'; item: ItemKind; at: Pos & { h: number } }
  | { type: 'drop'; item: ItemKind; at: Pos & { h: number } }
  | { type: 'build'; at: Pos; h: number }
  | { type: 'unbuild'; at: Pos; h: number }
  | { type: 'build-fail'; reason: BuildFailReason }
  | { type: 'nothing-here' }
  | { type: 'bag-empty' };

export class World {
  readonly width: number;
  readonly height: number;
  readonly tiles: Tile[][];
  robot: RobotState;
  bag: ItemKind[] = [];
  fallen = false;

  constructor(readonly level: LevelDef) {
    this.width = level.width;
    this.height = level.height;
    this.tiles = level.tiles.map((row) => row.map((t) => ({ ...t, items: [...t.items] })));
    this.robot = { ...level.start };
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  /** Out-of-bounds counts as abyss: the level is a floating island. */
  tile(x: number, y: number): Tile {
    if (!this.inBounds(x, y)) return { kind: 'abgrund', blocks: 0, items: [], goal: false };
    return this.tiles[y][x];
  }

  here(): Tile {
    return this.tile(this.robot.x, this.robot.y);
  }

  heightAt(x: number, y: number): number {
    return this.tile(x, y).blocks;
  }

  relDir(turn: 0 | 1 | 2 | 3): Dir {
    return ((this.robot.dir + turn) % 4) as Dir;
  }

  neighbor(dir: Dir): Pos {
    return { x: this.robot.x + DX[dir], y: this.robot.y + DY[dir] };
  }

  /** Why the robot cannot step towards dir (null = it can, abyss included: that is a fall, not a block). */
  blockedReason(dir: Dir): BlockReason | null {
    const n = this.neighbor(dir);
    const t = this.tile(n.x, n.y);
    if (isSolid(t.kind)) return 'wand';
    if (t.kind === 'abgrund') return null;
    if (Math.abs(t.blocks - this.here().blocks) > MAX_CLIMB) return 'zu-hoch';
    return null;
  }

  /** Sensor for FREI VORN / LINKS / RECHTS: walkable and safe. */
  isFree(dir: Dir): boolean {
    const n = this.neighbor(dir);
    return this.blockedReason(dir) === null && this.tile(n.x, n.y).kind !== 'abgrund';
  }

  private step(dir: Dir): ActionEvent {
    const reason = this.blockedReason(dir);
    if (reason) return { type: 'bump', reason };
    const n = this.neighbor(dir);
    if (this.tile(n.x, n.y).kind === 'abgrund') {
      this.robot = { ...this.robot, ...n };
      this.fallen = true;
      return { type: 'fall', to: n };
    }
    const from = { x: this.robot.x, y: this.robot.y, h: this.here().blocks };
    this.robot = { ...this.robot, ...n };
    return { type: 'move', from, to: { ...n, h: this.here().blocks } };
  }

  vor(): ActionEvent {
    return this.step(this.robot.dir);
  }

  zurueck(): ActionEvent {
    return this.step(this.relDir(2));
  }

  private turn(by: 1 | 3): ActionEvent {
    const from = this.robot.dir;
    this.robot = { ...this.robot, dir: this.relDir(by) };
    return { type: 'turn', from, to: this.robot.dir };
  }

  links(): ActionEvent {
    return this.turn(3);
  }

  rechts(): ActionEvent {
    return this.turn(1);
  }

  nimm(): ActionEvent {
    const t = this.here();
    const item = t.items.pop();
    if (!item) return { type: 'nothing-here' };
    this.bag.push(item);
    return { type: 'pick', item, at: { x: this.robot.x, y: this.robot.y, h: t.blocks } };
  }

  legeAb(): ActionEvent {
    const item = this.bag.pop();
    if (!item) return { type: 'bag-empty' };
    const t = this.here();
    t.items.push(item);
    return { type: 'drop', item, at: { x: this.robot.x, y: this.robot.y, h: t.blocks } };
  }

  /** BAUE: put a crate onto the tile in front. */
  baue(): ActionEvent {
    const at = this.neighbor(this.robot.dir);
    const t = this.tile(at.x, at.y);
    if (isSolid(t.kind)) return { type: 'build-fail', reason: 'wand' };
    if (t.kind === 'abgrund') return { type: 'build-fail', reason: 'abgrund' };
    if (t.blocks >= MAX_BLOCKS) return { type: 'build-fail', reason: 'zu-hoch' };
    t.blocks++;
    return { type: 'build', at, h: t.blocks };
  }

  /** ABBAU: take the top crate off the tile in front. */
  abbau(): ActionEvent {
    const at = this.neighbor(this.robot.dir);
    const t = this.tile(at.x, at.y);
    if (t.kind !== 'boden' || t.blocks === 0) return { type: 'build-fail', reason: 'keine-kiste' };
    t.blocks--;
    return { type: 'unbuild', at, h: t.blocks };
  }

  etwasAufBoden(): boolean {
    return this.here().items.length > 0;
  }

  wandVorn(): boolean {
    const n = this.neighbor(this.robot.dir);
    return isSolid(this.tile(n.x, n.y).kind);
  }

  kisteVorn(): boolean {
    const n = this.neighbor(this.robot.dir);
    return this.tile(n.x, n.y).blocks > 0;
  }

  zielErreicht(): boolean {
    return this.here().goal;
  }
}
