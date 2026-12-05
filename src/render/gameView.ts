import * as THREE from 'three';
import type { Step } from '../lang/interpreter';
import type { ActionEvent, LevelDef } from '../world/world';
import { World } from '../world/world';
import { easeIn, easeOutBack } from './anim';
import { Confetti } from './effects';
import { Sound } from '../audio/sound';
import { Robot } from './robot';
import { Tracks } from './tracks';
import type { Stage } from './stage';
import { BLOCK_H, ITEM_SCALE, WorldView } from './tiles';

export type BubbleKind = 'info' | 'ja' | 'nein' | 'fehler';

const SENSOR_QUESTION: Record<string, string> = {
  'FREI VORN': 'Vorne frei?',
  'FREI LINKS': 'Links frei?',
  'FREI RECHTS': 'Rechts frei?',
  'ETWAS AUF BODEN': 'Liegt hier was?',
  'ETWAS IN TASCHE': 'Was in der Tasche?',
  'TASCHE LEER': 'Tasche leer?',
  'WAND VORN': 'Wand vorne?',
  'KISTE VORN': 'Kiste vorne?',
  'ZIEL ERREICHT': 'Am Ziel?',
  'BLICK NACH NORDEN': 'Blick nach Norden?',
  'BLICK NACH OSTEN': 'Blick nach Osten?',
  'BLICK NACH SUEDEN': 'Blick nach Süden?',
  'BLICK NACH WESTEN': 'Blick nach Westen?',
};

/**
 * The 3D game: owns the current World, its WorldView, the robot and the speech bubble.
 * `animate(step)` plays one interpreter step.
 */
export class GameView {
  world!: World;
  level!: LevelDef;
  /** All maps of the current level; reset picks a random one when there are several. */
  variants: LevelDef[] = [];
  private view!: WorldView;
  readonly robot: Robot;
  readonly sound = new Sound();
  private readonly held: THREE.Mesh[] = [];
  private readonly tracks = new Tracks();
  private bubbleUntil = 0;
  private readonly bubbleAnchor = new THREE.Vector3();

  constructor(
    readonly stage: Stage,
    private readonly bubbleEl: HTMLElement,
  ) {
    this.robot = new Robot(stage.anim, stage.textures.shadow);
    stage.scene.add(this.robot.root, this.robot.lamp, this.tracks.mesh, this.beamMesh);
    stage.onQuality.push(() => this.balanceLights());
    stage.onFrame.push((now) => {
      this.robot.update(now);
      this.tracks.update(now);
      this.view?.update(now);
      this.updateBubble(now);
    });
  }

  /** One prebuilt view per map of the current level; resets only swap or restart them. */
  private readonly views = new Map<LevelDef, WorldView>();

  /** Load a level (a random variant if there are several). */
  load(level: LevelDef | LevelDef[], frameCamera = false): void {
    if (this.views.size) this.stage.scene.remove(this.view.group);
    for (const v of this.views.values()) v.dispose();
    this.views.clear();
    this.variants = Array.isArray(level) ? level : [level];
    // Build every map now (level load is a natural pause), not in the middle of a teleport.
    for (const v of this.variants) this.views.set(v, new WorldView(new World(v), this.stage.textures));
    this.balanceLights();
    this.show(this.pickVariant(), frameCamera);
    // Compile all maps' shaders up front as well.
    for (const v of this.views.values()) if (v !== this.view) this.stage.scene.add(v.group);
    this.stage.renderer.compile(this.stage.scene, this.stage.camera);
    for (const v of this.views.values()) if (v !== this.view) this.stage.scene.remove(v.group);
  }

  /** Same number of lights in every map of the level (see WorldView.padLightsTo). */
  private balanceLights(): void {
    const views = [...this.views.values()];
    for (const v of views) v.setLightBudget(this.stage.q.torchLights);
    const most = Math.max(0, ...views.map((v) => v.lightCount));
    for (const v of views) v.padLightsTo(most);
  }

  private pickVariant(): LevelDef {
    const others = this.variants.filter((v) => v !== this.level);
    const pool = others.length ? others : this.variants;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  private show(level: LevelDef, frameCamera: boolean): void {
    this.stage.anim.finishAll();
    for (const m of this.held.splice(0)) this.robot.holder.remove(m);
    this.tracks.clear();
    this.level = level;
    this.world = new World(level);
    const view = this.views.get(level)!;
    view.restart(this.world);
    if (view !== this.view) {
      if (this.view?.group.parent) this.stage.scene.remove(this.view.group);
      this.stage.scene.add(view.group);
      this.view = view;
    }
    this.robot.relax();
    this.robot.place(this.view.tilePos(this.world.robot.x, this.world.robot.y), this.world.robot.dir);
    this.hideBubble();
    if (frameCamera) this.stage.frameLevel(level.width, level.height);
  }

  /** Back to the start; levels with variants switch to another map. */
  reset(): void {
    if (!this.level) return;
    const next = this.variants.length > 1 ? this.pickVariant() : this.level;
    const resized = next.width !== this.level.width || next.height !== this.level.height;
    this.show(next, resized);
  }

  /**
   * Reset with a teleport: the robot beams away, the world is put back, and it beams in at
   * the start, instead of jumping there in one frame.
   */
  async resetAnimated(): Promise<void> {
    if (!this.level) return;
    const r = this.robot;
    if (r.root.visible && r.root.position.y > -1) {
      this.sound.teleport(true);
      await Promise.all([r.vanish(), this.beam(r.root.position.clone())]);
    }
    this.reset();
    const pos = r.root.position.clone();
    this.sound.teleport(false);
    await Promise.all([r.appear(pos, this.world.robot.dir), this.beam(pos)]);
  }

  /**
   * The teleport light column, created once and kept in the scene (invisible when unused):
   * a new mesh or material in the middle of an animation costs a long first frame.
   */
  private readonly beamMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  private readonly beamMesh = (() => {
    const g = new THREE.CylinderGeometry(0.4, 0.4, 2.4, 14, 1, true).translate(0, 1.2, 0);
    const pos = g.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      c.set('#8fe6ff').multiplyScalar(1 - pos.getY(i) / 2.4);
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.Mesh(g, this.beamMat);
    // Always drawn (opacity 0 when idle), so its shader and buffers stay ready on the GPU.
    m.frustumCulled = false;
    m.position.y = -100;
    return m;
  })();

  /** A column of light at `at` that flares up and fades (drawn additively: black = invisible). */
  private async beam(at: THREE.Vector3): Promise<void> {
    const mesh = this.beamMesh;
    mesh.position.copy(at);
    await this.stage.anim.tween(
      520,
      (k) => {
        const f = Math.sin(Math.PI * k);
        this.beamMat.opacity = f;
        mesh.scale.set(0.3 + 0.7 * f, 0.6 + 0.4 * Math.min(1, k * 2), 0.3 + 0.7 * f);
        mesh.rotation.y = k * 2;
      },
      (k) => k,
    );
    this.beamMat.opacity = 0;
    mesh.position.y = -100;
  }

  /** Has the world changed since it was loaded? */
  get dirty(): boolean {
    const s = this.level.start;
    const r = this.world.robot;
    return this.world.fallen || r.x !== s.x || r.y !== s.y || r.dir !== s.dir || this.world.bag.length > 0 || this.changedTiles();
  }

  private changedTiles(): boolean {
    return this.world.tiles.some((row, y) =>
      row.some((t, x) => {
        const o = this.level.tiles[y][x];
        return t.blocks !== o.blocks || t.items.length !== o.items.length;
      }),
    );
  }

  async animate(step: Step): Promise<void> {
    const speed = this.stage.anim.speed;
    this.sound.speed = speed;
    if (step.kind === 'cheer') {
      this.sound.cheer();
      return this.robot.cheer();
    }
    if (step.kind === 'check') {
      this.sound.check(step.value);
      this.bubble(`${SENSOR_QUESTION[step.sensor] ?? step.sensor} ${step.value ? 'Ja!' : 'Nein.'}`, step.value ? 'ja' : 'nein', 900 / speed);
      await this.stage.anim.wait(450);
      return;
    }
    await this.play(step.event);
  }

  private async play(ev: ActionEvent): Promise<void> {
    const { robot, view, sound } = this;
    switch (ev.type) {
      case 'move': {
        const to = view.tilePos(ev.to.x, ev.to.y);
        const ms = 450;
        sound.move();
        this.tracks.addMove(robot.root.position.clone(), to, performance.now(), ms / this.stage.anim.speed);
        return robot.driveTo(to, ms);
      }
      case 'turn':
        sound.turn();
        return robot.turnTo(ev.to);
      case 'bump':
        sound.bump();
        await robot.bump();
        robot.setSad();
        return;
      case 'fall':
        sound.fall();
        return robot.fall(view.tilePos(ev.to.x, ev.to.y, 0).setY(robot.root.position.y));
      case 'pick': {
        const m = view.takeItem(ev.at.x, ev.at.y);
        if (!m) return;
        this.held.forEach((h) => (h.visible = false));
        sound.pick();
        await robot.pick(m);
        this.held.push(m);
        return;
      }
      case 'drop': {
        const m = this.held.pop();
        if (!m) return;
        const target = view.nextItemPos(ev.at.x, ev.at.y);
        sound.drop();
        view.putItem(ev.at.x, ev.at.y, m, true);
        await robot.drop(m, view.items, target, ITEM_SCALE);
        if (this.held.length) this.held[this.held.length - 1].visible = true;
        return;
      }
      case 'build': {
        // The world already has the new crate: drop it in from above.
        const level = ev.h - 1;
        sound.build();
        await robot.work((k) => {
          const f = easeOutBack(Math.min(1, k * 1.4));
          view.syncCrates({ x: ev.at.x, y: ev.at.y, level, dy: (1 - f) * 1.2, scale: Math.max(0.01, f) });
          view.relayoutItems(ev.at.x, ev.at.y, -(1 - Math.min(1, f)) * BLOCK_H);
        });
        view.syncCrates();
        view.relayoutItems(ev.at.x, ev.at.y);
        return;
      }
      case 'unbuild': {
        // The world already lost the crate: shrink it away.
        sound.unbuild();
        await robot.work((k) => {
          const f = easeIn(k);
          view.syncCrates({ x: ev.at.x, y: ev.at.y, level: ev.h, dy: f * 0.6, scale: Math.max(0.01, 1 - f), extra: true });
          view.relayoutItems(ev.at.x, ev.at.y, (1 - f) * BLOCK_H);
        });
        view.syncCrates();
        view.relayoutItems(ev.at.x, ev.at.y);
        return;
      }
      case 'build-fail':
      case 'nothing-here':
      case 'bag-empty':
        sound.no();
        await robot.headShake();
        robot.setSad();
        return;
    }
  }

  /** Victory: confetti burst over the robot plus the cheer animation. */
  async celebrate(): Promise<void> {
    const c = new Confetti(this.robot.root.position.clone().add(new THREE.Vector3(0, 0.8, 0)), this.stage.textures.flake);
    this.stage.scene.add(c.points);
    const tick = (_now: number, dt: number) => {
      if (c.update(dt)) return;
      this.stage.scene.remove(c.points);
      c.dispose();
      this.stage.onFrame.splice(this.stage.onFrame.indexOf(tick), 1);
    };
    this.stage.onFrame.push(tick);
    this.sound.win();
    await this.robot.cheer();
  }

  // ---- Speech bubble (HTML, positioned over the robot's head) ----

  bubble(text: string, kind: BubbleKind = 'info', ms = 0): void {
    this.bubbleEl.textContent = text;
    this.bubbleEl.className = `bubble ${kind}`;
    this.bubbleEl.hidden = false;
    this.bubbleUntil = ms ? performance.now() + ms : Infinity;
  }

  hideBubble(): void {
    this.bubbleEl.hidden = true;
  }

  private updateBubble(now: number): void {
    if (this.bubbleEl.hidden) return;
    if (now > this.bubbleUntil) {
      this.hideBubble();
      return;
    }
    const r = this.robot.root;
    this.bubbleAnchor.copy(r.position).add(new THREE.Vector3(0, 1.15, 0));
    if (!r.visible || r.position.y < -1) this.bubbleAnchor.copy(this.view.tilePos(this.world.robot.x, this.world.robot.y, 0)).add(new THREE.Vector3(0, 1, 0));
    const p = this.bubbleAnchor.project(this.stage.camera);
    const canvas = this.stage.renderer.domElement;
    this.bubbleEl.style.left = `${((p.x + 1) / 2) * canvas.clientWidth}px`;
    this.bubbleEl.style.top = `${((1 - p.y) / 2) * canvas.clientHeight}px`;
  }
}
