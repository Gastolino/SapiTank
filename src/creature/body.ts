/**
 * The fish's body: a chain of joints that follows the head, moved by a
 * burst-and-glide swimming rhythm. Nothing here loops: speed, tail beat and
 * the bend of the body all follow from the head's motion.
 *
 * The tank has depth. The body swims between the front layer (z 0) and the
 * shaded back layer (z 1), and deeper than 1 into a cave. Its heading never
 * passes the vertical, so it cannot loop in the plane of the glass: to reverse
 * it turns through the depth in a few stepped views, from side-on to head-on
 * and round again.
 */
import { TAU, angleDiff, clamp } from '../util/math';
import { noise1 } from '../util/noise';
import type { Pt } from '../render/raster';
import { VIEW } from './viewParams';

export const JOINTS = 40;
const MAX_BEND = 0.32;
/** The joint a fish turning in open water pivots about, a third of the way back. */
export const MID_PIVOT = Math.round(JOINTS * 0.35);

export interface MoveCommand {
  tx: number;
  ty: number;
  /** Cruising speed in pixels per second; 0 asks the fish to hover. */
  speed: number;
  /** Distance within which the fish slows down to arrive. */
  arrive: number;
  /** 0 calm, 1 urgent; urgent swimming bursts harder. */
  urgency: number;
  /** Whether the fish may swim steeply up or down. */
  steep: boolean;
  /** Amount of noise on the heading, in radians. */
  wander: number;
  /** Depth to swim toward: 0 the front layer, 1 the back layer, above 1 into a cave. */
  depth?: number;
  /** Fin backwards, away from the target, while facing it. */
  back?: boolean;
  /** Hold a view into the depth: 1 side-on, 0.15 head-on, as when entering a cave. */
  face?: number;
  /** Ease the snout onto the target and keep it there, as at the mouth of a hole. */
  pin?: boolean;
  /** Radius within which the fish hovers at its spot instead of steering for it. */
  near?: number;
  /** Arrive without overshooting: the fish slows in proportion to the distance left. */
  stop?: boolean;
  /** Swim freely, without braking for tight turns: cruising, patrolling, fleeing, chasing food. */
  free?: boolean;
  /**
   * Stop and hold still to show you something: the fins brake the fish to a stop where it is
   * and the snout settles onto the target, while the body straightens behind it.
   */
  hold?: boolean;
  /** While it holds, how many pixels the whole fish dips below where it holds, as in a nod or a bob. */
  dip?: number;
  /** How quickly a burst gets the fish up to speed, as a factor on the usual: a behemoth is slow to get going. */
  accel?: number;
  /** Make for the surface at speed without shying from it, as in the run up to a leap. */
  breach?: boolean;
  /**
   * Riding a current: the fish holds itself level, tail still, and the current carries it whole,
   * with this many pixels a second of gentle finning added, as up the stream of bubbles.
   */
  ride?: number;
  /**
   * How much tighter than usual the fish may turn at speed, as a factor, for an agile fish in a
   * burst of energy. It never turns tighter than keeps its body from folding (see FOLD_SAFE).
   */
  turn?: number;
}

/**
 * The most a turn may bend the body, in radians of heading per body length of path. A body that
 * follows its head round a curve bends by about its length times the turn rate over its speed, so
 * holding the turn rate under FOLD_SAFE x speed / length keeps a tight turn at speed under about
 * seventy degrees from snout to tail.
 */
export const FOLD_SAFE = 1.2;

/**
 * The stepped views of a turn through the depth, from side-on to head-on, as how side-on the
 * fish is at each: the view model's (viewParams.ts), read live so a set the lab hands over is
 * the one the turn steps through.
 */
const faceSteps = (): readonly number[] => VIEW.views;
/** The index of the head-on view, the last step, where the turn mirrors the heading. */
const headOn = (): number => VIEW.views.length - 1;

export interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** The glass at the fish's depth, which no part of the body may pass. */
  glassLeft: number;
  glassRight: number;
}

export const cruiseSpeedFor = (length: number): number => 5 + 0.45 * Math.pow(length, 0.9);

/** Lays the spine out behind the head at (x, y), each joint a segment from the last, shaking out `relax` of its bend. */
const layChain = (j: Pt[], x: number, y: number, heading: number, segLen: number, relax: number): void => {
  j[0].x = x;
  j[0].y = y;
  for (let i = 1; i < JOINTS; i++) {
    const prev = j[i - 1];
    const a0 = Math.atan2(j[i].y - prev.y, j[i].x - prev.x);
    const ref = i === 1 ? heading + Math.PI : Math.atan2(prev.y - j[i - 2].y, prev.x - j[i - 2].x);
    let diff = angleDiff(a0, ref) * (1 - relax);
    if (Math.abs(diff) > MAX_BEND) diff = Math.sign(diff) * MAX_BEND;
    const a = ref + diff;
    j[i].x = prev.x + Math.cos(a) * segLen;
    j[i].y = prev.y + Math.sin(a) * segLen;
  }
};

export class FishBody {
  x: number;
  y: number;
  heading: number;
  speed = 0;
  joints: Pt[] = [];
  length: number;
  segLen: number;
  tailPhase = 0;
  tailAmp = 0.2;
  tailFreq = 1;
  finPhase = 0;
  /** Seconds left in the current burst of tail beats. */
  burst = 0;
  private burstTarget = 0;
  private coastThreshold = 0.7;
  /** Upward drift from a swollen swim bladder, in pixels per second. */
  buoyancy = 0;
  /** Upward drift from a current, as in the stream of bubbles from the air stone, in pixels per second. */
  stream = 0;
  /**
   * Out of the water in a leap: the head flies on a falling arc and the body follows its path, until
   * the head comes back through the surface. Only then may the body be above the water.
   */
  airborne = false;
  private air = { vx: 0, vy: 0, gravity: 0, surface: 0 };
  /** Where the head came back into the water, for the scene to splash; the creature clears it. */
  splash: number | null = null;
  /** Extra downward pitch from swim bladder trouble. */
  headDown = 0;
  /** Whether the body is swimming under its own power. */
  limp = false;
  seed: number;
  turnRate = 0;
  /** Depth: 0 the front layer, 1 the back layer, above 1 inside a cave. */
  z = 0;
  zTarget = 0;
  /** The depth speed over the last frame, in z a second, positive going deeper; the drawing reads it. */
  vz = 0;
  /** How side-on the fish is turned, one of the view model's stepped views (VIEW.views). */
  face = 1;
  private faceStep = 0;
  private faceGoal = 0;
  private faceTimer = 0;
  /** A view into the depth the brain asks to hold, as an index into the stepped views, or null. */
  private faceGoalHeld: number | null = null;
  /** A turn through the depth in progress, and the count of them. */
  flipping = false;
  flips = 0;
  /** The joint the current turn pivots about, chosen so the snout lands on a near target. */
  flipPivot = MID_PIVOT;
  /** Whether this turn shows the fish's back (it turns away from the viewer) or its face. */
  flipAway = false;
  /**
   * The rules that moved the body this frame, by name, for the developer's scenario page: which
   * way of moving it took and what shaped it. Read only by tools; nothing in the game acts on it.
   */
  rules: string[] = [];
  /**
   * How the creature draws the fish, set before each update: whether it draws a
   * turn about the snout (at a hole) rather than about the turn's pivot, and
   * the scale it draws the fish at for its depth. A turn mirrors the body about
   * the point where its pivot is drawn, so the fish seen end-on stays put.
   */
  snoutTurn = false;
  drawScale = 1;
  private flipFast = false;
  private flipBurst = 0;
  private flipCooldown = 0;
  /** Where the middle of the body was, and when, as the last turn through the depth ended. */
  private turnedFrom: { x: number; y: number; t: number } | null = null;
  /** Nosing into a crevice or the gravel this frame, tilted on purpose. */
  private nosing = false;
  private lastTime = 0;
  /** Whether the body is finning backwards. */
  backing = false;
  private lastBounds: Bounds | null = null;
  private lastDt = 1 / 60;
  /** What is left of a shift that keeps a turned body inside the glass, eased in while the fish is end-on. */
  private easeX = 0;
  /** How far the held fish is dipped now, so the next dip moves it by the difference. */
  private dipped = 0;
  /** Whether the fish is holding still to show you something. */
  private holding = false;

  constructor(x: number, y: number, length: number, heading: number, seed: number) {
    this.x = x;
    this.y = y;
    this.heading = heading;
    this.length = length;
    this.segLen = length / (JOINTS - 1);
    this.seed = seed;
    for (let i = 0; i < JOINTS; i++)
      this.joints.push({ x: x - Math.cos(heading) * this.segLen * i, y: y - Math.sin(heading) * this.segLen * i });
  }

  setLength(length: number): void {
    this.length = length;
    this.segLen = length / (JOINTS - 1);
  }

  /** Places the fish deep in a hole, facing out of it, as it would be after going in. */
  settleInHole(): void {
    this.z = 1.35;
    this.zTarget = 1.35;
    this.faceStep = headOn();
    this.faceGoal = this.faceStep;
    this.faceGoalHeld = this.faceStep;
    this.face = faceSteps()[this.faceStep];
    this.speed = 0;
  }

  get cruise(): number {
    return cruiseSpeedFor(this.length);
  }

  /** Thrust level in [0, 1], used by the brain to measure exertion. */
  get thrust(): number {
    return this.burst > 0 ? 1 : 0;
  }

  /** Which way the fish faces across the tank: 1 right, -1 left. */
  get facing(): 1 | -1 {
    return Math.cos(this.heading) >= 0 ? 1 : -1;
  }

  update(dt: number, cmd: MoveCommand, b: Bounds, time: number): void {
    const prevHeading = this.heading;
    this.lastTime = time;
    this.lastBounds = b;
    this.lastDt = dt;
    if (!this.flipping) this.flipCooldown = Math.max(0, this.flipCooldown - dt);
    this.holding = !this.limp && !!cmd.hold;
    this.rules.length = 0;
    if (this.limp) this.rules.push('limp');
    else if (this.airborne) this.rules.push('air');
    if (this.limp) this.updateLimp(dt, b);
    else if (this.airborne) this.fly(dt, b);
    else this.steer(dt, cmd, b, time);
    // A current carries the whole fish up with it, keeping its shape, unless it is nosing into something
    // or holding still to show you something; a fish riding it adds a little finning of its own.
    const carry = this.limp || this.airborne || cmd.pin || (cmd.hold && cmd.ride === undefined) ? 0 : this.stream + (cmd.ride ?? 0);
    if (carry > 0) {
      this.rules.push('carried');
      const dy = Math.min(carry * dt, Math.max(0, this.y - b.top));
      this.y -= dy;
      for (const j of this.joints) j.y -= dy;
    }
    this.updateDepth(dt, cmd);
    this.updateFace(dt);
    if (this.easeX) this.slide(clamp(this.easeX, -90 * dt, 90 * dt));
    // A turn through the depth mirrors the heading at its midpoint; that is not a turn rate.
    this.turnRate = this.flipping ? 0 : angleDiff(this.heading, prevHeading) / Math.max(dt, 1e-4);
    this.followChain(dt);
    this.updateRhythm(dt, cmd);
  }

  /**
   * Leaps out of the water: the head sets off at (vx, vy) pixels a second and falls back under
   * gravity, through the surface at row `surface`. A fish mid-turn or dead does not leap.
   */
  leap(vx: number, vy: number, gravity: number, surface: number): boolean {
    if (this.flipping || this.limp || this.airborne) return false;
    this.airborne = true;
    this.air = { vx, vy, gravity, surface };
    this.burst = 0;
    this.backing = false;
    this.speed = Math.hypot(vx, vy);
    this.heading = Math.atan2(vy, vx);
    this.clampPitch(1.2);
    return true;
  }

  /**
   * In the air the head follows its arc and points along it, within the pitch the body allows; the
   * side glass still stops it. Back through the surface, it swims on into the water, slowed.
   */
  private fly(dt: number, b: Bounds): void {
    const a = this.air;
    a.vy += a.gravity * dt;
    this.x += a.vx * dt;
    this.y += a.vy * dt;
    if (this.x < b.left || this.x > b.right) {
      this.x = clamp(this.x, b.left, b.right);
      a.vx = 0;
    }
    if (a.vx !== 0) this.heading = Math.atan2(a.vy, a.vx);
    this.clampPitch(1.2);
    this.speed = Math.hypot(a.vx, a.vy);
    if (a.vy > 0 && this.y > a.surface + 1) {
      this.airborne = false;
      this.splash = this.x;
      // The water takes some of its way; it dives on with the rest, and bursts on down.
      this.speed *= 0.8;
      this.burst = 0.3;
      this.burstTarget = this.speed;
    }
  }

  /** Seconds each stepped view of a turn lasts, on average: a long body turns more slowly, a startled one fast. */
  private get meanStep(): number {
    return this.flipFast ? VIEW.stepFast : Math.min(VIEW.stepMax, VIEW.stepBase + this.length * VIEW.stepPerPx);
  }

  /** Seconds the next stepped view of a turn lasts. */
  private get stepSeconds(): number {
    if (this.flipFast) return VIEW.stepFast;
    // A little unevenness keeps any two turns from matching frame for frame.
    return this.meanStep * (0.85 + Math.random() * 0.3);
  }

  private updateDepth(dt: number, cmd: MoveCommand): void {
    if (cmd.depth !== undefined) this.zTarget = cmd.depth;
    if (this.limp) this.zTarget = Math.min(this.zTarget, 1);
    const inCave = this.z > 1 || this.zTarget > 1;
    const rate = inCave ? 0.3 : 0.22 + 0.45 * Math.min(1, this.speed / Math.max(1, this.cruise));
    const dz = this.zTarget - this.z;
    const step = Math.sign(dz) * Math.min(Math.abs(dz), rate * dt);
    this.z += step;
    // The depth speed this frame, which the drawing reads to tilt the fish into its approach.
    this.vz = dt > 0 ? step / dt : 0;
  }

  private updateFace(dt: number): void {
    if (!this.flipping) {
      // Only a fish swimming mostly into or out of the picture shows three-quarters of its side;
      // one crossing the glass at speed keeps its side-on swim while it changes layer.
      const crossing =
        !this.limp && this.z <= 1 && this.zTarget <= 1 && Math.abs(this.zTarget - this.z) > 0.22 && this.speed < this.cruise * 0.35;
      this.faceGoal = this.faceGoalHeld ?? (crossing ? 1 : 0);
    }
    this.faceTimer -= dt;
    if (this.faceTimer > 0 || this.faceStep === this.faceGoal) return;
    this.faceTimer = this.stepSeconds;
    let next = this.faceStep + (this.faceGoal > this.faceStep ? 1 : -1);
    // A startled fish snaps round, skipping the three-quarter view.
    if (this.flipFast && next === 1) next = this.faceGoal > this.faceStep ? Math.min(2, headOn()) : 0;
    this.faceStep = next;
    this.face = faceSteps()[this.faceStep];
    if (this.flipping && this.faceStep === headOn() && this.faceGoal === headOn()) {
      // Head-on: the body has turned through the depth and now faces the other way.
      this.mirror();
      this.faceGoal = 0;
    } else if (this.flipping && this.faceStep === 0 && this.faceGoal === 0) {
      this.flipping = false;
      this.flipCooldown = 1 + this.length * 0.004;
      this.turnedFrom = { ...this.middle(), t: this.lastTime };
      if (this.flipFast) {
        // The escape: a hard burst straight away.
        this.burst = 0.35;
        this.burstTarget = Math.max(this.flipBurst, this.cruise);
      }
      this.flipFast = false;
    }
  }

  /** Starts a turn through the depth toward a target behind the fish. */
  private startFlip(cmd: MoveCommand): void {
    this.flipping = true;
    this.flips += 1;
    this.flipFast = cmd.urgency >= 0.7;
    this.flipBurst = cmd.speed;
    if (this.snoutTurn) {
      // Drawn turning about its snout, as at the mouth of a hole, it turns about its snout.
      this.flipPivot = 0;
    } else if (this.faceStep > 0) {
      // Already turned into the depth, it is drawn about its middle; the turn keeps that pivot.
      this.flipPivot = MID_PIVOT;
    } else {
      const behind = (this.x - cmd.tx) * this.facing;
      // A near target: pivot near the snout, so it lands on the target instead of past it.
      this.flipPivot = this.pivotInside(Math.round((JOINTS - 1) * clamp(behind / (2 * this.length), 0.03, 0.35)));
    }
    // Near the front glass it turns away from the viewer; at the back, toward them; between, either way.
    this.flipAway = this.z < 0.35 ? true : this.z > 0.65 ? false : Math.random() < 0.5;
    if (this.faceStep === headOn()) {
      this.mirror();
      this.faceGoal = 0;
    } else this.faceGoal = headOn();
  }

  /** The middle of the body: the mean of its joints. */
  private middle(): { x: number; y: number } {
    let x = 0;
    let y = 0;
    for (const j of this.joints) {
      x += j.x;
      y += j.y;
    }
    return { x: x / JOINTS, y: y / JOINTS };
  }

  /**
   * Whether the fish may turn round again. Once turned, a fish keeps its new way until it has
   * gone most of a body length, or a few seconds have passed, or the glass ahead stops it; only a
   * fright turns it sooner. So it never turns back and forth on the spot.
   */
  private mayTurnAgain(b: Bounds, time: number, urgent: boolean): boolean {
    const from = this.turnedFrom;
    if (urgent || !from) return true;
    const m = this.middle();
    const room = this.facing > 0 ? b.right - this.x : this.x - b.left;
    return Math.hypot(m.x - from.x, m.y - from.y) >= 0.75 * this.length || time - from.t > 5 || room < 0.25 * this.length;
  }

  /** Keeps the heading within `limit` of level, on the side the fish faces, so it never passes the vertical. */
  private clampPitch(limit: number): void {
    const facing = this.facing;
    const p = clamp(Math.atan2(Math.sin(this.heading), Math.cos(this.heading) * facing), -limit, limit);
    this.heading = facing > 0 ? p : Math.PI - p;
  }

  /** Where joint k of the body is drawn across the tank, the body shrunk toward the snout for depth. */
  private drawnX(k: number): number {
    const head = this.joints[0].x;
    return head + (this.joints[k].x - head) * this.drawScale;
  }

  /** The leftmost and rightmost joints. */
  private span(): { minX: number; maxX: number } {
    let minX = Infinity;
    let maxX = -Infinity;
    for (const j of this.joints) {
      minX = Math.min(minX, j.x);
      maxX = Math.max(maxX, j.x);
    }
    return { minX, maxX };
  }

  /**
   * The joints as they will be when a turn starting now reaches end-on, two steps on
   * (one when startled): the fish makes way, losing it unless startled, the glass
   * stops its snout, and its spine shakes out some of its bend as it slows.
   */
  private jointsWhenEndOn(b: Bounds): Pt[] {
    const j = this.joints.map((p) => ({ x: p.x, y: p.y }));
    // In steps of at least a frame at 120 per second, and never more than four seconds of them: the
    // first frame of a page can last no time at all, and a forecast in steps of nothing never ends.
    const dt = Math.max(this.lastDt, 1 / 120);
    const frames = Math.min(480, Math.round(((this.flipFast ? 1 : 2) * this.meanStep) / dt));
    let x = this.x;
    let y = this.y;
    let v = this.speed;
    // The frame a turn starts, the fish makes no way; its spine still relaxes.
    layChain(j, x, y, this.heading, this.segLen, this.relaxOver(dt, v));
    for (let f = 0; f < frames; f++) {
      if (!this.flipFast) v *= Math.exp(-dt * 5);
      x = clamp(x + Math.cos(this.heading) * v * dt, b.left, b.right);
      y = clamp(y + Math.sin(this.heading) * v * dt, b.top, b.bottom);
      layChain(j, x, y, this.heading, this.segLen, this.relaxOver(dt, v));
    }
    return j;
  }

  /**
   * The pivot for a turn begun side-on: the joint asked for or, near the glass, the
   * first one further back about which the turned body will fit inside the glass,
   * as the body will be when it is end-on. The mirror then needs no shift, which
   * would carry the end-on fish sideways. The turned body is put just inside the
   * glass it turned at, so the snout lands as far from the other glass as it can:
   * a big fish that reaches that glass before it may turn again runs into it.
   */
  private pivotInside(asked: number): number {
    const b = this.lastBounds;
    if (!b) return asked;
    const j = this.jointsWhenEndOn(b);
    let minX = Infinity;
    let maxX = -Infinity;
    for (const p of j) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
    }
    // The point mirrored about must keep both ends of the turned body inside the glass.
    const lo = (b.glassLeft + maxX) / 2;
    const hi = (b.glassRight + minX) / 2;
    const head = j[0].x;
    let best = asked;
    let bestOver = Infinity;
    for (let k = asked; k < JOINTS; k++) {
      // Where joint k will be drawn when the body is mirrored about it.
      const m = head + (j[k].x - head) * this.drawScale;
      const over = Math.max(0, lo - m) + Math.max(0, m - hi);
      if (over < bestOver) {
        best = k;
        bestOver = over;
      }
      if (over <= 0) break;
    }
    return best;
  }

  /** Moves the whole body sideways, taking it off what is left to ease in. */
  private slide(dx: number): void {
    for (const j of this.joints) j.x += dx;
    this.x += dx;
    this.easeX -= dx;
  }

  /**
   * Mirrors the body about the point where the turn's pivot is drawn, so the fish
   * seen end-on stays where it is, and keeps every joint inside the glass.
   */
  private mirror(): void {
    if (this.easeX) this.slide(this.easeX);
    const pivot = this.drawnX(this.flipPivot);
    for (const j of this.joints) j.x = 2 * pivot - j.x;
    this.x = this.joints[0].x;
    const b = this.lastBounds;
    if (b) {
      const { minX, maxX } = this.span();
      // The pivot was chosen to keep the turned body inside the glass. What is left, from the way
      // the fish made on its way round or a turn that had to keep its pivot, as at the mouth of a
      // hole, is eased in over the next few frames while the fish is end-on, so it does not hop.
      this.easeX = Math.max(b.glassLeft - minX, 0) - Math.max(maxX - b.glassRight, 0);
    }
    this.heading = Math.atan2(Math.sin(Math.PI - this.heading), Math.cos(Math.PI - this.heading));
    // Turning away from the viewer carries it a little deeper; turning toward them, a little nearer.
    if (this.z <= 1) this.z = clamp(this.z + (this.flipAway ? 0.06 : -0.06), 0, 1);
  }

  private steer(dt: number, cmd: MoveCommand, b: Bounds, time: number): void {
    let dx = cmd.tx - this.x;
    const dy = cmd.ty - this.y;
    const dist = Math.hypot(dx, dy);
    this.backing = !!cmd.back;
    this.nosing = !!cmd.pin;
    this.faceGoalHeld =
      cmd.face === undefined ? null : faceSteps().reduce((best, v, i) => (Math.abs(v - cmd.face!) < Math.abs(faceSteps()[best] - cmd.face!) ? i : best), 0);
    // A dip that ends with the hold leaves the fish where it is.
    if (!cmd.hold) this.dipped = 0;
    if (cmd.pin) {
      this.rules.push('nose');
      // Nosing into a crevice or the gravel: the whole fish tilts about its middle to point at the
      // spot, tail up, as a fish feeding on the bottom does, and its snout settles onto it.
      this.speed *= Math.exp(-dt * 6);
      const mid = this.joints[MID_PIVOT];
      const aim = Math.atan2(cmd.ty - mid.y, cmd.tx - mid.x);
      const facing = this.facing;
      const pitch = clamp(Math.atan2(Math.sin(aim), Math.cos(aim) * facing), -1.1, 1.1);
      const before = this.heading;
      this.heading += clamp(angleDiff(facing > 0 ? pitch : Math.PI - pitch, this.heading), -1.2 * dt, 1.2 * dt);
      this.rotateAbout(MID_PIVOT, angleDiff(this.heading, before));
      const k = 1 - Math.exp(-dt * 4);
      this.x += (cmd.tx - this.x) * k;
      this.y += (cmd.ty - this.y) * k;
      return;
    }
    this.clampPitch(1.2);
    if (this.flipping) {
      this.rules.push('turning');
      // Mid-turn the fish pivots where it is, losing way; a startled fish keeps its way.
      if (!this.flipFast) this.speed *= Math.exp(-dt * 5);
      this.x += Math.cos(this.heading) * this.speed * dt;
      this.y += Math.sin(this.heading) * this.speed * dt - this.buoyancy * dt;
      this.contain(b);
      return;
    }
    if (cmd.hold) {
      this.rules.push('hold');
      this.holdStill(dt, cmd, b);
      return;
    }
    const facing = this.facing;
    const near = cmd.near ?? 6;
    const hovering = cmd.speed <= 0.4;
    // A target behind the snout (more behind it than above or below it) is reached by
    // turning through the depth; the heading below cannot pass the vertical.
    const behind = (this.x - cmd.tx) * facing;
    // Just past a spot, a fish fins back to it rather than turning round. One already at its spot
    // hovers there: a spot a hair behind the snout is no reason to back and fill, back and fill.
    if (!cmd.free && !cmd.back && behind > Math.max(2, 0.1 * this.length) && behind > 0.5 * Math.abs(dy) && dist > 0.5 * near && dist < near + 0.4 * this.length) {
      this.backing = true;
      this.rules.push('back-to-spot');
      this.burst = 0;
      const want = Math.min(cmd.speed * 0.3 + 1, 0.8 * dist);
      this.speed += (want - this.speed) * (1 - Math.exp(-dt * 3));
      const level = facing > 0 ? 0 : Math.PI;
      const before = this.heading;
      this.heading += clamp(angleDiff(level, this.heading), -1.5 * dt, 1.5 * dt);
      this.clampPitch(1.2);
      this.rotateAbout(MID_PIVOT, angleDiff(this.heading, before));
      this.x -= Math.cos(this.heading) * this.speed * dt;
      this.y += clamp(dy, -0.6 * this.speed * dt - 0.2, 0.6 * this.speed * dt + 0.2) - this.buoyancy * dt;
      this.contain(b);
      return;
    }
    const wantsRound = !cmd.back && cmd.face === undefined && !hovering && dist > near && behind > Math.max(3, this.length * 0.12) && behind > 0.5 * Math.abs(dy);
    if (wantsRound && this.flipCooldown <= 0 && this.mayTurnAgain(b, time, cmd.urgency >= 0.7)) {
      this.rules.push('turn-start');
      this.startFlip(cmd);
      return;
    }
    // Just turned and not yet free to turn again, it carries on its way for now and comes round later.
    if (wantsRound) {
      this.rules.push('carry-on');
      dx = this.facing * Math.max(Math.abs(dx), this.length);
    }
    if (!cmd.steep && Math.abs(dx) < Math.abs(dy) * 0.6 && dist > 6) {
      // Fish rarely swim straight up or down; it rises or sinks on a slant.
      this.rules.push('slant');
      dx = facing * Math.abs(dy) * 0.8;
    }
    let desired = Math.atan2(dy, dx);
    if (hovering && dist < near) {
      // Hovering at its spot: the fish levels out facing the way it was going, instead of
      // pointing at a target beneath its nose or turning circles around it.
      desired = (facing > 0 ? 0 : Math.PI) + noise1(time * 0.2 + this.seed, this.seed + 1) * 0.12;
      this.rules.push('hover');
    }
    desired += noise1(time * 0.35 + this.seed * 0.01, this.seed) * cmd.wander;

    // Avoid the walls, looking further ahead the faster and longer the fish is.
    const margin = 4 + this.length * 0.12 + this.speed * 0.25;
    let ax = Math.cos(desired);
    let ay = Math.sin(desired);
    const push = (d: number) => clamp((margin - d) / margin, 0, 1);
    ax += push(this.x - b.left) * 2.2 - push(b.right - this.x) * 2.2;
    ay += (cmd.breach ? 0 : push(this.y - b.top) * 2.2) - push(b.bottom - this.y) * 2.2;
    if (Math.hypot(ax - Math.cos(desired), ay - Math.sin(desired)) > 0.05) this.rules.push('wall');
    desired = Math.atan2(ay, ax);
    desired += this.headDown * 0.6;
    // The heading keeps its facing: it may point up or down, never back over the top.
    const limit = cmd.steep ? 1.2 : 0.8;
    const pitchOf = (a: number) => clamp(Math.atan2(Math.sin(a), Math.cos(a) * facing), -limit, limit);
    const fromPitch = (p: number) => (facing > 0 ? p : Math.PI - p);
    desired = fromPitch(pitchOf(desired));

    // Pectoral fins let a small fish turn on the spot; a long body cannot, so
    // it turns in wide arcs instead of wrapping itself around its head.
    const slow = 1 - Math.min(1, this.speed / Math.max(1, this.cruise));
    const maxTurn = 2.4 / (1 + this.length / 45) + (1.3 * slow) / (1 + this.length / 30);
    const maxTurnSlow = 2.4 / (1 + this.length / 45) + 1.3 / (1 + this.length / 30);
    // Like the snake, the head turns only as it goes, along a curve no tighter than about a third of
    // its length across; a head that cannot swing round where it is cannot coil the body behind it.
    let turnNow = Math.min(maxTurn, 0.3 + this.speed / (0.3 * this.length));
    // An agile fish in a burst turns tighter at speed, though never tighter than its body can follow unfolded.
    if (cmd.turn && cmd.turn > 1) turnNow = Math.max(turnNow, Math.min(turnNow * cmd.turn, (FOLD_SAFE * this.speed) / this.length));
    if (Math.abs(angleDiff(desired, this.heading)) > turnNow * dt + 1e-6) this.rules.push('turn-limited');
    const before = this.heading;
    this.heading += clamp(angleDiff(desired, this.heading), -turnNow * dt, turnNow * dt);
    this.heading = fromPitch(pitchOf(this.heading));
    // Come to a halt, it turns as one, about its middle, so its head never bends against its body.
    this.rotateAbout(MID_PIVOT, angleDiff(this.heading, before) * clamp(1 - this.speed / (0.25 * Math.max(1, this.cruise)), 0, 1));

    let want = cmd.speed * clamp(dist / Math.max(1, cmd.arrive), 0, 1);
    if (cmd.stop) want = Math.min(want, 0.7 * dist);
    // A target steeper than the fish may point is reached by rising or sinking on the fins.
    let lift = 0;
    if (!hovering && dist > near && Math.abs(Math.atan2(dy, Math.abs(dx))) > limit) {
      this.rules.push('fin-lift');
      lift = Math.sign(dy) * Math.min(0.3 * this.cruise, 0.8 * Math.abs(dy));
      want = Math.min(want, (Math.abs(lift) * Math.max(0, dx * facing)) / Math.max(1, Math.abs(dy)));
    }
    // Brake only for a target inside the turning circle, which the fish would otherwise orbit.
    if (!cmd.free && this.burst <= 0) {
      const theta = Math.abs(angleDiff(Math.atan2(dy, dx), this.heading));
      const r = this.speed / Math.max(0.3, maxTurn);
      const s = Math.sin(theta);
      if (theta < Math.PI / 2 && s > 0.05 && dist < 2 * r * s) {
        this.rules.push('brake');
        want = Math.min(want, (0.9 * maxTurnSlow * dist) / (2 * s));
      }
    }
    if (cmd.back) {
      // Finning backwards: the pectoral fins push gently; no tail bursts.
      this.rules.push('back-asked');
      this.burst = 0;
      this.speed += (cmd.speed - this.speed) * (1 - Math.exp(-dt * 2));
    } else if (this.burst > 0) {
      this.rules.push('burst');
      this.burst -= dt;
      this.speed += (this.burstTarget - this.speed) * (1 - Math.exp(-dt * 5 * (cmd.accel ?? 1)));
    } else {
      this.rules.push(want <= 0.4 ? 'fins' : 'coast');
      this.speed *= Math.exp(-dt * 1.1);
      if (want > 0.4 && this.speed < want * this.coastThreshold) {
        // A burst of a few tail beats; the thresholds vary so that no two bursts match.
        this.burst = 0.22 + Math.random() * 0.3 + cmd.urgency * 0.15;
        this.burstTarget = want * (1.2 + Math.random() * 0.35 + cmd.urgency * 0.6);
        this.coastThreshold = 0.5 + Math.random() * 0.35;
      } else if (want <= 0.4) {
        // Hovering: the pectoral fins hold the fish nearly still.
        this.speed += (want - this.speed) * (1 - Math.exp(-dt * 2));
      }
    }

    const way = cmd.back ? -1 : 1;
    this.x += Math.cos(this.heading) * this.speed * dt * way;
    this.y += Math.sin(this.heading) * this.speed * dt * way - this.buoyancy * dt + lift * dt;
    if (hovering) this.y += Math.sin(time * 0.9 + this.seed) * 0.6 * dt;
    this.contain(b);
  }

  /**
   * Holding still to show you something. The fins brake the fish to a stop where it is,
   * along the way it was going. Seen side-on it levels out and uncoils its body behind its
   * snout, bend by bend, which a still head does not do by itself; turned toward you it
   * keeps its shape, so it does not glide or swing as it faces you. The snout settles onto
   * the target, no faster than the fish cruises, and a dip moves the whole fish down and
   * back up as one, so its spine does not bend.
   */
  private holdStill(dt: number, cmd: MoveCommand, b: Bounds): void {
    this.burst = 0;
    this.speed *= Math.exp(-dt * 10);
    if (this.face >= 1) {
      const level = this.facing > 0 ? 0 : Math.PI;
      this.heading += clamp(angleDiff(level, this.heading), -1.5 * dt, 1.5 * dt);
      this.uncoil(Math.exp(-dt * 4));
    }
    const k = 1 - Math.exp(-dt * 5);
    const most = this.cruise * dt;
    this.x += Math.cos(this.heading) * this.speed * dt + clamp((cmd.tx - this.x) * k, -most, most);
    this.y += Math.sin(this.heading) * this.speed * dt + clamp((cmd.ty - this.y) * k, -most, most) - this.buoyancy * dt;
    // A dip goes no lower than the floor lets the snout, so the fish keeps its shape near the gravel.
    let d = (cmd.dip ?? 0) - this.dipped;
    if (d > 0) d = Math.min(d, Math.max(0, b.bottom - this.y));
    this.dipped += d;
    this.y += d;
    for (const j of this.joints) j.y += d;
    this.contain(b);
  }

  private updateLimp(dt: number, b: Bounds): void {
    // A dead fish drifts down and settles on the gravel.
    this.speed *= Math.exp(-dt * 2);
    this.x += Math.cos(this.heading) * this.speed * dt;
    this.y = Math.min(b.bottom, this.y + 4 * dt);
    const flat = Math.cos(this.heading) >= 0 ? 0 : Math.PI;
    this.heading += angleDiff(flat, this.heading) * (1 - Math.exp(-dt * 0.5));
    this.contain(b);
  }

  /** Times the head ran into the side glass while swimming at speed. */
  bumps = 0;
  private pinned = false;

  private contain(b: Bounds): void {
    const fast = this.speed > this.cruise * 0.3 && !this.limp;
    const side = this.clamp(b);
    // Count the moment of impact, not every frame spent against the glass. The surface and the gravel are not glass.
    if (side && !this.pinned && fast) this.bumps += 1;
    this.pinned = side;
  }

  /**
   * Keeps the head inside the water. The fish slides along the glass and loses
   * speed when it swims into a bound; when a bound moves under it, as the
   * floor rises toward the back layer, it is eased along without losing way.
   */
  private clamp(b: Bounds): boolean {
    const way = this.backing ? -1 : 1;
    const vx = Math.cos(this.heading) * this.speed * way;
    const vy = Math.sin(this.heading) * this.speed * way;
    const ease = 20 * this.lastDt;
    let hit = false;
    let side = false;
    if (this.x < b.left) {
      if (vx < 0) {
        this.x = b.left;
        hit = side = true;
      } else this.x = Math.min(b.left, this.x + ease);
    } else if (this.x > b.right) {
      if (vx > 0) {
        this.x = b.right;
        hit = side = true;
      } else this.x = Math.max(b.right, this.x - ease);
    }
    if (this.y < b.top) {
      if (vy < 0) {
        this.y = b.top;
        hit = true;
      } else this.y = Math.min(b.top, this.y + ease);
    } else if (this.y > b.bottom) {
      if (vy > 0) {
        this.y = b.bottom;
        hit = true;
      } else this.y = Math.max(b.bottom, this.y - ease);
    }
    if (hit && !this.limp) this.speed *= 0.85;
    return side;
  }

  private followChain(dt: number): void {
    // A head that moves back into its body, as when the fish fins backwards or nudges back while it
    // rests, takes the whole body back with it, as a fish does. Laid behind the head joint by joint,
    // the spine would be pushed like a rope and buckle into coils.
    const j = this.joints;
    const ux = j[1].x - j[0].x;
    const uy = j[1].y - j[0].y;
    const len = Math.hypot(ux, uy);
    if (len > 1e-6) {
      const sx = this.x - j[0].x;
      const sy = this.y - j[0].y;
      if (sx * ux + sy * uy > 0)
        for (const p of j) {
          p.x += sx;
          p.y += sy;
        }
    }
    // Holding still turned toward you, it keeps its shape: the fish is drawn about its middle
    // then, and a spine still straightening behind the snout would carry the middle up or down.
    const keep = this.holding && this.face < 1;
    layChain(this.joints, this.x, this.y, this.heading, this.segLen, keep ? 0 : this.relaxOver(dt, this.speed));
    // In the air the body follows the arc its head flies; straightening it there would throw the head off its arc.
    if (keep || this.limp || this.flipping || this.airborne) return;
    // Swimming, the body follows the path its head takes, like the snake in the old game. Come to a
    // halt, it straightens itself about its middle, a small fish briskly and a big one slowly, so it
    // never rests coiled; a body folded back past a right angle straightens even while it moves.
    const halted = clamp(1 - this.speed / (0.25 * Math.max(1, this.cruise)), 0, 1);
    let fold = 0;
    for (let i = 1; i < JOINTS; i++) {
      const a = Math.atan2(j[i - 1].y - j[i].y, j[i - 1].x - j[i].x);
      fold = Math.max(fold, Math.abs(angleDiff(a, this.heading)));
    }
    const rate = halted * 3 * Math.sqrt(15 / Math.max(15, this.length)) + 4 * Math.max(0, fold - Math.PI / 2);
    if (rate > 0) {
      this.rules.push(fold > Math.PI / 2 ? 'unfold' : 'straighten');
      this.straightenAbout(MID_PIVOT, Math.exp(-dt * rate));
    }
    // At rest it also levels out, the whole fish tilting about its middle, rather than hang on a slant.
    if (halted > 0 && !this.nosing) {
      this.rules.push('level');
      const level = this.facing > 0 ? 0 : Math.PI;
      const turn = clamp(angleDiff(level, this.heading), -0.6 * halted * dt, 0.6 * halted * dt);
      this.heading += turn;
      this.rotateAbout(MID_PIVOT, turn);
    }
  }

  /**
   * Eases every bend of the spine toward straight by the factor k, keeping joint m and the
   * segment ahead of it where they are: the front of the body and the tail both swing in
   * toward the line, as a fish straightens about its middle. The head moves with it.
   */
  private straightenAbout(m: number, k: number): void {
    const j = this.joints;
    // Directions of the segments, each from a joint to the one behind it; segment i runs from i-1 to i.
    const dir: number[] = [this.heading + Math.PI];
    for (let i = 1; i < JOINTS; i++) dir.push(Math.atan2(j[i].y - j[i - 1].y, j[i].x - j[i - 1].x));
    const bend: number[] = [];
    for (let i = 0; i + 1 < JOINTS; i++) bend.push(angleDiff(dir[i + 1], dir[i]));
    const nd = dir.slice();
    for (let i = m; i + 1 < JOINTS; i++) nd[i + 1] = nd[i] + bend[i] * k;
    for (let i = m - 1; i >= 0; i--) nd[i] = nd[i + 1] - bend[i] * k;
    for (let i = m; i + 1 < JOINTS; i++) j[i + 1] = { x: j[i].x + Math.cos(nd[i + 1]) * this.segLen, y: j[i].y + Math.sin(nd[i + 1]) * this.segLen };
    for (let i = m; i >= 1; i--) j[i - 1] = { x: j[i].x - Math.cos(nd[i]) * this.segLen, y: j[i].y - Math.sin(nd[i]) * this.segLen };
    this.x = j[0].x;
    this.y = j[0].y;
    this.heading = nd[0] - Math.PI;
    // A body straightened steeper than a fish may point turns as a whole to the steepest it may,
    // so the head is never bent against it.
    const before = this.heading;
    this.clampPitch(0.8);
    this.rotateAbout(m, angleDiff(this.heading, before));
  }

  /**
   * Turns the whole fish by `turn` about joint m, as a slow fish yaws or tilts on its fins about
   * its middle: the head swings one way and the tail the other, and the body keeps its shape.
   */
  private rotateAbout(m: number, turn: number): void {
    if (turn === 0) return;
    const p = this.joints[m];
    const px = p.x;
    const py = p.y;
    const c = Math.cos(turn);
    const sn = Math.sin(turn);
    const spin = (q: { x: number; y: number }): void => {
      const dx = q.x - px;
      const dy = q.y - py;
      q.x = px + dx * c - dy * sn;
      q.y = py + dx * sn + dy * c;
    };
    for (const q of this.joints) spin(q);
    const head = { x: this.x, y: this.y };
    spin(head);
    this.x = head.x;
    this.y = head.y;
  }

  /**
   * Eases each joint's bend from the segment before it toward straight by the factor k,
   * laying the spine out again from the snout: it unwinds like a spring rather than
   * folding in on itself.
   */
  private uncoil(k: number): void {
    const j = this.joints;
    const dirs: number[] = [];
    for (let i = 1; i < JOINTS; i++) dirs.push(Math.atan2(j[i].y - j[i - 1].y, j[i].x - j[i - 1].x));
    let before = this.heading + Math.PI;
    let after = before;
    for (let i = 1; i < JOINTS; i++) {
      after += angleDiff(dirs[i - 1], before) * k;
      before = dirs[i - 1];
      j[i] = { x: j[i - 1].x + Math.cos(after) * this.segLen, y: j[i - 1].y + Math.sin(after) * this.segLen };
    }
  }

  /**
   * How much of its bend the spine shakes out in dt: it is springy and straightens
   * itself, quickly when the fish is still and gently while it swims, so a long
   * body never piles up in a knot.
   */
  private relaxOver(dt: number, speed: number): number {
    const slow = 1 - Math.min(1, speed / Math.max(1, this.cruise));
    // In the air a leaping fish holds itself stiff, so its body does not trace the whole arc its head flies.
    if (this.airborne) return 1 - Math.exp(-dt * 3);
    return this.limp ? 0 : 1 - Math.exp(-dt * (0.6 + 2.4 * slow));
  }

  private updateRhythm(dt: number, cmd: MoveCommand): void {
    const size = Math.pow(30 / Math.max(10, this.length), 0.3);
    const bursting = this.burst > 0 && !this.limp;
    const freq = bursting ? (2.2 + 2 * cmd.urgency) * size : (0.8 + 0.6 * Math.min(1, this.speed / this.cruise)) * size;
    this.tailFreq += (freq - this.tailFreq) * (1 - Math.exp(-dt * 6));
    const turning = Math.min(1, Math.abs(this.turnRate) * 0.4);
    const amp = this.limp ? 0 : bursting ? 1 : 0.16 + 0.3 * Math.min(1, this.speed / this.cruise) + turning * 0.3;
    this.tailAmp += (amp - this.tailAmp) * (1 - Math.exp(-dt * (bursting ? 8 : 2.2)));
    this.tailPhase = (this.tailPhase + TAU * this.tailFreq * dt) % (TAU * 1000);
    const paddle = cmd.speed <= 0.4 || this.speed < this.cruise * 0.3 ? 3.2 : 1.2;
    if (!this.limp) this.finPhase += TAU * paddle * dt;
  }
}
