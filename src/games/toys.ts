/**
 * The toys of the games the owner teaches the fish: a ball and a goal, a hoop,
 * and a bell. A toy lives in the front layer of the tank. It feels the fish's
 * snout each frame, so the physics decides what happened (a push, a goal, a
 * pass through the hoop, a touch of the bell), and it gives the brain a task
 * (where the toy is and what to do with it). The owner plays a role with taps.
 *
 * The same toy runs a lesson and a game. In a lesson it reports what the fish
 * did that might earn a treat (coming to the toy, nosing it, the task) and
 * keeps no score; in a game it keeps the score for the score box.
 */
import { clamp, clamp01 } from '../util/math';
import { INK, PAPER, dither } from '../render/raster';
import type { Pixel, Raster } from '../render/raster';
import type { TankGeom } from '../tank/geom';
import type { GameParts, TeachRole, ToyKind } from '../world/types';
import type { TeachLevel } from '../world/teach';
import { LESSON_SECONDS, endOf } from '../world/teach';
import type { BoardPart, GameResult, GameTarget, MiniGame, SnoutView, ToyTask } from './types';
import { sound } from '../audio/sound';
import { presetParams } from '../audio/presets';

/** The toy bell's own voice: a clear, middling bell. */
const BELL_VOICE = presetParams('bell', { pitch: 880, ring: 5, bright: 6 });

// ------------------------------------------------------------ sizes

/** The ball's radius for a fish of half-height `half`: about the fish's head, so its snout can push it. */
export const ballRadius = (half: number): number => clamp(0.5 * half + 2.5, 3, 8);
/** The hoop's inner radius: room for the fish's height with its fins, and a margin. */
export const hoopRadius = (half: number, water: number): number => clamp(1.4 * half + 5, 7, 0.32 * water);
/** The bell's radius. */
export const bellRadius = (half: number): number => clamp(0.6 * half + 3, 4, 10);
/** The narrow tip of the snout that touches a toy. */
export const snoutRadius = (half: number): number => 1 + 0.4 * half;

/** The water a toy keeps to: inside the glass, under the surface, on the front gravel. */
export interface WaterBox {
  left: number;
  right: number;
  top: number;
  floor: number;
}
export const waterOf = (g: TankGeom): WaterBox => ({ left: g.left + 1, right: g.right - 1, top: g.surfaceY + 1, floor: g.gravelY - 1 });

// ------------------------------------------------------------ the ball

export interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
}

/**
 * Water slows the ball (per second). The ball is as light as the water, so it drifts where it is
 * pushed and comes to rest where it slows, in reach of the fish (BALL_SINK is 0: it does not sink).
 * It never goes faster than BALL_MAX.
 */
export const BALL_DRAG = 1.1;
export const BALL_SINK = 0;
export const BALL_MAX = 60;
/** How much of its speed the ball keeps off the glass, the gravel and the surface. */
export const BOUNCE = { glass: 0.6, floor: 0.6, surface: 0.4 };

/** Moves the ball for dt seconds: drag in water, bounces off the glass, the gravel and the surface, and rolling on the gravel. */
export const stepBall = (b: BallState, dt: number, w: WaterBox): void => {
  const drag = Math.exp(-BALL_DRAG * dt);
  b.vx *= drag;
  b.vy = b.vy * drag + BALL_SINK * dt;
  const sp = Math.hypot(b.vx, b.vy);
  if (sp > BALL_MAX) {
    b.vx *= BALL_MAX / sp;
    b.vy *= BALL_MAX / sp;
  }
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  if (b.x - b.r < w.left) {
    b.x = w.left + b.r;
    b.vx = Math.abs(b.vx) * BOUNCE.glass;
  } else if (b.x + b.r > w.right) {
    b.x = w.right - b.r;
    b.vx = -Math.abs(b.vx) * BOUNCE.glass;
  }
  if (b.y - b.r < w.top) {
    b.y = w.top + b.r;
    b.vy = Math.abs(b.vy) * BOUNCE.surface;
  } else if (b.y + b.r > w.floor) {
    b.y = w.floor - b.r;
    b.vy = -Math.abs(b.vy) * BOUNCE.floor;
    // Rolling on the gravel slows it more.
    b.vx *= Math.exp(-1.5 * dt);
  }
};

/**
 * The goal: a frame standing on the front gravel, its mouth a vertical line at x, its net reaching
 * `depth` pixels toward `side` (1: the net is to the right of the mouth, so the mouth faces left).
 */
export interface GoalState {
  x: number;
  side: 1 | -1;
  depth: number;
  /** The crossbar's height above the gravel. */
  h: number;
}

export const goalFor = (r: number): { depth: number; h: number } => ({ depth: Math.round(3 * r + 4), h: Math.round(4 * r + 10) });

/** A goal standing with its middle at x, its mouth facing the middle of the tank, its net inside the glass. */
export const placeGoal = (x: number, r: number, w: WaterBox): GoalState => {
  const { depth, h } = goalFor(r);
  const side: 1 | -1 = x > (w.left + w.right) / 2 ? 1 : -1;
  const mid = clamp(x, w.left + depth / 2 + 1, w.right - depth / 2 - 1);
  return { x: Math.round(mid - (side * depth) / 2), side, depth, h };
};

/** The point inside the goal's mouth a ball should be pushed toward: halfway up the mouth, where a fish swims easily. */
export const goalAim = (goal: GoalState, w: WaterBox, r: number): { x: number; y: number } => ({
  x: goal.x + goal.side * goal.depth * 0.35,
  y: w.floor - Math.max(r + 2, goal.h * 0.5),
});

/**
 * Where a ball set out comes to rest: a little above the middle of the goal's mouth, so the way to
 * the goal is nearly level however tall the tank is, and the fish swims easily at that height.
 */
export const ballHome = (goal: GoalState, w: WaterBox, r: number): number => Math.max(w.top + r + 2, w.floor - Math.max(r + 4, goal.h * 0.7));

/** Whether the ball went in this frame: it crossed the mouth from the field into the net, under the crossbar. */
export const goalScored = (goal: GoalState, w: WaterBox, prev: { x: number; y: number }, now: BallState): boolean => {
  const before = (prev.x - goal.x) * goal.side;
  const after = (now.x - goal.x) * goal.side;
  if (!(before < 0 && after >= 0)) return false;
  const t = before === after ? 1 : -before / (after - before);
  const y = prev.y + (now.y - prev.y) * t;
  return y > w.floor - goal.h + now.r * 0.3;
};

/**
 * The snout pushes the ball when it touches it: the ball is moved out of the snout's way and takes
 * the snout's speed toward it, a little more, as a light ball does. Returns whether it pushed.
 */
export const pushBall = (b: BallState, snout: { x: number; y: number; vx: number; vy: number }, sr: number): boolean => {
  const dx = b.x - snout.x;
  const dy = b.y - snout.y;
  const d = Math.hypot(dx, dy);
  if (d >= b.r + sr) return false;
  const nx = d > 1e-6 ? dx / d : 1;
  const ny = d > 1e-6 ? dy / d : 0;
  b.x = snout.x + nx * (b.r + sr);
  b.y = snout.y + ny * (b.r + sr);
  const vn = (snout.vx - b.vx) * nx + (snout.vy - b.vy) * ny;
  // A snout resting against the ball nudges it gently along.
  const kick = Math.max(vn * 1.3, 3);
  b.vx += nx * kick;
  b.vy += ny * kick;
  return true;
};

// ------------------------------------------------------------ the hoop

export interface HoopState {
  x: number;
  y: number;
  r: number;
  /** The way through: 1 left to right, -1 right to left. A pass the other way does not count. */
  dir: 1 | -1;
}

/** The hoop is drawn as a ring seen nearly edge-on: this much of its radius across. */
export const HOOP_ASPECT = 0.35;

/**
 * Whether the snout passed through the hoop between two frames: it crossed the hoop's plane the
 * right way, inside the ring, in the front layer where the hoop stands.
 */
export const hoopPass = (h: HoopState, prev: { x: number; y: number }, now: { x: number; y: number }, z: number): boolean => {
  if (z > 0.3) return false;
  const before = (prev.x - h.x) * h.dir;
  const after = (now.x - h.x) * h.dir;
  if (!(before < 0 && after >= 0)) return false;
  const t = -before / (after - before);
  const y = prev.y + (now.y - prev.y) * t;
  return Math.abs(y - h.y) < h.r - 0.5;
};

// ------------------------------------------------------------ the bell

export interface BellState {
  x: number;
  y: number;
  r: number;
  /** When it rang, on the game's clock, or null when it is quiet. */
  cueAt: number | null;
}

/** After the bell rings, the fish has this many seconds to touch it. */
export const CUE_WINDOW_S = 4;

export const bellCued = (b: BellState, now: number): boolean => b.cueAt !== null && now - b.cueAt <= CUE_WINDOW_S && now >= b.cueAt;

// ------------------------------------------------------------ drawing

/** A wished thing's drawing fitted to a square of `size` pixels round (cx, cy). */
const drawFitted = (r: Raster, rows: string[], cx: number, cy: number, size: number): void => {
  const w = rows.reduce((m, row) => Math.max(m, row.length), 0);
  const h = rows.length;
  const px = Math.max(1, Math.round(size / Math.max(w, h)));
  const ox = Math.round(cx - (w * px) / 2);
  const oy = Math.round(cy - (h * px) / 2);
  for (let j = 0; j < h * px; j++)
    for (let i = 0; i < w * px; i++) if (rows[Math.floor(j / px)]?.[Math.floor(i / px)] === '#') r.seti(ox + i, oy + j, INK);
};

/** An ellipse's outline, or the half of it on one side (-1 left, 1 right, 0 all). */
const ring = (r: Raster, cx: number, cy: number, rx: number, ry: number, half: -1 | 0 | 1, v: Pixel = INK): void => {
  const n = Math.max(24, Math.ceil((rx + ry) * 4));
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const x = Math.cos(a);
    if (half && x * half < -0.001) continue;
    r.set(cx + x * rx, cy + Math.sin(a) * ry, v);
  }
};

/**
 * Where a treat drops in a lesson: ahead of the fish's snout, the way it swims, a third of its
 * length on, so it swims on to the treat rather than lunging or turning for one under its nose.
 */
export const treatSpot = (sn: SnoutView): { x: number; y: number } => {
  const lead = 4 + 0.35 * sn.length;
  return { x: sn.x + Math.cos(sn.heading) * lead, y: sn.y + Math.sin(sn.heading) * lead * 0.5 - 2 };
};

// ------------------------------------------------------------ the game

export interface ToyOptions {
  gameId: number;
  title: string;
  parts: GameParts;
  lesson: boolean;
  skill: number;
  /** The drawing of a wished game thing the toy takes, or null for its own look. */
  look: string[] | null;
  /** The fish's half-height with fins and where it is as the game starts. */
  fishHalf: number;
  fishX: number;
  fishY: number;
}

/** A lesson's treats draw the fish back to the toy for about this many seconds. */
const PULL_S = 15;

export class ToyPlay implements MiniGame {
  readonly id: string;
  readonly title: string;
  readonly lesson: boolean;
  readonly kind: ToyKind;
  readonly role: TeachRole;
  readonly gameId: number;
  /** The fish's skill in this game, kept up to date by the page. */
  skill: number;
  /** The owner's points (saves when defending) and the fish's (goals, hoops, bells; together when passing). */
  score = 0;
  fishScore = 0;
  ball: BallState | null = null;
  goal: GoalState | null = null;
  hoop: HoopState | null = null;
  bell: BellState | null = null;
  private elapsed = 0;
  private stopped = false;
  private readonly seconds: number;
  private readonly points: number | null;
  private readonly look: string[] | null;
  private readonly sr: number;
  private water: WaterBox | null = null;
  private readonly opts: ToyOptions;
  /** Where the toy is going when the owner moved it, and whether the bell rings when it arrives. */
  private goTo: { x: number; y: number } | null = null;
  private ringOnArrival = false;
  /** After a goal, the owner may move the goal once with a tap (when moving the goal is their role). */
  private placeReady = true;
  private snout: SnoutView | null = null;
  private prevSnout: { x: number; y: number } | null = null;
  /** Whether the snout is near the toy, or touching it, already: each visit and each touch counts once. */
  private near = false;
  private touching = false;
  /** The ball has been pushed toward the goal since the snout last met it. */
  private pushedOn = false;
  private events: TeachLevel[] = [];
  private lastTreatAt = -1e9;
  private flash: { x: number; y: number; age: number }[] = [];
  private ringAt = -1e9;

  constructor(opts: ToyOptions) {
    this.opts = opts;
    this.gameId = opts.gameId;
    this.id = `taught:${opts.gameId}`;
    this.title = opts.title;
    this.lesson = opts.lesson;
    this.kind = opts.parts.toy;
    this.role = opts.parts.role;
    this.skill = opts.skill;
    this.look = opts.look;
    const end = endOf(opts.parts.end);
    this.seconds = opts.lesson ? LESSON_SECONDS : end.seconds;
    this.points = opts.lesson ? null : end.points;
    this.sr = snoutRadius(opts.fishHalf);
  }

  get over(): boolean {
    return this.stopped || this.elapsed >= this.seconds || (this.points !== null && Math.max(this.fishScore, this.score) >= this.points);
  }

  get timeLeft(): number {
    return Math.max(0, this.seconds - this.elapsed);
  }

  /** The game's own clock, in seconds. */
  get clock(): number {
    return this.elapsed;
  }

  /** Ends the game or the lesson now, as the owner's END does. */
  stop(): void {
    this.stopped = true;
  }

  /** A treat was given: in a lesson it draws the fish back to the toy for a while. */
  rewarded(): void {
    this.lastTreatAt = this.elapsed;
  }

  /** What the fish did since the last call that might earn a treat, for the lesson: 0 came to the toy, 1 nosed it, 2 did the task. */
  drainEvents(): TeachLevel[] {
    return this.events.splice(0);
  }

  /** Sets the toy out the first time the game knows the tank's size. */
  private setUp(g: TankGeom): void {
    const w = waterOf(g);
    this.water = w;
    const o = this.opts;
    const mid = (w.left + w.right) / 2;
    const depth = w.floor - w.top;
    // The toy starts in open water on the other side of the middle from the fish, so the fish comes to it.
    const away = o.fishX < mid ? 1 : -1;
    if (this.kind === 'ball') {
      const r = ballRadius(o.fishHalf);
      this.goal = placeGoal(away > 0 ? w.right : w.left, r, w);
      this.ball = { x: clamp(mid - away * 0.05 * (w.right - w.left), w.left + r, w.right - r), y: ballHome(this.goal, w, r), vx: 0, vy: 0, r };
    } else if (this.kind === 'hoop') {
      const r = hoopRadius(o.fishHalf, depth);
      const x = clamp(mid + away * 0.08 * (w.right - w.left), w.left + r + 12, w.right - r - 12);
      this.hoop = { x, y: clamp(w.top + depth * 0.45, w.top + r + 3, w.floor - r - 6), r, dir: o.fishX < x ? 1 : -1 };
    } else {
      const r = bellRadius(o.fishHalf);
      this.bell = { x: clamp(mid + away * 0.12 * (w.right - w.left), w.left + r + 4, w.right - r - 4), y: w.top + depth * 0.35, r, cueAt: null };
    }
  }

  update(dt: number, g: TankGeom): void {
    if (!this.water) this.setUp(g);
    const w = (this.water = waterOf(g));
    if (!this.over) this.elapsed += dt;
    for (const f of this.flash) f.age += dt;
    this.flash = this.flash.filter((f) => f.age < 0.6);
    if (this.ball && this.goal) {
      const prev = { x: this.ball.x, y: this.ball.y };
      stepBall(this.ball, dt, w);
      this.netRoof(prev);
      if (goalScored(this.goal, w, prev, this.ball)) this.scoreGoal(w);
    }
    // A toy the owner moved glides to its new place; a bell moved there rings when it arrives.
    const toy = this.hoop ?? this.bell;
    if (toy && this.goTo) {
      const dx = this.goTo.x - toy.x;
      const dy = this.goTo.y - toy.y;
      const d = Math.hypot(dx, dy);
      const step = 50 * dt;
      if (d <= step) {
        toy.x = this.goTo.x;
        toy.y = this.goTo.y;
        this.goTo = null;
        if (this.bell && this.ringOnArrival) this.cue();
        this.ringOnArrival = false;
      } else {
        toy.x += (dx / d) * step;
        toy.y += (dy / d) * step;
      }
    }
  }

  /** The net has a roof: a ball dropping onto it from above rests on it instead of falling in. */
  private netRoof(prev: { x: number; y: number }): void {
    const b = this.ball!;
    const goal = this.goal!;
    const w = this.water!;
    const roof = w.floor - goal.h;
    const inside = (b.x - goal.x) * goal.side > 0 && (b.x - goal.x) * goal.side < goal.depth;
    if (inside && prev.y + b.r <= roof + 0.5 && b.y + b.r > roof) {
      b.y = roof - b.r;
      b.vy = -Math.abs(b.vy) * BOUNCE.floor;
    }
  }

  private scoreGoal(w: WaterBox): void {
    const b = this.ball!;
    const goal = this.goal!;
    this.flash.push({ x: b.x, y: b.y, age: 0 });
    sound.play('golden', { x: b.x, strength: 0.7 });
    this.fishScore += 1;
    this.events.push(2);
    this.placeReady = true;
    // The ball comes back out in the field away from the goal, and drifts down to the goal's height.
    const mid = (w.left + w.right) / 2;
    b.x = clamp(mid - goal.side * 0.12 * (w.right - w.left), w.left + b.r, w.right - b.r);
    const home = ballHome(goal, w, b.r);
    b.y = Math.max(w.top + b.r + 2, home - 24);
    b.vx = 0;
    b.vy = BALL_DRAG * (home - b.y);
  }

  /** Rings the bell, which the fish must touch within CUE_WINDOW_S. */
  cue(): void {
    if (!this.bell) return;
    this.bell.cueAt = this.elapsed;
    this.ringAt = this.elapsed;
    sound.play('bell', { x: this.bell.x, strength: 0.7, params: BELL_VOICE });
  }

  tap(x: number, y: number): boolean {
    const w = this.water;
    if (!w || this.over) return false;
    if (this.ball && this.goal) {
      const b = this.ball;
      const d = Math.hypot(b.x - x, b.y - y);
      if (this.role === 'place-goal') {
        // After a goal, and before the first, a tap puts the goal where it was tapped, clear of the ball.
        if (!this.placeReady) return false;
        let goal = placeGoal(x, b.r, w);
        const covers = (gl: GoalState) => (b.x - gl.x) * gl.side > -b.r && (b.x - gl.x) * gl.side < gl.depth + b.r;
        if (covers(goal)) goal = placeGoal(x + (x < b.x ? -1 : 1) * (goal.depth + 2 * b.r), b.r, w);
        if (covers(goal)) return false;
        this.goal = goal;
        this.placeReady = false;
        return true;
      }
      if (d > b.r + 12) return false;
      if (this.role === 'defend') {
        // Kicked away from the goal, out into the field; a kick near the goal is a save.
        if (Math.abs(b.x - this.goal.x) < 35 + 2 * b.r) this.score += 1;
        sound.play('pop', { x: b.x, strength: 0.35 });
        b.vx = -this.goal.side * 35 + (b.x - x) * 0.6;
        b.vy = -12 + (b.y - y) * 0.6;
        return true;
      }
      // Passed to the fish.
      sound.play('pop', { x: b.x, strength: 0.3 });
      const s = this.snout;
      const tx = s ? s.x : (w.left + w.right) / 2;
      const ty = s ? s.y : (w.top + w.floor) / 2;
      const dd = Math.hypot(tx - b.x, ty - b.y) || 1;
      b.vx = ((tx - b.x) / dd) * 30;
      b.vy = ((ty - b.y) / dd) * 30 - 4;
      return true;
    }
    if (this.hoop) {
      if (this.role !== 'move') return false;
      this.moveHoop(x, y);
      return true;
    }
    if (this.bell) {
      const b = this.bell;
      if (this.role === 'ring') {
        if (Math.hypot(b.x - x, b.y - y) > b.r + 12) return false;
        this.cue();
        return true;
      }
      // Hung somewhere new; it rings when it gets there.
      this.goTo = { x: clamp(x, w.left + b.r + 3, w.right - b.r - 3), y: clamp(y, w.top + b.r + 4, w.floor - b.r - 3) };
      this.ringOnArrival = true;
      b.cueAt = null;
      return true;
    }
    return false;
  }

  drag(x: number, y: number): void {
    if (this.hoop && this.role === 'move' && !this.over) this.moveHoop(x, y);
  }

  /** Puts the hoop somewhere new, facing the way the fish would come through it from where it is. */
  private moveHoop(x: number, y: number): void {
    const h = this.hoop!;
    const w = this.water!;
    const tx = clamp(x, w.left + h.r + 12, w.right - h.r - 12);
    const ty = clamp(y, w.top + h.r + 3, w.floor - h.r - 6);
    this.goTo = { x: tx, y: ty };
    if (this.snout && Math.abs(this.snout.x - tx) > 2) h.dir = this.snout.x < tx ? 1 : -1;
  }

  targets(): GameTarget[] {
    return [];
  }

  fishPop(): void {}

  /** Where the toy is, for the fish to come to. */
  private centre(): { x: number; y: number; r: number } {
    if (this.ball) return { x: this.ball.x, y: this.ball.y, r: this.ball.r };
    if (this.hoop) return { x: this.hoop.x, y: this.hoop.y, r: this.hoop.r };
    const b = this.bell!;
    return { x: b.x, y: b.y, r: b.r };
  }

  /**
   * Feels the fish's snout after it moved: a push of the ball, a goal, a pass through the hoop, a
   * touch of the bell. Each visit to the toy, each touch and each task is reported once.
   */
  feel(snout: SnoutView): void {
    this.snout = snout;
    const prev = this.prevSnout;
    this.prevSnout = { x: snout.x, y: snout.y };
    if (!this.water || this.over || snout.z > 0.45) {
      this.near = false;
      this.touching = false;
      return;
    }
    const c = this.centre();
    const d = Math.hypot(c.x - snout.x, c.y - snout.y);
    const nearAt = c.r + 8 + 0.25 * snout.length;
    if (!this.near && d < nearAt) {
      const sp = Math.hypot(snout.vx, snout.vy);
      // Coming to it: close, and heading for it rather than passing by or backing away.
      if (sp > 0.5 && ((c.x - snout.x) * snout.vx + (c.y - snout.y) * snout.vy) / (sp * Math.max(d, 1e-6)) > 0.3) {
        this.near = true;
        this.events.push(0);
      }
    } else if (this.near && d > nearAt * 1.6) this.near = false;
    let touch = false;
    if (this.ball) {
      const goal = this.goal!;
      const b = this.ball;
      const pushed = pushBall(b, snout, this.sr);
      touch = pushed || d < b.r + this.sr + 1;
      if (pushed && !this.touching) sound.play('pop', { x: b.x, strength: 0.2 });
      if (pushed && !this.pushedOn) {
        // A push that sends the ball toward the goal is the task, once for each time the snout meets the ball.
        const aim = goalAim(goal, this.water, b.r);
        const ax = aim.x - b.x;
        const ay = aim.y - b.y;
        const sp = Math.hypot(b.vx, b.vy);
        const al = Math.hypot(ax, ay) || 1;
        const toward = (b.vx * ax + b.vy * ay) / al;
        if (toward > 4 && toward > 0.5 * sp) {
          this.pushedOn = true;
          this.events.push(2);
        }
      }
    } else if (this.hoop) {
      const h = this.hoop;
      const rx = h.r * HOOP_ASPECT + this.sr + 1;
      const ry = h.r + this.sr + 1;
      touch = ((snout.x - h.x) / rx) ** 2 + ((snout.y - h.y) / ry) ** 2 < 1;
      if (prev && hoopPass(h, prev, snout, snout.z)) {
        sound.play('golden', { x: h.x, strength: 0.5 });
        this.fishScore += 1;
        this.events.push(2);
        this.flash.push({ x: h.x, y: h.y, age: 0 });
      }
    } else if (this.bell) {
      const b = this.bell;
      touch = d < b.r + this.sr + 1;
      if (touch && !this.touching) {
        if (bellCued(b, this.elapsed)) {
          sound.play('golden', { x: b.x, strength: 0.5 });
          this.fishScore += 1;
          this.events.push(2);
          this.flash.push({ x: b.x, y: b.y, age: 0 });
          b.cueAt = null;
        }
      }
    }
    if (touch && !this.touching) this.events.push(1);
    // A touch ends once the snout is clear of the toy by a few pixels.
    if (touch) this.touching = true;
    else if (d > c.r + this.sr + 4) {
      this.touching = false;
      this.pushedOn = false;
    }
  }

  task(): ToyTask | null {
    if (!this.water) return null;
    const c = this.centre();
    const pull = this.lesson ? clamp01(Math.exp(-(this.elapsed - this.lastTreatAt) / PULL_S)) : 0;
    const base = { kind: this.kind, lesson: this.lesson, skill: this.skill, x: c.x, y: c.y, r: c.r, vx: 0, vy: 0, pull };
    if (this.ball && this.goal) return { ...base, vx: this.ball.vx, vy: this.ball.vy, goal: goalAim(this.goal, this.water, this.ball.r) };
    if (this.hoop) return { ...base, through: this.hoop.dir };
    return { ...base, cued: bellCued(this.bell!, this.elapsed) };
  }

  /** The label of the fish's points in the score box. */
  private pointsLabel(): string {
    if (this.kind === 'ball') return this.role === 'pass' ? 'TOGETHER' : this.role === 'defend' ? 'FISH' : 'GOALS';
    if (this.kind === 'hoop') return this.role === 'still' ? 'LAPS' : 'HOOPS';
    return 'BELLS';
  }

  board(): BoardPart[] {
    const of = (n: number) => (this.points !== null ? `${n}/${this.points}` : String(n));
    const digits = (n: number) => Math.max(2, of(n).length);
    const parts: BoardPart[] = [{ label: 'TIME', value: String(Math.ceil(this.timeLeft)), digits: 2 }];
    if (this.role === 'defend') parts.push({ label: 'YOU', value: of(this.score), digits: digits(this.score) });
    parts.push({ label: this.pointsLabel(), value: of(this.fishScore), digits: digits(this.fishScore) });
    return parts;
  }

  result(): GameResult {
    const what = this.pointsLabel();
    const lines =
      this.kind === 'ball'
        ? this.role === 'defend'
          ? [`THE FISH SCORED ${this.fishScore}`, `YOU SAVED ${this.score}`]
          : [`${what === 'TOGETHER' ? 'GOALS TOGETHER' : 'GOALS'} ${this.fishScore}`]
        : this.kind === 'hoop'
          ? [`${what === 'LAPS' ? 'LAPS' : 'THROUGH THE HOOP'} ${this.fishScore}`]
          : [`BELLS ANSWERED ${this.fishScore}`];
    return { score: this.score, fishScore: this.fishScore, lines, title: this.title };
  }

  // ------------------------------------------------------------ drawing

  drawBack(r: Raster): void {
    // The far half of the hoop is behind a fish passing through it.
    const h = this.hoop;
    if (!h) return;
    const rx = Math.max(2, Math.round(h.r * HOOP_ASPECT));
    ring(r, h.x, h.y, rx, h.r, -1);
    ring(r, h.x, h.y, rx - 1, h.r - 1, -1);
  }

  draw(r: Raster, g: TankGeom): void {
    const w = this.water ?? waterOf(g);
    if (this.goal) this.drawGoal(r, w);
    if (this.ball) this.drawBall(r);
    if (this.hoop) this.drawHoop(r, w);
    if (this.bell) this.drawBell(r, w);
    for (const f of this.flash) {
      const rad = 3 + f.age * 22;
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2;
        r.set(f.x + Math.cos(a) * rad, f.y + Math.sin(a) * rad, INK);
      }
    }
  }

  private drawGoal(r: Raster, w: WaterBox): void {
    const g = this.goal!;
    const top = Math.round(w.floor - g.h);
    const back = Math.round(g.x + g.side * g.depth);
    const mouth = Math.round(g.x);
    const x0 = Math.min(mouth, back);
    const x1 = Math.max(mouth, back);
    // The net: a light dither inside the frame.
    for (let y = top + 1; y < w.floor; y++) for (let x = x0 + 1; x < x1; x++) if (dither(x, y, 3)) r.seti(x, y, INK);
    // After a goal, while the owner may move it, the frame blinks to say so.
    const blink = this.role === 'place-goal' && this.placeReady && !this.over && Math.floor(this.elapsed * 3) % 2 === 0;
    const v = blink ? PAPER : INK;
    // Posts, crossbar and the back of the net.
    r.fillRect(mouth - (g.side > 0 ? 1 : 0), top, 2, Math.round(w.floor - top) + 1, INK);
    r.hline(x0, x1, top, v);
    r.hline(x0, x1, top - 1, INK);
    r.vline(back, top, Math.round(w.floor), v);
  }

  private drawBall(r: Raster): void {
    const b = this.ball!;
    if (this.look) {
      r.fillCircle(b.x, b.y, b.r, PAPER);
      drawFitted(r, this.look, b.x, b.y, b.r * 2 + 1);
      return;
    }
    r.fillCircle(b.x, b.y, b.r, PAPER);
    r.circle(b.x, b.y, b.r, INK);
    // A patch that turns with the ball as it rolls.
    const a = (b.x / Math.max(1, b.r)) * 0.9;
    r.fillCircle(b.x + Math.cos(a) * b.r * 0.45, b.y + Math.sin(a) * b.r * 0.45, Math.max(0.6, b.r * 0.3), INK);
  }

  private drawHoop(r: Raster, w: WaterBox): void {
    const h = this.hoop!;
    // The stand: a thin post down to the gravel, with a foot.
    const foot = Math.round(w.floor);
    for (let y = Math.round(h.y + h.r + 1); y <= foot; y++) if (y % 2 === 0 || y > foot - 2) r.seti(Math.round(h.x), y, INK);
    r.hline(Math.round(h.x - 2), Math.round(h.x + 2), foot, INK);
    const rx = Math.max(2, Math.round(h.r * HOOP_ASPECT));
    ring(r, h.x, h.y, rx, h.r, 1);
    ring(r, h.x, h.y, rx - 1, h.r - 1, 1);
    // A hoop that takes the look of a wished thing wears it on top, so its opening still shows.
    const size = this.look ? Math.max(6, Math.min(12, Math.round(h.r))) : 0;
    if (this.look) drawFitted(r, this.look, h.x, h.y - h.r - 1 - size / 2, size);
    // A pennant on top shows the way through.
    const tx = Math.round(h.x);
    const ty = Math.round(h.y - h.r - 2 - size);
    r.vline(tx, ty - 3, ty, INK);
    r.seti(tx + h.dir, ty - 3, INK);
    r.seti(tx + h.dir, ty - 2, INK);
    r.seti(tx + 2 * h.dir, ty - 3, INK);
  }

  private drawBell(r: Raster, w: WaterBox): void {
    const b = this.bell!;
    const cued = bellCued(b, this.elapsed);
    const since = this.elapsed - this.ringAt;
    // A rung bell swings a pixel each way for a moment.
    const swing = since < 1.2 ? (Math.floor(since * 12) % 2 ? 1 : -1) : 0;
    const x = Math.round(b.x + swing);
    const y = Math.round(b.y);
    r.dottedLine(Math.round(b.x), w.top, x, y - b.r, INK);
    if (this.look) drawFitted(r, this.look, x, y, b.r * 2 + 1);
    else {
      // A dome with a flared rim and a clapper; rung, it blinks dark.
      const dark = cued && Math.floor(this.elapsed * 4) % 2 === 0;
      r.ellipseFn(x, y, b.r, b.r, (_px, _py, _u, v) => (v > 0.35 ? -1 : dark ? INK : PAPER));
      r.ellipseFn(x, y, b.r, b.r, (_px, _py, u, v) => (v > 0.35 ? -1 : u * u + v * v > 0.55 ? INK : -1));
      r.hline(x - b.r - 1, x + b.r + 1, Math.round(y + b.r * 0.4), INK);
      r.hline(x - b.r, x + b.r, Math.round(y + b.r * 0.4) - 1, INK);
      r.fillRect(x, Math.round(y + b.r * 0.4) + 1, 1, 2, INK);
    }
    if (cued) {
      // Sound rings on both sides while the fish may still answer it.
      const left = 1 - (this.elapsed - (b.cueAt ?? 0)) / CUE_WINDOW_S;
      const n = left > 0.66 ? 3 : left > 0.33 ? 2 : 1;
      for (let k = 1; k <= n; k++) {
        const rad = b.r + 1 + 2 * k;
        for (const s of [-1, 1]) for (let a = -0.5; a <= 0.5; a += 0.25) r.set(x + s * Math.cos(a) * rad, y + Math.sin(a) * rad, INK);
      }
    }
  }
}
