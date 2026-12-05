import './style.css';
import { LEVELS } from './levels';
import { GameView } from './render/gameView';
import { gpuName, parseQuality, type QualityName } from './render/quality';
import { Stage } from './render/stage';
import { CodeEditor } from './ui/editor';
import { Mobile } from './ui/mobile';
import { Runner, SPEEDS, type RunState } from './ui/runner';
import { goalOf, goalText } from './world/goals';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(`weihnachts-roboter:${k}`);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(`weihnachts-roboter:${k}`, v);
    } catch {
      /* private mode: just don't save */
    }
  },
};

// ---- 3D world ----

const forced = parseQuality(params.get('q'));
const stage = new Stage($('viewport'), forced ?? 'mittel');
const game = new GameView(stage, $('bubble'));
// Debug/test hook: ?debug exposes the game in the browser console.
if (import.meta.env.DEV || params.has('debug')) (window as unknown as { game: GameView }).game = game;

// ---- Levels and editor ----

let levelIndex = Math.max(0, LEVELS.findIndex((l) => l.id === (params.get('level') ?? store.get('level'))));
const level = () => LEVELS[levelIndex];
game.load(level().variants, true);

const editor = new CodeEditor($('editor'), '', (code) => store.set(`code:${level().id}`, code));

// Phones: stacked or slim layout, view switch, command bar, on-screen keyboard.
// After the panes change size, frame the level again (two frames: the canvas resizes first).
let reframe = 0;
const mobile = new Mobile(editor, store, () => {
  cancelAnimationFrame(reframe);
  reframe = requestAnimationFrame(() => (reframe = requestAnimationFrame(() => stage.resetCamera())));
});

const BAG_NAMES = { zuckerstange: 'Zuckerstange', lebkuchen: 'Lebkuchen', geschenk: 'Geschenk' };
function updateHud(): void {
  const bag = game.world.bag;
  $('bag').textContent = bag.length ? `Tasche: ${bag.map((b) => BAG_NAMES[b]).join(', ')}` : 'Tasche: leer';
}

const select = $<HTMLSelectElement>('level-select');
LEVELS.forEach((l, i) => select.add(new Option(l.def.title, String(i))));

async function loadLevel(i: number): Promise<void> {
  await runner.reset(false);
  levelIndex = i;
  select.value = String(i);
  store.set('level', level().id);
  const def = level().def;
  game.load(level().variants, true);
  editor.setCode(store.get(`code:${level().id}`) ?? def.meta['code'] ?? '');
  mobile.levelLoaded();
  $('level-title').textContent = def.title;
  $('task-text').textContent = def.meta['aufgabe'] ?? goalText(goalOf(def));
  $('task-variants').hidden = level().variants.length < 2;
  $('task-tip').textContent = def.meta['tipp'] ?? '';
  $('task-tip').hidden = true;
  $('btn-tip').hidden = !def.meta['tipp'];
  hideOverlay();
  updateHud();
}
select.addEventListener('change', () => void loadLevel(Number(select.value)));
$('btn-tip').addEventListener('click', () => ($('task-tip').hidden = !$('task-tip').hidden));

// ---- Status, overlay ----

function showStatus(text: string, kind: 'info' | 'fehler' | 'erfolg'): void {
  const el = $('status');
  el.hidden = !text;
  el.textContent = text;
  el.className = kind;
  if (kind === 'fehler') mobile.showCode();
}

function showOverlay(title: string, text: string, primary: [string, () => void], secondary?: [string, () => void]): void {
  $('overlay-title').textContent = title;
  $('overlay-text').textContent = text;
  const p = $<HTMLButtonElement>('overlay-primary');
  const s = $<HTMLButtonElement>('overlay-secondary');
  p.textContent = primary[0];
  p.onclick = primary[1];
  s.hidden = !secondary;
  if (secondary) {
    s.textContent = secondary[0];
    s.onclick = secondary[1];
  }
  $('overlay').hidden = false;
  mobile.showWorld();
}

function hideOverlay(): void {
  $('overlay').hidden = true;
}

// ---- Runner and controls ----

const buttons = {
  start: $<HTMLButtonElement>('btn-start'),
  pause: $<HTMLButtonElement>('btn-pause'),
  step: $<HTMLButtonElement>('btn-step'),
  stop: $<HTMLButtonElement>('btn-stop'),
};

function onState(s: RunState): void {
  const active = s === 'laeuft' || s === 'pause';
  buttons.start.querySelector('.lbl')!.textContent = s === 'pause' ? ' Weiter' : ' Start';
  buttons.start.disabled = s === 'laeuft';
  buttons.pause.disabled = s !== 'laeuft';
  buttons.stop.disabled = !active;
  document.body.dataset.run = s;
}

const runner = new Runner(game, editor, {
  onState,
  onMessage: showStatus,
  onStep: (n) => {
    $('steps').textContent = n ? `${n} Schritte` : '';
    updateHud();
  },
  onWin: (steps) => {
    const next = levelIndex + 1 < LEVELS.length ? levelIndex + 1 : null;
    showOverlay(
      'Geschafft!',
      `Super! Der Roboter hat die Aufgabe in ${steps} Schritten gelöst.`,
      next !== null ? ['Nächstes Level', () => void loadLevel(next)] : ['Nochmal', () => void restart()],
      next !== null ? ['Nochmal', () => void restart()] : undefined,
    );
  },
  onGameOver: (text) => {
    showOverlay('Oh nein!', text, ['Nochmal versuchen', () => void restart()]);
  },
});

async function restart(): Promise<void> {
  hideOverlay();
  await runner.reset();
  updateHud();
}

buttons.start.addEventListener('click', () => {
  hideOverlay();
  mobile.beforeRun();
  void runner.start();
});
buttons.pause.addEventListener('click', () => runner.pause());
buttons.step.addEventListener('click', () => {
  hideOverlay();
  mobile.beforeRun();
  void runner.step();
});
buttons.stop.addEventListener('click', () => runner.stop());
$('btn-reset').addEventListener('click', () => void restart());
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    if (runner.state === 'laeuft') runner.pause();
    else {
      hideOverlay();
      void runner.start();
    }
  }
});

const speed = $<HTMLInputElement>('speed');
speed.value = store.get('speed') ?? '2';
const applySpeed = () => {
  stage.anim.speed = SPEEDS[Number(speed.value) - 1];
  store.set('speed', speed.value);
};
speed.addEventListener('input', applySpeed);
applySpeed();

document.querySelectorAll<HTMLButtonElement>('#palette button[data-insert]').forEach((b) =>
  b.addEventListener('click', () => {
    if (!runner.active) editor.insert(b.dataset.insert!);
  }),
);

// Large font for the projector.
const setBig = (on: boolean) => {
  document.body.classList.toggle('gross', on);
  $('btn-big').classList.toggle('active', on);
  store.set('gross', on ? '1' : '0');
};
$('btn-big').addEventListener('click', () => setBig(!document.body.classList.contains('gross')));
setBig(store.get('gross') === '1');

// Camera.
$('btn-camera').addEventListener('click', () => {
  setFollow(false);
  stage.resetCamera();
});
function setFollow(on: boolean): void {
  stage.startFollow(on ? game.robot.root : null);
  $('btn-follow').classList.toggle('active', on);
}
$('btn-follow').addEventListener('click', () => setFollow(!stage.follow));

// Sound on/off (remembered).
function setSound(on: boolean): void {
  game.sound.setEnabled(on);
  $('btn-sound').textContent = on ? 'Ton an' : 'Ton aus';
  $('btn-sound').classList.toggle('active', !on);
  store.set('ton', on ? '1' : '0');
}
$('btn-sound').addEventListener('click', () => setSound(!game.sound.enabled));
setSound(store.get('ton') !== '0');

onState('bereit');
void loadLevel(levelIndex);

// ---- Technik panel: frame stats and quality ----

$('p-gpu').textContent = gpuName(stage.renderer.getContext());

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
  store.set('quality', name);
}
document.querySelectorAll<HTMLButtonElement>('#quality-buttons button').forEach((b) =>
  b.addEventListener('click', () => {
    autoPending = false;
    setQuality(b.dataset.q as QualityName);
  }),
);
$<HTMLInputElement>('snow').addEventListener('change', (e) => stage.setSnow((e.target as HTMLInputElement).checked));

// Automatic quality: use the saved choice, else measure on "mittel" and drop to "niedrig" if slow.
const saved = parseQuality(store.get('quality'));
let autoPending = forced === null && saved === null;
if (!forced && saved) setQuality(saved);
const startTime = performance.now();
if (autoPending) $('auto-note').textContent = 'Messe Leistung …';

setInterval(() => {
  const s = stage.stats.summary();
  if (autoPending && performance.now() - startTime > 6000 && stage.stats.count > 60) {
    autoPending = false;
    if (s.fps < 40) setQuality('niedrig', `Automatisch „niedrig“ gewählt (${s.fps.toFixed(0)} Bilder/s bei „mittel“).`);
    else $('auto-note').textContent = `Automatisch: „mittel“ passt (${s.fps.toFixed(0)} Bilder/s).`;
  }
  if (!$<HTMLDetailsElement>('tech').open) return;
  const c = stage.renderer.domElement;
  const info = stage.renderer.info.render;
  $('p-fps').textContent = s.fps.toFixed(0);
  $('p-ms').textContent = `${s.avgMs.toFixed(1)} ms`;
  $('p-worst').textContent = `${s.worstMs.toFixed(1)} ms`;
  $('p-res').textContent = `${c.width} × ${c.height} (${stage.q.name})`;
  $('p-calls').textContent = `${info.calls} / ${info.triangles.toLocaleString('de-DE')}`;
}, 500);
