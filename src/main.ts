import './style.css';
import * as THREE from 'three';
import { parseLevel } from './world/levelParser';
import { DX, DY, World, type ActionEvent, type Dir, type LevelDef } from './world/world';
import { Robot } from './render/robot';
import { Stage } from './render/stage';
import { ITEM_SCALE, WorldView } from './render/tiles';
import { gpuName, parseQuality, type QualityName } from './render/quality';
import grafiktest from '../levels/00-grafiktest.txt?raw';

// Milestone 1: graphics test. A demo level, a robot on autopilot, quality presets and fps stats.

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const params = new URLSearchParams(location.search);
const forced = parseQuality(params.get('q'));
const stage = new Stage($('viewport'), forced ?? 'mittel');

const level: LevelDef = parseLevel(grafiktest);
let world!: World;
let view!: WorldView;
const robot = new Robot(stage.anim, stage.textures.shadow);
stage.scene.add(robot.root);
const held: THREE.Mesh[] = [];

function loadLevel(): void {
  if (view) {
    stage.scene.remove(view.group);
    view.dispose();
  }
  for (const m of held.splice(0)) robot.holder.remove(m);
  world = new World(level);
  view = new WorldView(world, stage.textures);
  stage.scene.add(view.group);
  robot.relax();
  robot.place(view.tilePos(world.robot.x, world.robot.y), world.robot.dir);
  updateHud();
}

loadLevel();
stage.frameLevel(view.size);
stage.onFrame.push((now) => {
  robot.update(now);
  view.update(now);
});

const BAG_NAMES = { zuckerstange: 'Zuckerstange', lebkuchen: 'Lebkuchen', geschenk: 'Geschenk' };
function updateHud(): void {
  $('level-title').textContent = level.title;
  $('bag').textContent = world.bag.length ? `Tasche: ${world.bag.map((b) => BAG_NAMES[b]).join(', ')}` : '';
}

/** Animate one world event. This is what the interpreter will drive in milestone 3. */
async function play(ev: ActionEvent): Promise<void> {
  switch (ev.type) {
    case 'move':
      await robot.driveTo(view.tilePos(ev.to.x, ev.to.y));
      break;
    case 'turn':
      await robot.turnTo(ev.to);
      break;
    case 'bump':
      await robot.bump();
      break;
    case 'fall':
      await robot.fall(view.tilePos(ev.to.x, ev.to.y).setY(robot.root.position.y));
      break;
    case 'pick': {
      const m = view.takeItem(ev.at.x, ev.at.y);
      if (m) {
        held.forEach((h) => (h.visible = false));
        await robot.pick(m);
        held.push(m);
      }
      break;
    }
    case 'drop': {
      const m = held.pop();
      if (m) {
        const target = view.nextItemPos(ev.at.x, ev.at.y);
        view.putItem(ev.at.x, ev.at.y, m, true);
        await robot.drop(m, view.items, target, ITEM_SCALE);
        if (held.length) held[held.length - 1].visible = true;
      }
      break;
    }
    case 'nothing-here':
    case 'bag-empty':
      await robot.bump();
      break;
  }
  updateHud();
}

// ---- Autopilot: wanders around, collects and drops items, avoids the abyss ----

let autopilot = true;
let crashRequested = false;
let cheerRequested = false;
let carrySteps = 0;

async function turnTowards(dir: Dir): Promise<void> {
  const diff = (dir - world.robot.dir + 4) % 4;
  if (diff === 1) await play(world.rechts());
  else if (diff === 3) await play(world.links());
  else if (diff === 2) {
    await play(world.links());
    await play(world.links());
  }
}

/** Shortest path (as directions) to a free tile next to an abyss, plus the direction into the abyss. */
function pathToAbyss(): { path: Dir[]; into: Dir } | null {
  const start = `${world.robot.x},${world.robot.y}`;
  const prev = new Map<string, { from: string; dir: Dir } | null>([[start, null]]);
  const queue = [{ x: world.robot.x, y: world.robot.y }];
  while (queue.length) {
    const p = queue.shift()!;
    for (const d of [0, 1, 2, 3] as Dir[]) {
      const n = world.tile(p.x + DX[d], p.y + DY[d]);
      if (n.kind === 'abgrund' && world.inBounds(p.x + DX[d], p.y + DY[d])) {
        const path: Dir[] = [];
        let k = `${p.x},${p.y}`;
        for (let e = prev.get(k); e; e = prev.get(k)) {
          path.unshift(e.dir);
          k = e.from;
        }
        return { path, into: d };
      }
    }
    for (const d of [0, 1, 2, 3] as Dir[]) {
      const nx = p.x + DX[d];
      const ny = p.y + DY[d];
      const k = `${nx},${ny}`;
      if (prev.has(k)) continue;
      const t = world.tile(nx, ny);
      if (t.kind !== 'boden' || Math.abs(t.blocks - world.tile(p.x, p.y).blocks) > 1) continue;
      prev.set(k, { from: `${p.x},${p.y}`, dir: d });
      queue.push({ x: nx, y: ny });
    }
  }
  return null;
}

async function crash(): Promise<void> {
  const route = pathToAbyss();
  if (!route) return;
  for (const d of route.path) {
    await turnTowards(d);
    await play(world.vor());
  }
  await turnTowards(route.into);
  await play(world.vor());
  await stage.anim.wait(700);
  loadLevel();
  await robot.appear(view.tilePos(world.robot.x, world.robot.y), world.robot.dir);
}

async function wanderStep(): Promise<void> {
  const here = world.here();
  if (here.items.length && world.bag.length < 2 && Math.random() < 0.7) {
    await play(world.nimm());
    carrySteps = 0;
    return;
  }
  if (world.bag.length && carrySteps > 5 && here.items.length < 3 && !here.goal && Math.random() < 0.4) {
    await play(world.legeAb());
    return;
  }
  if (here.goal && Math.random() < 0.5) {
    await robot.cheer();
  }
  const front = world.robot.dir;
  if (world.isFree(front) && Math.random() < 0.75) {
    await play(world.vor());
    carrySteps++;
    return;
  }
  if (!world.isFree(front) && world.blockedReason(front) && Math.random() < 0.15) {
    await play(world.vor()); // bump on purpose now and then, to show the animation
    return;
  }
  const options = ([1, 3, 2] as const).map((t) => world.relDir(t)).filter((d) => world.isFree(d));
  const sideways = options.filter((d) => d !== world.relDir(2));
  const pick = sideways.length ? sideways[Math.floor(Math.random() * sideways.length)] : options[0];
  if (pick === undefined) {
    await play(world.links());
    return;
  }
  await turnTowards(pick);
}

async function loop(): Promise<void> {
  for (;;) {
    if (crashRequested) {
      crashRequested = false;
      await crash();
    } else if (cheerRequested) {
      cheerRequested = false;
      await robot.cheer();
    } else if (autopilot) {
      await wanderStep();
    } else {
      await stage.anim.wait(150);
    }
  }
}
void loop();

// ---- Side pane: stats and controls ----

const gl = stage.renderer.getContext();
$('p-gpu').textContent = gpuName(gl);

function highlightQuality(): void {
  document.querySelectorAll<HTMLButtonElement>('#quality-buttons button').forEach((b) => {
    b.classList.toggle('active', b.dataset.q === stage.q.name);
  });
}
highlightQuality();

function setQuality(name: QualityName, note = ''): void {
  stage.setQuality(name);
  highlightQuality();
  $('auto-note').textContent = note;
  const url = new URL(location.href);
  url.searchParams.set('q', name);
  history.replaceState(null, '', url);
}

document.querySelectorAll<HTMLButtonElement>('#quality-buttons button').forEach((b) =>
  b.addEventListener('click', () => {
    autoPending = false;
    setQuality(b.dataset.q as QualityName);
  }),
);
$<HTMLInputElement>('snow').addEventListener('change', (e) => stage.setSnow((e.target as HTMLInputElement).checked));
$('btn-auto').addEventListener('click', () => {
  autopilot = !autopilot;
  $('btn-auto').textContent = `Autopilot: ${autopilot ? 'an' : 'aus'}`;
});
$('btn-cheer').addEventListener('click', () => (cheerRequested = true));
$('btn-fall').addEventListener('click', () => (crashRequested = true));
$('btn-camera').addEventListener('click', () => stage.resetCamera());
function setFollow(on: boolean): void {
  stage.startFollow(on ? robot.root : null);
  $('btn-follow').classList.toggle('active', on);
}
$('btn-follow').addEventListener('click', () => setFollow(!stage.follow));
if (params.has('follow')) setFollow(true);

// Automatic preset choice: start on "mittel", measure for a few seconds, drop to "niedrig" if too slow.
let autoPending = forced === null;
const startTime = performance.now();
if (autoPending) $('auto-note').textContent = 'Messe Leistung …';

setInterval(() => {
  const s = stage.stats.summary();
  const c = stage.renderer.domElement;
  const info = stage.renderer.info.render;
  $('p-fps').textContent = s.fps.toFixed(0);
  $('p-ms').textContent = `${s.avgMs.toFixed(1)} ms`;
  $('p-worst').textContent = `${s.worstMs.toFixed(1)} ms`;
  $('p-res').textContent = `${c.width} × ${c.height} (${stage.q.name})`;
  $('p-calls').textContent = `${info.calls} / ${info.triangles.toLocaleString('de-DE')}`;

  if (autoPending && performance.now() - startTime > 6000 && stage.stats.count > 60) {
    autoPending = false;
    if (s.fps < 40) setQuality('niedrig', `Automatisch: „niedrig“ gewählt (${s.fps.toFixed(0)} Bilder/s bei „mittel“).`);
    else setQuality('mittel', `Automatisch: „mittel“ passt (${s.fps.toFixed(0)} Bilder/s).`);
  }
}, 500);
