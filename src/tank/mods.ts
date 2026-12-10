/**
 * The tank's part of the mods (see world/mods.ts): each frame, every wished thing with a mod
 * moves as its motion has it, gives off bubbles, moves the water near it, and runs its rules on
 * what happens: the fish coming near or touching it, the owner tapping it, night falling, day
 * breaking, food falling. What its rules do lasts a few seconds; a rule rests a moment before it
 * fires again, so nothing flickers or floods the tank.
 */
import { clamp01, dist } from '../util/math';
import type { Pt } from '../render/raster';
import type { Decor, WorldState } from '../world/types';
import { modCrumb, modOf, modsEnabled } from '../world/mods';
import type { ModSpec, ModThen } from '../world/mods';
import { nightness } from '../world/world';
import type { TankGeom } from './geom';
import { fromXAt, toX, toY } from './geom';
import { openingNeed, rockShape, wishShape } from './shapes';
import type { ModLook, TankScene } from './scene';
import type { Creature } from '../creature/creature';

type Box = { x0: number; y0: number; x1: number; y1: number };

/** Where a decoration stands, in tank pixels. */
export const decorBox = (g: TankGeom, s: Pick<WorldState, 'wishes' | 'fish'>, d: Decor): Box | null => {
  if (d.kind === 'wish') {
    const item = s.wishes.find((w) => w.id === d.wishId);
    if (!item) return null;
    const sh = wishShape(g, d, item, openingNeed(s.fish));
    return { x0: sh.x0, y0: sh.y0, x1: sh.x0 + sh.w * sh.px, y1: sh.y0 + sh.h * sh.px };
  }
  const sh = rockShape(g, d);
  const xs = sh.pts.map((p) => p.x);
  const ys = sh.pts.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
};

const distToBox = (b: Box, x: number, y: number): number => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1));

/** Seconds a rule rests after it fires, on top of what it does. */
const REST = 3;

interface Live {
  /** What its rules are doing, and until when, by the runtime's clock. */
  doing: Map<ModThen, number>;
  near: boolean;
  touch: boolean;
  /** When each rule may fire again. */
  ready: number[];
  bubble: number;
  nextCall: number;
}

export class ModRuntime {
  private time = 0;
  private live = new Map<number, Live>();
  private night: boolean | null = null;
  private pelletCount = 0;
  private boxes = new Map<number, Box>();

  private liveOf(id: number): Live {
    let l = this.live.get(id);
    if (!l) this.live.set(id, (l = { doing: new Map(), near: false, touch: false, ready: [], bubble: 0, nextCall: this.time + 40 + Math.random() * 60 }));
    return l;
  }

  /** Runs every modded thing for a frame. */
  update(dt: number, s: WorldState, g: TankGeom, scene: TankScene, creature: Creature): void {
    if (!modsEnabled()) return;
    this.time += dt;
    const night = nightness(s) > 0.5;
    const nightfall = this.night === false && night;
    const daybreak = this.night === true && !night;
    this.night = night;
    const fed = s.pellets.length > this.pelletCount;
    this.pelletCount = s.pellets.length;
    const body = creature.body;
    const alive = !!s.fish?.alive && !!body;
    this.boxes.clear();
    for (const d of s.decor) {
      const m = modOf(s, d);
      if (!m) continue;
      const box = decorBox(g, s, d);
      if (!box) continue;
      this.boxes.set(d.id, box);
      const l = this.liveOf(d.id);
      for (const [k, until] of l.doing) if (until <= this.time) l.doing.delete(k);
      const cx = (box.x0 + box.x1) / 2;
      const cy = (box.y0 + box.y1) / 2;
      const reach = Math.max(box.x1 - box.x0, box.y1 - box.y0) * 0.6 + 10;
      // The fish is near only in the same layer, or close to it.
      const sameLayer = alive && Math.abs(Math.min(1, body!.z) - (d.z > 0.5 ? 1 : 0)) < 0.6;
      const gap = alive ? distToBox(box, body!.x, body!.y) : Infinity;
      const near = sameLayer && gap < reach;
      const touch = sameLayer && gap < 3;
      const events = new Set<string>();
      if (near && !l.near) events.add('near');
      if (touch && !l.touch) events.add('touch');
      if (nightfall) events.add('night');
      if (daybreak) events.add('day');
      if (fed) events.add('feeding');
      l.near = near;
      l.touch = touch;
      (m.rules ?? []).forEach((r, i) => {
        if (events.has(r.when) && this.time >= (l.ready[i] ?? 0)) this.fire(d, m, r.then, r.seconds, i, s, g, scene, creature, box);
      });
      // Bubbles: steadily as its mod says, and in a burst while a rule has it bubble.
      const rate = (m.bubbles ?? 0) * 3 + (l.doing.has('bubbles') ? 8 : 0);
      if (rate > 0) {
        l.bubble += rate * dt;
        while (l.bubble >= 1) {
          l.bubble -= 1;
          scene.emitBubble(cx + (Math.random() - 0.5) * (box.x1 - box.x0) * 0.4, box.y0 - 1, d.z > 0.5 ? 0.85 : 0.15);
        }
      }
      // Its current, and a thing that keeps the fish off pushing it gently away.
      const flow = this.flowAt(m, cx, cy, reach);
      if (flow && alive && sameLayer) {
        const v = flow(body!.x, body!.y);
        if (v) creature.carry(v.x * dt, v.y * dt);
      }
      if (flow) {
        // Food near it drifts with the water, but never through the surface or the gravel.
        for (const p of s.pellets) {
          if (p.settledAt !== null) continue;
          const px = toX(g, p.fx);
          const py = toY(g, p.fy);
          const v = flow(px, py);
          if (!v) continue;
          p.fx = clamp01(fromXAt(g, px + v.x * dt, 0));
          p.fy = clamp01(p.fy + (v.y * dt) / Math.max(1, g.gravelY - g.surfaceY));
        }
      }
      // A thing that draws the fish calls it over now and then.
      if ((m.appeal ?? 0) > 0 && alive && this.time >= l.nextCall) {
        l.nextCall = this.time + (90 - 60 * (m.appeal ?? 0)) * (0.7 + Math.random() * 0.6);
        if (!near) creature.onThing('call', { x: cx, y: box.y0 - 4 }, d.z, s, g, scene);
      }
    }
  }

  /**
   * The water's push near a thing, in pixels a second at a point, or null where it moves none:
   * its current, and, for a thing that keeps the fish off, a gentle push away from it.
   */
  private flowAt(m: ModSpec, cx: number, cy: number, reach: number): ((x: number, y: number) => Pt | null) | null {
    const c = m.current;
    const repel = (m.appeal ?? 0) < 0 ? -(m.appeal ?? 0) : 0;
    if (!c && !repel) return null;
    const span = reach * 1.6;
    return (x, y) => {
      const d = dist(x, y, cx, cy);
      if (d > span) return null;
      const fall = 1 - d / span;
      const ux = d > 0.5 ? (x - cx) / d : 0;
      const uy = d > 0.5 ? (y - cy) / d : -1;
      let vx = 0;
      let vy = 0;
      if (c) {
        const k = 12 * c.strength * fall;
        if (c.dir === 'up') vy -= k;
        else if (c.dir === 'down') vy += k;
        else if (c.dir === 'left') vx -= k;
        else if (c.dir === 'right') vx += k;
        else if (c.dir === 'away') {
          vx += ux * k;
          vy += uy * k;
        } else {
          vx -= ux * k;
          vy -= uy * k;
        }
      }
      if (repel) {
        vx += ux * 8 * repel * fall;
        vy += uy * 8 * repel * fall;
      }
      return vx || vy ? { x: vx, y: vy } : null;
    };
  }

  private fire(d: Decor, m: ModSpec, then: ModThen, seconds: number, i: number, s: WorldState, g: TankGeom, scene: TankScene, creature: Creature, box: Box): void {
    const l = this.liveOf(d.id);
    l.ready[i] = this.time + seconds + REST;
    l.doing.set(then, this.time + seconds);
    const cx = (box.x0 + box.x1) / 2;
    if (then === 'feed') {
      const fy = clamp01((box.y0 - g.surfaceY) / Math.max(1, g.gravelY - g.surfaceY));
      modCrumb(s, fromXAt(g, cx, d.z > 0.5 ? 1 : 0), fy);
    } else if (then === 'call') creature.onThing('call', { x: cx, y: box.y0 - 4 }, d.z, s, g, scene);
    else if (then === 'scare') creature.onThing('scare', { x: cx, y: (box.y0 + box.y1) / 2 }, d.z, s, g, scene);
    void m;
  }

  /**
   * The owner tapped the tank: a modded thing tapped runs its tap rules. Whether one was there to
   * take the tap, so the tap does nothing else.
   */
  tap(x: number, y: number, s: WorldState, g: TankGeom, scene: TankScene, creature: Creature): boolean {
    if (!modsEnabled()) return false;
    let took = false;
    for (const d of s.decor) {
      const m = modOf(s, d);
      const box = this.boxes.get(d.id);
      if (!m || !box || !m.rules?.some((r) => r.when === 'tap')) continue;
      if (x < box.x0 - 2 || x > box.x1 + 2 || y < box.y0 - 2 || y > box.y1 + 2) continue;
      const l = this.liveOf(d.id);
      m.rules.forEach((r, i) => {
        if (r.when === 'tap' && this.time >= (l.ready[i] ?? 0)) this.fire(d, m, r.then, r.seconds, i, s, g, scene, creature, box);
      });
      took = true;
    }
    return took;
  }

  /** How a modded thing looks this frame: its own motion and what its rules have it do. */
  look(s: Pick<WorldState, 'wishes'>, d: Decor): ModLook | null {
    if (!modsEnabled()) return null;
    const m = modOf(s, d);
    const box = this.boxes.get(d.id);
    if (!m || !box) return null;
    const l = this.liveOf(d.id);
    const t = this.time;
    let lift = 0;
    let turn = 0;
    let scale = 1;
    const sp = 0.3 + 1.7 * (m.motion?.speed ?? 0.5);
    if (m.motion?.kind === 'bob') lift += 1.5 + 1.5 * Math.sin(t * sp * 2);
    if (m.motion?.kind === 'sway') turn += 0.14 * Math.sin(t * sp * 1.6);
    if (m.motion?.kind === 'spin') turn += t * sp;
    if (m.motion?.kind === 'pulse') scale *= 1 + 0.06 * Math.sin(t * sp * 3);
    if (l.doing.has('spin')) turn += (t * 6) % (Math.PI * 2);
    if (l.doing.has('jump')) lift += Math.abs(Math.sin(t * 9)) * 6;
    // Turns and sizes in small steps, so a thing in motion is drawn from a few kept turnings.
    turn = Math.round(turn / (Math.PI / 24)) * (Math.PI / 24);
    scale = Math.round(scale * 50) / 50;
    const glow = clamp01(Math.max(m.glow ?? 0, l.doing.has('glow') ? 0.9 : 0) * (this.night ? 1 : 0.7));
    const flash = l.doing.has('flash') && Math.floor(t * 5) % 2 === 0;
    if (!lift && !turn && scale === 1 && !glow && !flash) return null;
    return { lift, turn, scale, glow, flash, box };
  }
}
