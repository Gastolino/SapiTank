/**
 * The fish's view model: how the drawing shows the body's turn through the depth
 * and its swimming toward or away from the viewer. The body swims in the plane of
 * the glass with a depth z; this turns the two into one yaw about the body's own
 * up axis, quantised to the stepped views, and lays the joints as they are drawn.
 *
 * Nothing here moves the fish. The model reads the body and chooses a drawing;
 * its one word back to the body is the scale it is drawn at, which the body uses
 * to mirror a turn about the point where its pivot is drawn.
 */
import { angleDiff, clamp, clamp01 } from '../util/math';
import type { Pt } from '../render/raster';
import { BACK_SCALE, scaleAt } from '../tank/geom';
import { VIEW, directional } from './viewParams';
import type { ViewParams } from './viewParams';

/**
 * The approach angle, in radians, from the body's planar speed against its depth speed turned
 * into a distance: positive when the fish comes toward the viewer (z falling), negative going
 * away. Both speeds still, it is 0, side-on.
 */
export const approachAngle = (vz: number, speed: number, spanPx: number, gain: number): number => Math.atan2(-vz * spanPx * gain, Math.max(0, speed));

/** The stepped view nearest a squash. */
export const nearestView = (squash: number, views: readonly number[]): number =>
  views.reduce((best, v) => (Math.abs(v - squash) < Math.abs(best - squash) ? v : best), views[0]);

/**
 * The tilt of an end-on drawing for a heading: the angle the body's up axis is turned from the
 * screen's, so a fish coming at you nose-up shows its face tilted. The same for either facing.
 */
export const headingTilt = (heading: number): number => {
  const f = Math.cos(heading) >= 0 ? 1 : -1;
  return Math.atan2(f * Math.sin(heading), f * Math.cos(heading));
};

/**
 * Lays the joints as they are drawn: foreshortened along the body's own heading about the
 * pivot by `squash` (the component across the heading is kept, so a bent body keeps its bend),
 * then shrunk toward the head by `scale` for depth. The pivot itself stays where it is drawn,
 * whatever the squash, which is what lets the body mirror a turn about that point.
 */
export const projectJoints = (joints: readonly Pt[], pivot: Pt, head: Pt, heading: number, squash: number, scale: number, scales?: readonly number[], anchor: Pt = pivot): Pt[] => {
  const ux = Math.cos(heading);
  const uy = Math.sin(heading);
  return joints.map((p, i) => {
    // Measured from the anchor, the point held still: the turn's pivot in a turn, which the body
    // mirrors about, and the head in a crossing, which arrives at the new layer first and stays
    // where it is while the body lays itself out behind it.
    const along = (p.x - anchor.x) * ux + (p.y - anchor.y) * uy;
    const k = along * (squash - 1);
    // Foreshortened along the heading, then, where there is perspective, drawn out from the anchor
    // by the joint's own size, so the nearer end of the body stands larger and the farther smaller.
    const g = scales?.[i] ?? 1;
    const xs = anchor.x + (p.x + k * ux - anchor.x) * g;
    const ys = anchor.y + (p.y + k * uy - anchor.y) * g;
    return { x: head.x + (xs - head.x) * scale, y: head.y + (ys - head.y) * scale };
  });
};

/**
 * How large each joint is drawn under perspective, 1 at the pivot: a body yawed toward the viewer
 * (positive yaw) brings its head nearer and its tail farther, by its distance along the heading
 * from the pivot times the sine of the yaw, and a thing nearer the viewer by d of the viewer's
 * distance D is drawn 1 / (1 - d / D) as large. D is `dist` body lengths; 0 gives no perspective.
 * Held to 0.55 to 1.6, so a long fish at full yaw stays whole.
 */
export const perspectiveScales = (joints: readonly Pt[], pivot: Pt, heading: number, yaw: number, length: number, dist: number): number[] | undefined => {
  if (!(dist > 0) || Math.abs(yaw) < 1e-3 || !(length > 0)) return undefined;
  const ux = Math.cos(heading);
  const uy = Math.sin(heading);
  const D = dist * length;
  const s = Math.sin(yaw);
  return joints.map((p) => {
    const along = (p.x - pivot.x) * ux + (p.y - pivot.y) * uy;
    const nearer = along * s;
    return Math.min(1.6, Math.max(0.55, 1 / (1 - nearer / D)));
  });
};

/**
 * Composes the yaw the fish is drawn at, radians, positive toward the viewer: in a turn through
 * the depth ('flip'), the turn's own step, which the body mirrors at the last of, deepened by an
 * approach the same way and not held back by one against it; while the brain holds a view
 * ('held'), that view, the way `sign` says; swimming freely, the larger of the approach and the
 * body's own view, the way the approach points (or the way it last pointed, when there is none).
 */
export const composeYaw = (mode: 'flip' | 'held' | 'free', turnYaw: number, sign: 1 | -1, approach: number): number => {
  if (mode === 'flip') {
    const extra = Math.sign(approach) === sign ? Math.abs(approach) : 0;
    return sign * Math.min(Math.PI / 2, turnYaw + extra);
  }
  if (mode === 'held') return sign * turnYaw;
  return sign * Math.max(Math.abs(approach), turnYaw);
};

/**
 * Lays a drawn body again so that nothing of it lies under the floor. The snout may lie on the
 * gravel; behind it the limit climbs a segment's length a joint, as fast as a chain can climb,
 * to the body's half width and the fins below it. A head under the gravel carries the whole body
 * up by the difference. Then, from the head back, a joint that would lie under its limit turns
 * the rest of the body up about the joint before it, by the least that lifts it and at most
 * DRAW_BEND a joint, so the bend is spread along the body as a fish bends its spine rather than
 * creased at one joint; whatever is still under after that is lifted whole. This touches only what
 * is drawn, after the projection and in screen space: the body the brain steers, and every measure
 * of its swimming, are left as they were.
 */
const DRAW_BEND = 0.3;
/**
 * The most the whole body may be turned up above the floor, in radians: past this a fish would
 * be standing on its head, so whatever is still under the floor is lifted whole instead of bent.
 */
const MAX_PITCH = 0.7;
export const restAboveFloor = (j: Pt[], segLen: number, floor: number, half: number): void => {
  if (!Number.isFinite(floor) || j.length < 2) return;
  const limitAt = (i: number) => floor - 1 - Math.min(half + 1, i * segLen);
  const over = j[0].y - limitAt(0);
  if (over > 0) for (const p of j) p.y -= over;
  // The body may be turned up only until it would lie MAX_PITCH from level, counted from the pitch
  // it already has, so a level fish bends at most 40 degrees and one already nosing down bends less.
  const tail = j[j.length - 1];
  const pitch = Math.abs(Math.atan2(Math.abs(tail.y - j[0].y), Math.abs(tail.x - j[0].x) || 1e-6));
  const maxTurn = Math.max(0.12, MAX_PITCH - pitch);
  let turned = 0;
  for (let i = 1; i < j.length && turned < maxTurn; i++) {
    const limit = limitAt(i);
    if (j[i].y <= limit) continue;
    const prev = j[i - 1];
    const vx = j[i].x - prev.x;
    const vy = j[i].y - prev.y;
    const len = Math.hypot(vx, vy) || segLen;
    // The direction, at this length, that puts the joint on its limit, keeping its side.
    const t = Math.max(-len, Math.min(len, limit - prev.y));
    const wx = Math.sign(vx || 1) * Math.sqrt(Math.max(0, len * len - t * t));
    let phi = Math.atan2(t, wx) - Math.atan2(vy, vx);
    phi = ((phi + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    phi = Math.max(-DRAW_BEND, Math.min(DRAW_BEND, phi));
    // Every such turn raises the body; together they stop at the cap, and the rest is lifted below.
    if (turned + Math.abs(phi) > maxTurn) phi = Math.sign(phi) * Math.max(0, maxTurn - turned);
    turned += Math.abs(phi);
    const c = Math.cos(phi);
    const sn = Math.sin(phi);
    for (let k = i; k < j.length; k++) {
      const dx = j[k].x - prev.x;
      const dy = j[k].y - prev.y;
      j[k].x = prev.x + dx * c - dy * sn;
      j[k].y = prev.y + dx * sn + dy * c;
    }
  }
  let rest = 0;
  for (let i = 0; i < j.length; i++) rest = Math.max(rest, j[i].y - limitAt(i));
  if (rest > 0) for (const p of j) p.y -= rest;
};

/**
 * A grown fish holds its posture: drawn, its spine arcs gently away from the line of its heading
 * and never hangs behind the head, however the path its head took curves. Each segment may lie at
 * most `cap` times its share of the length off the heading; past that, the rest of the body is
 * turned about the joint before it, so the segment lengths and the bends behind it are kept. The
 * head stays where the body put it. As with the floor, this is the drawing only: the body the
 * brain steers, and every measure of its swimming, are left as they were.
 */
export const holdPosture = (j: Pt[], heading: number, cap: number): void => {
  if (j.length < 2 || !(cap < Math.PI)) return;
  const back = heading + Math.PI;
  const n = j.length - 1;
  for (let i = 1; i <= n; i++) {
    const prev = j[i - 1];
    const dir = Math.atan2(j[i].y - prev.y, j[i].x - prev.x);
    const dev = angleDiff(dir, back);
    const allowed = (cap * i) / n;
    if (Math.abs(dev) <= allowed) continue;
    const phi = Math.sign(dev) * allowed - dev;
    const c = Math.cos(phi);
    const sn = Math.sin(phi);
    for (let k = i; k <= n; k++) {
      const dx = j[k].x - prev.x;
      const dy = j[k].y - prev.y;
      j[k].x = prev.x + dx * c - dy * sn;
      j[k].y = prev.y + dx * sn + dy * c;
    }
  }
};

/**
 * How far off its heading a fish of this length may be drawn at the tail, in radians: a small fish
 * is drawn as its body lies, and from the adult length (45) the posture is held, the cap coming in
 * over the last ten pixels of growth before it so nothing snaps on the day it comes of age.
 */
export const POSTURE_CAP = 0.45;
export const postureCap = (length: number): number => {
  const k = clamp01((length - 35) / 10);
  return k <= 0 ? Math.PI : Math.PI + (POSTURE_CAP - Math.PI) * k;
};

export interface ViewInputs {
  dt: number;
  /** The body's planar speed, in pixels a second. */
  speed: number;
  /** The body's depth speed, in z a second, positive going deeper. */
  vz: number;
  /** The body's depth, 0 the front layer to 1 the back; deeper is inside a hole. */
  z: number;
  /** The tank's depth from front to back in front-layer pixels, so z becomes a distance. */
  spanPx: number;
  /** The body's turn through the depth: whether one is on, which end it shows, and its stepped view. */
  flipping: boolean;
  flipAway: boolean;
  face: number;
  /** The brain holds a view, as at a hole: the approach is not read, and `heldAway` says which end shows. */
  held: boolean;
  heldAway: boolean;
}

export type Eyes = 'side' | 'front' | 'none';

export class FishViewModel {
  /** The approach angle, radians, smoothed; positive toward the viewer. */
  approach = 0;
  /** The yaw drawn, radians, signed the same way, after the turn and the approach are composed. */
  yaw = 0;
  /** How side-on the fish is drawn, 1 side-on down to end-on. */
  squash = 1;
  eyes: Eyes = 'side';
  /** Whether the last crossing was toward the viewer, which picks the parameter set in force. */
  toward = false;
  /** Whether the approach, not a turn or a held view, leads the view now, so the drawing is anchored at the head. */
  approachLed = false;
  /** Whether the brain holds the view, as at a hole or facing the owner. */
  held = false;
  /** The perspective in force, body lengths, for the drawing. */
  perspective = VIEW.perspective;
  /** The share of the view's foreshortening the drawn body takes, for the drawing. */
  foreshorten = VIEW.foreshorten;
  /** Whether the fish shows its tail end rather than its face. */
  away = false;
  /** The scale the fish is drawn at for its depth, 1 at the front down to BACK_SCALE. */
  scale = 1;
  /** The stepped size level, when sizes step. */
  level = 0;
  private vzS = 0;
  private vS = 0;
  private lastSign: 1 | -1 = 1;
  private holdLeft = 0;
  private time = 0;
  /** The depth over the last sizeLag seconds, so the size follows the tilt rather than leading it. */
  private trail: { t: number; z: number }[] = [];

  /** How far toward the back the drawn size says the fish is, 0 at the front to 1 at the back. */
  get depthK(): number {
    return clamp01((1 - this.scale) / (1 - BACK_SCALE));
  }

  /** Starts over at a depth, drawn side-on at that depth's size. */
  reset(z: number, P: ViewParams = VIEW): void {
    this.approach = 0;
    this.yaw = 0;
    this.squash = 1;
    this.eyes = 'side';
    this.away = false;
    this.vzS = 0;
    this.vS = 0;
    this.lastSign = 1;
    this.holdLeft = 0;
    this.time = 0;
    this.trail = [{ t: 0, z: Math.min(1, z) }];
    this.level = 0;
    for (let i = 0; i < P.sizeUp.length; i++) if (Math.min(1, z) > P.sizeUp[i]) this.level = i + 1;
    this.scale = P.sizeMode === 'steps' ? P.sizeSteps[this.level] : scaleAt(Math.min(1, z));
  }

  update(i: ViewInputs, base: ViewParams = VIEW): void {
    const dt = Math.max(0, i.dt);
    this.time += dt;
    // Which way the fish is crossing decides which set of parameters is in force: the front's own
    // coming toward the viewer, the base set going back; a fish not crossing keeps the last.
    if (i.vz < -1e-4) this.toward = true;
    else if (i.vz > 1e-4) this.toward = false;
    const d = directional(base, this.toward);
    const P: ViewParams = { ...base, approachGain: d.approachGain, approachSmooth: d.approachSmooth, approachHold: d.approachHold, stepped: d.stepped, sizeMode: d.sizeMode, sizeLag: d.sizeLag, sizeRate: d.sizeRate, perspective: d.perspective, foreshorten: d.foreshorten };
    this.perspective = P.perspective;
    this.foreshorten = P.foreshorten;
    // The speeds the approach reads are smoothed, so a frame's hitch does not twitch the fish.
    const k = P.approachSmooth > 0 ? 1 - Math.exp(-dt / P.approachSmooth) : 1;
    this.vzS += (i.vz - this.vzS) * k;
    this.vS += (i.speed - this.vS) * k;
    this.approach = approachAngle(this.vzS, this.vS, i.spanPx, P.approachGain);
    this.updateYaw(i, P);
    this.updateSize(i, P);
  }

  private updateYaw(i: ViewInputs, P: ViewParams): void {
    const turnYaw = Math.acos(clamp(i.face, 0, 1));
    const mode = i.flipping ? 'flip' : i.held ? 'held' : 'free';
    this.held = i.held;
    const sign: 1 | -1 = mode === 'flip' ? (i.flipAway ? -1 : 1) : mode === 'held' ? (i.heldAway ? -1 : 1) : this.approach !== 0 ? (this.approach > 0 ? 1 : -1) : this.lastSign;
    this.lastSign = sign;
    const hold = mode === 'free';
    const yaw = composeYaw(mode, turnYaw, sign, this.approach);
    this.yaw = yaw;
    // The approach leads the view while the fish is not turning or holding a view: the drawing is then anchored at the head.
    this.approachLed = mode === 'free' && Math.abs(this.approach) >= turnYaw && this.approach !== 0;
    const raw = Math.max(0.05, Math.cos(Math.abs(yaw)));
    const want = P.stepped ? nearestView(raw, P.views) : raw;
    this.holdLeft -= i.dt;
    if (want !== this.squash) {
      // A quantised approach view holds a moment before it changes, so the fish does not flicker between steps.
      if (!hold || !P.stepped || this.holdLeft <= 0) {
        this.squash = want;
        this.holdLeft = P.approachHold;
      }
    }
    this.away = yaw < 0;
    this.eyes = this.squash <= P.endOn ? (this.away ? 'none' : 'front') : 'side';
  }

  private updateSize(i: ViewInputs, P: ViewParams): void {
    const z = Math.min(1, i.z);
    this.trail.push({ t: this.time, z });
    // The depth as it was sizeLag ago: the tilt shows first, then the fish grows or shrinks.
    const at = this.time - P.sizeLag;
    let zLag = this.trail[0].z;
    let drop = 0;
    for (let n = 0; n < this.trail.length; n++) {
      if (this.trail[n].t > at) break;
      zLag = this.trail[n].z;
      drop = n;
    }
    if (drop > 0) this.trail.splice(0, drop);
    if (this.trail.length > 600) this.trail.splice(0, this.trail.length - 600);
    // The size holds through a turn, so the fish does not change size while it turns.
    if (i.flipping) return;
    if (P.sizeMode === 'steps') {
      // Steps with a margin, so the size does not flicker about a threshold. With no lag these are the
      // steps the swimming was measured with, frame for frame: the body mirrors a turn about the point
      // where its pivot is drawn at this scale, so a different scale here would move the body.
      if (this.level < P.sizeUp.length && zLag > P.sizeUp[this.level]) this.level += 1;
      else if (this.level > 0 && zLag < P.sizeDown[this.level - 1]) this.level -= 1;
      this.scale = P.sizeSteps[Math.min(this.level, P.sizeSteps.length - 1)];
      return;
    }
    // Eased, the size also holds while the brain holds a view (facing you, at a hole), so the fish
    // does not creep in size while it holds still to show you something.
    if (i.held) return;
    const target = scaleAt(zLag);
    this.scale += (target - this.scale) * (i.dt > 0 ? 1 - Math.exp(-i.dt * P.sizeRate) : 1);
    // Close enough is there: the ease settles exactly, rather than creep by a hair for ever.
    if (Math.abs(target - this.scale) < 0.001) this.scale = target;
    this.level = this.depthK < 0.25 ? 0 : this.depthK < 0.75 ? 1 : 2;
  }
}
