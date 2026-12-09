/**
 * The runner behind the movement page: one scenario played by the game's own code, frame by
 * frame, each frame kept as a one-bit picture and a record of what the fish was doing and why.
 *
 * The page plays several generations of the movement code side by side. scripts/theatre-gens.mjs
 * copies this file, with the scenarios and the save, into each older generation's source taken
 * from git, so the same runner drives that generation's own fish, tank and world. It therefore
 * reads only what every generation has, and the record-keeping that newer code adds (the body's
 * rules, the creature's last command and drawing) is read where it is there.
 */
import { Creature } from '../creature/creature';
import { TankScene } from '../tank/scene';
import { makeGeom } from '../tank/geom';
import type { TankGeom } from '../tank/geom';
import { BOTTLE_Z, drawBottleOver } from '../tank/bottle';
import { INK, Raster } from '../render/raster';
import { advance, nightness } from '../world/world';
import { bottleOf } from '../world/bottle';
import { migrate } from '../world/save';
import { lengthFor, stageFor, tankTier } from '../world/biology';
import type { WorldState } from '../world/types';
import { THEATRE_SAVE } from './theatreSave';
import { SCENARIOS, setHour } from './scenarios';
import type { Scenario, ScenarioCtx } from './scenarios';

export const FPS = 60;
const DT = 1 / FPS;
const DEG = 180 / Math.PI;

const angleDiff = (a: number, b: number): number => {
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return d;
};

/** What the brain asked of the body, as far as the page reads it. */
export interface Cmd {
  tx: number;
  ty: number;
  speed: number;
  urgency: number;
  free?: boolean;
  steep?: boolean;
  stop?: boolean;
  back?: boolean;
  hold?: boolean;
  pin?: boolean;
  breach?: boolean;
  depth?: number;
  face?: number;
  turn?: number;
  ride?: number;
}

export interface Decision {
  t: number;
  chosen: string;
  trigger: string;
  top: { id: string; score: number }[];
  chance: number;
}

export interface Rec {
  t: number;
  beh: string;
  den: string | null;
  /** Index of the decision behind the behaviour, in the run's list. */
  dec: number;
  /** The frame the behaviour began. */
  since: number;
  /** The body's rules this frame; null where this generation does not name them. */
  rules: string[] | null;
  cmd: Cmd | null;
  hx: number;
  hy: number;
  heading: number;
  speed: number;
  cruise: number;
  z: number;
  flipping: boolean;
  length: number;
  sim: Float32Array;
  drawn: Float32Array | null;
  pose: number;
  squash: number;
  fold: number;
  night: number;
  pointer: { x: number; y: number; hover: boolean } | null;
  events: string[];
}

const seeded = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * The tank laid out as the game lays it out on a phone held upright or on a computer's window.
 * Before the view drew back as the fish grew, the screen's short side showed the tank bought;
 * since, it shows at least three of the fish's lengths.
 */
const layout = (s: WorldState, shape: 'phone' | 'computer', zoomOut: boolean): { g: TankGeom; scale: number } => {
  const [cw, ch, dpr] = shape === 'phone' ? [1170, 2532, 3] : [2880, 1800, 2];
  const short = Math.min(cw, ch);
  const len = s.fish ? lengthFor(s.fish.growth) : 0;
  const tier = tankTier(s).short;
  const view = zoomOut ? Math.max(tier, Math.min(Math.floor(short / 2), Math.ceil((len * 3) / 30) * 30)) : tier;
  const scale = Math.max(1, Math.round(short / view));
  const tw = Math.ceil(cw / scale);
  const th = Math.ceil(ch / scale);
  const bottom = Math.ceil(((shape === 'phone' ? 64 : 44) * dpr) / scale);
  const top = Math.ceil(((shape === 'phone' ? 54 : 30) * dpr) / scale);
  return { g: makeGeom(tw, th, bottom, top), scale };
};

// The creature and body of any generation, read loosely: fields newer code adds may be missing.
type Loose = Record<string, unknown> & { [k: string]: any };

export class Run {
  readonly s: WorldState;
  readonly g: TankGeom;
  readonly sc: Scenario;
  readonly scene = new TankScene();
  readonly creature = new Creature();
  readonly r: Raster;
  readonly total: number;
  readonly frames: Uint8Array[] = [];
  readonly recs: Rec[] = [];
  readonly decisions: Decision[] = [];
  private readonly random: () => number;
  private drawAtBack = false;
  private behindBottle = false;
  private nextEvent = 0;
  private lastBeh = '';
  private behSince = 0;
  private lastDecision: unknown = null;

  constructor(id: string, readonly shape: 'phone' | 'computer', readonly take: number, zoomOut: boolean) {
    this.sc = SCENARIOS.find((x) => x.id === id) ?? SCENARIOS[0];
    const sc = this.sc;
    this.random = seeded(1000 + take * 7919);
    const s = migrate(JSON.parse(JSON.stringify(THEATRE_SAVE)) as WorldState);
    if (s.fish && sc.growth !== undefined) {
      s.fish.growth = sc.growth;
      s.fish.stage = stageFor(sc.growth);
    }
    setHour(s, sc.hour);
    this.s = s;
    this.g = layout(s, shape, zoomOut).g;
    this.r = new Raster(this.g.w, this.g.h);
    this.total = Math.round(sc.seconds * FPS);
    this.withDice(() => {
      this.creature.sync(s, this.g, this.scene);
      sc.setup?.(this.ctx());
    });
  }

  private ctx(): ScenarioCtx {
    return { s: this.s, g: this.g, scene: this.scene, creature: this.creature };
  }

  /** Runs `f` with this run's dice, so every take replays the same whatever else the page does. */
  private withDice<T>(f: () => T): T {
    const before = Math.random;
    Math.random = this.random;
    try {
      return f();
    } finally {
      Math.random = before;
    }
  }

  get done(): boolean {
    return this.recs.length >= this.total;
  }

  /** Simulates and records the next frame. */
  step(): void {
    if (this.done) return;
    this.withDice(() => this.stepInner());
  }

  private stepInner(): void {
    const { s, g, scene, creature: c, sc } = this;
    const f = this.recs.length;
    const t = f * DT;
    const fired: string[] = [];
    const events = sc.events ?? [];
    while (this.nextEvent < events.length && events[this.nextEvent].at <= t + 1e-9) {
      const e = events[this.nextEvent++];
      e.run(this.ctx());
      fired.push(e.label);
    }
    advance(s, DT, { ownerPresent: true });
    c.sync(s, g, scene);
    const pv = sc.pointer?.(t, this.ctx()) ?? null;
    c.update(DT, s, g, scene, pv, null, 1);
    scene.update(DT, s, g);
    this.draw(pv);
    const loose = c as unknown as Loose;
    const body = c.body as unknown as Loose | null;
    const brain = c.brain as unknown as Loose;
    const decisions = (brain.decisions ?? []) as Decision[];
    const last = decisions[decisions.length - 1];
    if (last && last !== this.lastDecision) {
      this.lastDecision = last;
      this.decisions.push(last);
    }
    if (brain.current !== this.lastBeh) {
      this.lastBeh = brain.current;
      this.behSince = f;
    }
    const joints = (body?.joints ?? []) as { x: number; y: number }[];
    const sim = new Float32Array(joints.length * 2);
    let fold = 0;
    joints.forEach((p, i) => {
      sim[2 * i] = p.x;
      sim[2 * i + 1] = p.y;
      if (i > 0) fold = Math.max(fold, Math.abs(angleDiff(Math.atan2(joints[i - 1].y - p.y, joints[i - 1].x - p.x), body!.heading)));
    });
    const dv = loose.lastDrawn as { joints: { x: number; y: number }[]; squash: number } | null | undefined;
    let drawn: Float32Array | null = null;
    if (dv) {
      drawn = new Float32Array(dv.joints.length * 2);
      dv.joints.forEach((p, i) => {
        drawn![2 * i] = p.x;
        drawn![2 * i + 1] = p.y;
      });
    }
    const cmd = loose.lastCmd as Cmd | null | undefined;
    this.recs.push({
      t,
      beh: String(brain.current),
      den: brain.den ? String(brain.den.phase) : null,
      dec: this.decisions.length - 1,
      since: this.behSince,
      rules: Array.isArray(body?.rules) ? (body!.rules as string[]).slice() : null,
      cmd: cmd ? { ...cmd } : null,
      hx: body?.x ?? 0,
      hy: body?.y ?? 0,
      heading: body?.heading ?? 0,
      speed: body?.speed ?? 0,
      cruise: body?.cruise ?? 1,
      z: body?.z ?? 0,
      flipping: !!body?.flipping,
      length: body?.length ?? 0,
      sim,
      drawn,
      pose: typeof loose.postureW === 'number' ? loose.postureW : 0,
      squash: dv?.squash ?? 1,
      fold: fold * DEG,
      night: nightness(s),
      pointer: pv ? { x: pv.x, y: pv.y, hover: pv.hover } : null,
      events: fired,
    });
  }

  /** The tank drawn as the game draws it, fish between the layers at its depth, then kept as one bit a pixel. */
  private draw(pv: { x: number; y: number } | null): void {
    const { s, g, scene, creature, r } = this;
    const pointAt = pv ? { x: pv.x, y: pv.y } : null;
    const wantBack = creature.depth >= 0.5;
    if (wantBack !== this.drawAtBack && (creature.depth < 0.15 || creature.depth > 0.85 || !creature.overlapsFront(s, g, scene))) this.drawAtBack = wantBack;
    scene.drawBackLayer(r, s, g);
    if (this.drawAtBack) creature.draw(r, s, pointAt);
    scene.drawFrontLayer(r, s, g);
    if (!this.drawAtBack) creature.draw(r, s, pointAt);
    const wantBehind = creature.depth > BOTTLE_Z;
    if (wantBehind !== this.behindBottle && !creature.overlapsBottle(s, g)) this.behindBottle = wantBehind;
    if (!this.drawAtBack && this.behindBottle) drawBottleOver(r, g, bottleOf(s));
    scene.drawForeground(r, s, g);
    if (creature.aboveWater(g)) creature.drawAboveWater(r, s, g, pointAt);
    const bits = new Uint8Array(Math.ceil(r.px.length / 8));
    for (let i = 0; i < r.px.length; i++) if (r.px[i] === INK) bits[i >> 3] |= 1 << (i & 7);
    this.frames.push(bits);
  }
}

export const createRun = (id: string, shape: 'phone' | 'computer', take: number, zoomOut: boolean): Run => new Run(id, shape, take, zoomOut);
