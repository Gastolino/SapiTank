/**
 * The fish's trip to the message bottle, to read what its owner put in or to
 * put in what it wrote. It goes when it notices, sooner if curious or bonded,
 * and waits while it sleeps, is afraid, eats or plays a game. It comes in
 * level from the open water off the bottle's mouth, so it arrives from the
 * side, already facing the cork; one that starts over the bottle or beyond it
 * goes round to that water first, and turns through the depth there as it
 * always does. At the mouth it holds still and noses the cork for a few
 * seconds, and partway through the paper goes or comes. Then it backs off a
 * little, finning backwards, still facing it, and goes about its business.
 *
 * Every move is an ordinary MoveCommand: no turning on the spot, no curling.
 */
import { clamp, dist } from '../util/math';
import type { Pt } from '../render/raster';
import type { MoveCommand } from './body';
import type { FishBody } from './body';
import type { BehaviourId, Senses } from './brain';
import { maxHalfWidth } from './fishRender';

/** What the fish knows of the bottle: where its mouth is and what there is to go there for. */
export interface BottleSense {
  /** Just outside the cork, in tank pixels, where the fish puts its snout. */
  x: number;
  y: number;
  /** Which way the mouth points: 1 right, -1 left. */
  dir: 1 | -1;
  /** To read the owner's message, to put in its own, or nothing. */
  task: 'read' | 'write' | null;
  /** Seconds since there has been something to go there for. */
  since: number;
}

/** How long the fish noses the cork before the paper goes or comes, and for how long in all. */
const ACT_AFTER = 1.4;
const NOSE_FOR: [number, number] = [3, 4.5];

/** Two small nudges at the cork, a pause, and again: how far the snout is pressed in, in pixels. */
const nudge = (t: number): number => {
  const v = t % 1.6;
  const u = (v < 0.4 ? v : v - 0.45) / 0.3;
  return u >= 0 && u <= 1 ? 1.2 * Math.sin(Math.PI * u) : 0;
};

export interface VisitStep {
  cmd: MoveCommand;
  lookAt: Pt | null;
  /** The moment the paper goes (read) or comes (write); once a visit. */
  act: 'read' | 'write' | null;
  done: boolean;
}

export class BottleVisit {
  private phase: 'go' | 'in' | 'nose' | 'back' = 'go';
  private task: 'read' | 'write' = 'read';
  private since = 0;
  private noseFor = 3.5;
  private acted = false;

  /** How much the fish wants to go to the bottle now; 0 when there is nothing there, or it is not free to go. */
  score(s: Senses, fear: number, current: BehaviourId): number {
    const b = s.bottle;
    if (!b?.task || s.game || s.pellets.length || fear > 0.2) return 0;
    // Asleep at night, it waits for the morning.
    if (current === 'rest' && s.night > 0.5) return 0;
    const t = s.traits;
    // It goes when it notices: sooner if curious or bonded. What it wrote it takes as soon as it is ready.
    const notice = b.task === 'read' ? clamp(26 - 14 * t.curiosity - 14 * s.bond, 4, 26) : 1;
    if (b.since < notice) return 0;
    const ill = s.health < 0.5 ? s.health * 2 : 1;
    return (0.9 + 0.5 * s.bond + 0.3 * t.curiosity) * (1 - 0.85 * s.night) * ill;
  }

  /** Sets off; returns the time by which the visit must be over, with time for a slow fish to get there. */
  begin(body: FishBody, s: Senses, rnd: (lo: number, hi: number) => number): number {
    const b = s.bottle!;
    this.phase = 'go';
    this.task = b.task ?? 'read';
    this.acted = false;
    this.since = s.time;
    this.noseFor = rnd(NOSE_FOR[0], NOSE_FOR[1]);
    const away = dist(body.x, body.y, b.x, b.y);
    return s.time + Math.min(45, 10 + away / Math.max(2, 0.45 * body.cruise));
  }

  tick(body: FishBody, s: Senses, cruise: number): VisitStep {
    const b = s.bottle;
    const now = s.time;
    const step = (cmd: MoveCommand, lookAt: Pt | null = null, act: VisitStep['act'] = null, done = false): VisitStep => ({ cmd: { ...cmd, depth: 0 }, lookAt, act, done });
    const still: MoveCommand = { tx: body.x, ty: body.y, speed: 0, arrive: 6, urgency: 0, steep: true, wander: 0 };
    // Nothing to go there for any more, unless it is already at the cork.
    if (!b || (!b.task && (this.phase === 'go' || this.phase === 'in'))) return step(still, null, null, true);
    const W = maxHalfWidth(body.length, s.stage);
    const bd = s.bounds;
    const here = (p: Pt, r: number) => dist(body.x, body.y, p.x, p.y) < r;
    // Whether a point lies well behind the snout, more behind it than above or below.
    const behind = (p: Pt) => (body.x - p.x) * body.facing > Math.max(6, 0.15 * body.length) && (body.x - p.x) * body.facing > 0.5 * Math.abs(p.y - body.y);
    const facingIt = body.facing === -b.dir;
    const cork = { x: b.x - b.dir * 3, y: b.y };
    // Its snout just off the cork, as low as the floor lets it come.
    const spot = { x: clamp(b.x + b.dir * (1.5 + 0.12 * W), bd.left, bd.right), y: clamp(b.y, bd.top, bd.bottom) };
    // It comes in from a little way out from the mouth, in the open water, about level with the cork.
    const out = clamp(10 + 0.4 * body.length, 14, 44);
    const lead = { x: clamp(b.x + b.dir * out, bd.left + 2, bd.right - 2), y: clamp(spot.y - 2, bd.top, bd.bottom) };
    // How far along the mouth's way the snout is from the cork: above 0 on the open side.
    const side = (body.x - b.x) * b.dir;
    // How far past the cork, over the bottle, the snout may be and still settle back onto it.
    const past = 6 + 0.6 * W;
    switch (this.phase) {
      case 'go': {
        // On the open side, facing the cork, and low enough to sink to it on a slant as it goes: on in.
        // Otherwise round to the open water off the mouth first, sinking on a slant, as fish do.
        const drop = spot.y - body.y;
        const lined = side > 0 && side < out + 12 + W && facingIt && drop <= side + past && body.z < 0.5;
        if (lined || here(lead, 6 + W)) this.phase = 'in';
        // A spot behind it it turns round for, through the depth, rather than fin backwards all the way.
        return step({ tx: lead.x, ty: lead.y, speed: cruise * 0.9, arrive: 12 + W, urgency: 0.05, steep: false, wander: 0.05, stop: true, near: 4 + 0.5 * W, free: behind(lead) });
      }
      case 'in': {
        // Near the cork and facing it, it stops and lets its snout settle onto it: holding still, its body
        // straightens behind its snout, and a fish a little high or a little past sinks or eases back onto it.
        if (here(spot, 7 + 0.8 * W) && side > -past && facingIt && body.z < 0.3 && !body.flipping) {
          this.phase = 'nose';
          this.since = now;
        }
        // Well over the bottle: it goes round to the open water again.
        if (side < -(10 + 1.2 * W) && !body.flipping) this.phase = 'go';
        // At the mouth but turned away, it turns round once to face the cork, as it does a snail.
        if (here(spot, 6 + W) && !facingIt) return step({ tx: cork.x, ty: spot.y, speed: cruise * 0.4, arrive: 6, urgency: 0.05, steep: true, wander: 0, free: true, near: 2 }, cork);
        return step({ tx: spot.x, ty: spot.y, speed: cruise * 0.6, arrive: 10 + W, urgency: 0.05, steep: false, wander: 0.03, stop: true, near: 2 + 0.3 * W, free: behind(spot) }, cork);
      }
      case 'nose': {
        const t = now - this.since;
        let act: VisitStep['act'] = null;
        if (!this.acted && t >= ACT_AFTER) {
          this.acted = true;
          act = this.task;
        }
        if (t >= this.noseFor) {
          this.phase = 'back';
          this.since = now;
        }
        // Still, facing the cork, its snout pressed to it in little nudges.
        return step({ tx: spot.x - b.dir * nudge(t), ty: spot.y, speed: 0, arrive: 6, urgency: 0, steep: true, wander: 0, hold: true }, cork, act);
      }
      case 'back':
        // It backs off a little, finning backwards, still facing the bottle; then it is free.
        if (now - this.since > 1.2) return step(still, null, null, true);
        return step({ tx: cork.x, ty: spot.y, speed: cruise * 0.25, arrive: 30, urgency: 0, steep: true, wander: 0.03, back: true }, cork);
    }
  }
}
