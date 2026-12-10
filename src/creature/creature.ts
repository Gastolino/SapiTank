/**
 * Connects the fish in the world simulation to its body and brain on screen.
 * The world owns the numbers (hunger, health, growth); the creature turns
 * them into movement and reports back what the body did (ate, surfaced).
 */
import { clamp01 } from '../util/math';
import { CLEAR, INK, Raster } from '../render/raster';
import type { Pt } from '../render/raster';
import { CORPSE_MINUTES } from '../world/constants';
import type { Stage } from '../world/constants';
import { hungerOf, lengthFor } from '../world/biology';
import type { WorldState } from '../world/types';
import {
  conditionOf,
  dropSpeck,
  eatPellet,
  effectiveStress,
  hourOfDay,
  nightness,
  leapReady,
  nudgeSnail,
  recordBurst,
  recordLeap,
  recordRide,
  reportFishPosition,
  retracted,
  wantsFood,
  wishesOpen,
} from '../world/world';
import { BACK_SCALE, floorAt, fromXAt, leftAt, rightAt, scaleAt, surfaceAt, toX, toXAt } from '../tank/geom';
import type { TankGeom } from '../tank/geom';
import { BACK_HAZE, moundShape, pelletY, snailPlace } from '../tank/scene';
import { companionAt } from '../tank/companions';
import { companionsMeet, liveDodge } from '../world/companions';
import type { TankScene } from '../tank/scene';
import { inHole, openingNeed, rockShape, wishShape } from '../tank/shapes';
import { frontStands, sliceInk } from '../tank/coral';
import type { Hole } from '../tank/shapes';
import type { GameTarget, SnoutView, ToyTask } from '../games/types';
import { FishBody, MID_PIVOT } from './body';
import { Brain } from './brain';
import type { BrainOutputs, PointerView, Poi, Senses } from './brain';
import { drawFish, maxHalfWidth } from './fishRender';
import type { FishView } from './fishRender';
import { Telemetry } from './telemetry';
import { genomeOf } from '../world/genome';
import { effectiveAbilities } from '../world/abilities';
import { bottleOf, outboxReady } from '../world/bottle';
import { bottleBox, bottleShape } from '../tank/bottle';
import type { BottleSense } from './bottleVisit';

/** How strongly the fish expects food now, from the times it was fed before. */
export const anticipationOf = (s: WorldState): number => {
  const hist = s.ledger.feedHours;
  const max = Math.max(...hist);
  if (max < 1) return 0;
  const hour = hourOfDay(s);
  let a = 0;
  for (let b = 0; b < 24; b++) {
    const until = (((b + 0.5 - hour) % 24) + 24) % 24;
    if (until <= 1.25) a = Math.max(a, (hist[b] / max) * (1 - until / 2.5));
  }
  return clamp01(a);
};

/** How fast the stream of bubbles from the air stone lifts a small fish, in pixels a second; a big fish feels it less. */
export const STREAM_LIFT = 14;

/**
 * The upward pull of the bubble stream on a fish whose snout is in it, in the front layer: a
 * gentle current, strongest in the middle of the column, fading toward its edges, at the stone
 * and toward the back, and felt less by a long fish than by a small one.
 */
export const streamLift = (g: TankGeom, scene: TankScene, body: FishBody, stage: Stage): number => {
  const ax = toX(g, scene.aeratorFx);
  const W = maxHalfWidth(body.length, stage);
  const half = 3 + 0.4 * W;
  const across = Math.abs(body.x - ax);
  if (across >= half || body.z >= 0.4 || body.y <= g.surfaceY + 1 || body.y >= g.gravelY - 3) return 0;
  const middle = 1 - (across / half) * 0.6;
  const rising = clamp01((g.gravelY - 3 - body.y) / 6);
  return STREAM_LIFT * middle * rising * clamp01(1 - body.z / 0.4) * Math.min(1, Math.max(0.25, 16 / body.length));
};

/**
 * Lays a drawn body again so that nothing of it lies under the floor. The snout may lie on the
 * gravel; behind it the limit climbs a segment's length a joint, as fast as a chain can climb,
 * to the body's half width and the fins below it. A head under the gravel carries the whole body
 * up by the difference. Then, from the head back, a joint that would lie under its limit turns
 * the rest of the body up about the joint before it, by the least that lifts it and at most
 * DRAW_BEND a joint, so the bend is spread along the body as a fish bends its spine rather than
 * creased at one joint; whatever is still under after that is lifted whole. This touches only what
 * is drawn: the body the brain steers, and every measure of its swimming, are left as they were.
 */
const DRAW_BEND = 0.3;
export const restAboveFloor = (j: Pt[], segLen: number, floor: number, half: number): void => {
  if (!Number.isFinite(floor) || j.length < 2) return;
  const limitAt = (i: number) => floor - 1 - Math.min(half + 1, i * segLen);
  const over = j[0].y - limitAt(0);
  if (over > 0) for (const p of j) p.y -= over;
  for (let i = 1; i < j.length; i++) {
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

export class Creature {
  body: FishBody | null = null;
  brain = new Brain();
  /** What the fish has done since it hatched or since the page opened. */
  telemetry = new Telemetry();
  /** Whether the owner can be asked for things in this view; where they cannot, the fish does not ask. */
  askable = true;
  /** Where the "?" button sits across the tank, in tank pixels, so the fish asks beside it; null when unknown. */
  askX: number | null = null;
  /** Whether the fish may go to read the owner's message now: its mind is free to answer it. */
  bottleOpen = true;
  /** What there was to go to the bottle for, and since when, so the fish notices it after a while. */
  private bottleSeen: { task: BottleSense['task']; at: number } = { task: null, at: 0 };
  private identity = '';
  /** The fish's stage as last synced, for the size of its snout. */
  private stage: Stage = 'fry';
  private reportTimer = 0;
  /** Pellets this full fish has already turned away from. */
  private refused = new Set<number>();
  time = 0;
  /** The fish is drawn here first, then shaded for its depth and cut to a hole it is inside. */
  private scratch = new Raster(1, 1);
  /** The fish drawn again for the part of it above the water, in a leap. */
  private airScratch = new Raster(1, 1);
  /** The points of interest the fish last sensed, with the holes it can enter. */
  private lastPois: Poi[] = [];
  /** When the eyes of a fish hidden in a hole next glint, and until when. */
  private glintAt = 0;
  private glintUntil = 0;

  /** The fish's depth: 0 the front layer, 1 the back layer, above 1 inside a hole. */
  get depth(): number {
    return this.body?.z ?? 0;
  }

  /** Keeps the body in step with the world: creates it on hatching, removes it when the fish is gone. */
  sync(s: WorldState, g: TankGeom, scene: TankScene): void {
    const fish = s.fish;
    if (!fish) {
      this.body = null;
      this.identity = '';
      return;
    }
    const id = `${fish.bornAt}:${fish.genes.seed}`;
    if (id !== this.identity) {
      this.identity = id;
      this.brain = new Brain();
      this.telemetry.reset(this.time);
      const hatching = s.simTime - fish.bornAt < 60_000;
      const length = lengthFor(fish.growth);
      const half = maxHalfWidth(length, fish.stage);
      // A newly hatched fish starts where the egg lay, in the front layer, just above the gravel; a fish
      // the owner comes back to is found swimming in the upper two thirds of the water, well clear of it.
      const x = hatching ? toX(g, fish.lastFx) : toX(g, 0.25 + Math.random() * 0.5);
      const water = g.gravelY - g.surfaceY;
      const y = hatching ? g.gravelY - 3 - half : g.surfaceY + water * (0.15 + Math.random() * 0.45);
      // Level, facing the nearer glass, so the body is laid out along the water towards the middle of the
      // tank, never down into the gravel and never out through the glass.
      const heading = x < (g.left + g.right) / 2 ? Math.PI : 0;
      this.body = new FishBody(x, y, length, heading, fish.genes.seed % 1000);
      this.turnsAtSnout = false;
      if (hatching) scene.hatchAt(x, g.gravelY - 4);
      else if (nightness(s) > 0.5 || effectiveStress(fish) > 0.5) {
        // At night, or on edge, the owner may come back to find the fish in its hole.
        const sn = this.senses(s, g, scene, null, null);
        // At night it is asleep in its home; on edge by day it is often hiding in it.
        const night = nightness(s) > 0.5;
        const home = this.brain.home(sn);
        const den = home?.fits ? home : null;
        if (den?.hole && (night || Math.random() < 0.7)) {
          this.body = new FishBody(den.hole.x, den.hole.y, lengthFor(fish.growth), Math.random() < 0.5 ? 0 : Math.PI, fish.genes.seed % 1000);
          this.body.settleInHole();
          this.turnsAtSnout = true;
          this.brain.startInDen(den, sn);
        }
      }
      this.depthLook = 0;
      this.chooseLook(this.body);
    }
    this.body!.setLength(lengthFor(fish.growth));
    this.stage = fish.stage;
  }

  /**
   * The tank's geometry has changed (the page laid itself out after the first
   * frames, a phone turned, a window resized): the fish keeps its place in the
   * water as a share of it, so it is not left under the gravel or in the air.
   */
  refit(from: TankGeom, to: TankGeom): void {
    const body = this.body;
    if (!body || from.w <= 1 || from === to) return;
    const fw = from.right - from.left || 1;
    const fh = from.gravelY - from.surfaceY || 1;
    const mx = (x: number) => to.left + ((x - from.left) / fw) * (to.right - to.left);
    const my = (y: number) => to.surfaceY + ((y - from.surfaceY) / fh) * (to.gravelY - to.surfaceY);
    const dx = mx(body.x) - body.x;
    const dy = my(body.y) - body.y;
    body.x += dx;
    body.y += dy;
    // The joints move as one, so the body keeps its shape and its heading.
    for (const j of body.joints) {
      j.x += dx;
      j.y += dy;
    }
  }

  /** Carries the whole fish by (dx, dy) tank pixels, keeping its shape, as a current a wished thing makes does. */
  carry(dx: number, dy: number): void {
    const body = this.body;
    if (!body || body.airborne) return;
    body.x += dx;
    body.y += dy;
    for (const j of body.joints) {
      j.x += dx;
      j.y += dy;
    }
  }

  /** A wished thing calls the fish over to it, or frightens it off, by its own rules. */
  onThing(kind: 'call' | 'scare', p: Pt, z: number, s: WorldState, g: TankGeom, scene: TankScene): void {
    if (this.body && s.fish?.alive) this.brain.onThing(kind, p, z, this.body, this.senses(s, g, scene, null, null));
  }

  /** The owner has just offered the fish something. */
  onAsked(s: WorldState): void {
    if (this.body) this.brain.onAsked(nightness(s));
  }

  update(
    dt: number,
    s: WorldState,
    g: TankGeom,
    scene: TankScene,
    pointer: PointerView | null,
    game: GameTarget[] | null,
    speed = 1,
    toy: ToyTask | null = null,
  ): BrainOutputs {
    this.time += dt;
    const out: BrainOutputs = { eat: [], pops: [], ripples: [], bursts: [], nudges: [], rides: 0, drops: [], leaps: 0 };
    const fish = s.fish;
    const body = this.body;
    if (!fish || !body) return out;
    const senses = this.senses(s, g, scene, pointer, game, toy);
    if (!fish.alive) this.brain.die(body, senses);
    body.buoyancy = fish.illness.swimBladder * 3;
    body.headDown = fish.illness.swimBladder * 0.8;
    body.stream = fish.alive ? streamLift(g, scene, body, fish.stage) : 0;
    const cmd = this.brain.think(dt, body, senses, out);
    this.chooseLook(body);
    // A fish found under the floor or beyond the glass by half its length or more (left there by a
    // change the walls made without it) is carried back whole; a leap above the surface, a nose in
    // the gravel and the soft walls at the edge are left to the body.
    if (body.z <= 1) {
      const b = senses.bounds;
      const far = body.length * 0.5;
      const dx = body.x < b.left - far ? b.left - body.x : body.x > b.right + far ? b.right - body.x : 0;
      const dy = body.y > b.bottom + far ? b.bottom - body.y : 0;
      if (dx || dy) {
        body.x += dx;
        body.y += dy;
        for (const j of body.joints) {
          j.x += dx;
          j.y += dy;
        }
      }
    }
    body.update(dt, cmd, senses.bounds, this.time);
    // Companions and live food mind the fish's snout: they dart off, stand their ground, or jerk away.
    if (fish.alive && body.z <= 1 && ((s.companions?.length ?? 0) > 0 || s.pellets.some((p) => p.live))) {
      const k = clamp01(body.z);
      const top = surfaceAt(g, k) + 3;
      const fy = clamp01((body.y - top) / Math.max(1, floorAt(g, k) - 1 - top));
      companionsMeet(s, fromXAt(g, body.x, k), fy, body.z);
      liveDodge(s, fromXAt(g, body.x, 0), clamp01((body.y - g.surfaceY - 2) / Math.max(1, g.gravelY - g.surfaceY - 3)));
    }
    // The floor of the layer the body is in now, for the drawing to rest on.
    this.floorNow = floorAt(g, clamp01(body.z));
    if (fish.alive) {
      this.telemetry.pellets(this.time, s.pellets.map((p) => p.id));
      const cause = this.brain.decisions[this.brain.decisions.length - 1]?.trigger ?? 'done';
      this.telemetry.frame(dt, this.time, this.brain.current, body, senses.bounds, senses.night > 0.5, cmd.speed, cause, speed);
    }
    for (const id of out.eat) if (eatPellet(s, id)) this.telemetry.event('ate');
    // The brain only reaches for food while there is room for it, so a refusal is food at the mouth of a full fish.
    if (fish.alive && !senses.canEat && senses.pellets.length) {
      const reach = maxHalfWidth(body.length, fish.stage) + 4;
      for (const p of senses.pellets) {
        if (this.refused.has(p.id) || Math.hypot(p.x - body.x, p.y - body.y) > reach) continue;
        this.refused.add(p.id);
        this.brain.full(this.time);
        this.telemetry.event('refused');
      }
    }
    if (this.refused.size > 40) for (const id of this.refused) if (!s.pellets.some((p) => p.id === id)) this.refused.delete(id);
    for (const x of out.ripples) {
      scene.ripple(x);
      this.telemetry.event('surfaced');
    }
    for (let i = 0; i < out.pops.length; i++) this.telemetry.event('popped');
    for (const id of out.nudges) if (nudgeSnail(s, id)) this.telemetry.event('nudged');
    for (let i = 0; i < out.leaps; i++) {
      recordLeap(s);
      scene.splash(body.x, 0.5);
      this.telemetry.event('leapt');
    }
    // Back through the surface from a leap: a splash where it fell in.
    if (body.splash !== null) {
      scene.splash(body.splash, 1);
      body.splash = null;
    }
    for (const d of out.drops) {
      dropSpeck(s, fromXAt(g, d.x, d.z), d.z);
      this.telemetry.event('built');
    }
    for (let i = 0; i < out.rides; i++) {
      recordRide(s);
      this.telemetry.event('rode');
    }
    for (const strength of out.bursts) {
      recordBurst(s, strength);
      this.telemetry.event('burst');
    }
    this.reportTimer -= dt;
    if (this.reportTimer <= 0) {
      this.reportTimer = 1;
      reportFishPosition(s, fromXAt(g, body.x, clamp01(body.z)));
    }
    return out;
  }

  /** The fish answers a wish with its body. */
  reactToWish(answer: 'yes' | 'no' | 'unclear', s: WorldState, g: TankGeom, scene: TankScene): void {
    if (!this.body || !s.fish?.alive) return;
    this.brain.onWish(answer, this.body, this.senses(s, g, scene, null, null));
  }

  /** The owner tapped the glass; returns how the fish reacted. */
  tap(p: Pt, s: WorldState, g: TankGeom, scene: TankScene, pointer: PointerView | null): 'startled' | 'curious' | 'ignored' | null {
    if (!this.body || !s.fish?.alive) return null;
    const reaction = this.brain.onTap(p, this.body, this.senses(s, g, scene, pointer, null));
    this.telemetry.event(reaction);
    return reaction;
  }

  /**
   * The fish's snout as a toy feels it: where it is, which way and how fast it moves (backwards
   * when finning back), its depth, and how big the fish is. Null without a living body.
   */
  snout(): SnoutView | null {
    const body = this.body;
    if (!body) return null;
    const way = body.backing ? -1 : 1;
    const v = this.airborne ? 0 : body.speed * way;
    return {
      x: body.x,
      y: body.y,
      vx: Math.cos(body.heading) * v,
      vy: Math.sin(body.heading) * v,
      heading: body.heading,
      z: body.z,
      length: body.length,
      half: maxHalfWidth(body.length, this.stage),
    };
  }

  /** Whether the fish is out of the water in a leap. */
  private get airborne(): boolean {
    return !!this.body?.airborne;
  }

  senses(s: WorldState, g: TankGeom, scene: TankScene, pointer: PointerView | null, game: GameTarget[] | null, toy: ToyTask | null = null): Senses {
    const fish = s.fish!;
    const body = this.body!;
    const k = clamp01(body.z);
    const sc = scaleAt(k);
    const W = maxHalfWidth(body.length, fish.stage) * sc;
    const pois: Poi[] = [];
    const depth = g.gravelY - g.surfaceY;
    for (const p of s.plants) {
      const z = p.z > 0.5 ? 1 : 0;
      const h = (p.species === 'carpet' ? 6 : p.growth * (p.species === 'stem' ? 0.72 : 0.5) * depth) * scaleAt(z);
      pois.push({ key: `plant:${p.id}`, x: toXAt(g, p.fx, z), y: floorAt(g, z) - Math.max(4, h * 0.5), kind: 'plant', cover: p.front && p.species !== 'carpet', z });
    }
    // A fish fits a hole when its height with its fins, and its end-on depth, clear the opening.
    const need = openingNeed(fish);
    const fits = (h: Hole) => need.ry <= h.ry && need.rx <= h.rx;
    for (const d of s.decor) {
      const z = d.z > 0.5 ? 1 : 0;
      if (d.kind === 'wish') {
        const item = s.wishes.find((w) => w.id === d.wishId);
        if (!item) continue;
        const shape = wishShape(g, d, item, need);
        pois.push({ key: `thing:${d.id}`, x: shape.x0 + (shape.w * shape.px) / 2, y: shape.y0 + (shape.h * shape.px) / 2, kind: 'thing', cover: false, z });
        if (shape.hole) pois.push({ key: `hole:${d.id}`, x: shape.hole.x, y: shape.hole.y, kind: 'hole', cover: true, z, hole: shape.hole, fits: fits(shape.hole) });
        continue;
      }
      const shape = rockShape(g, d);
      pois.push({ key: `rock:${d.id}`, x: shape.cx, y: shape.base - shape.H * 0.6, kind: 'rock', cover: true, z });
      if (shape.hole) pois.push({ key: `hole:${d.id}`, x: shape.hole.x, y: shape.hole.y, kind: 'hole', cover: true, z, hole: shape.hole, fits: fits(shape.hole) });
    }
    // Companions are watched and nudged as snails are; one darting off is not there to watch.
    for (const c of s.companions ?? []) {
      if (c.kind === 'strider') continue;
      const at = companionAt(g, s, c);
      pois.push({ key: `snail:${c.id}`, x: at.x, y: at.y, kind: 'snail', cover: false, z: c.z >= 0.5 ? 1 : 0, id: c.id, retracted: c.mode === 'flee' });
    }
    for (const n of s.snails) {
      const at = snailPlace(g, n, s);
      pois.push({ key: `snail:${n.id}`, x: at.x, y: at.y - 2, kind: 'snail', cover: false, z: n.z >= 0.5 ? 1 : 0, id: n.id, retracted: retracted(s, n) });
    }
    pois.push({ key: 'aerator', x: toX(g, scene.aeratorFx), y: g.gravelY - 12, kind: 'aerator', cover: false, z: 0 });
    this.lastPois = pois;
    return {
      time: this.time,
      // The bounds limit the snout, which is narrow, so the fish can nose
      // the surface, the floor and the glass of the layer it swims in.
      bounds: {
        left: leftAt(g, k) + 2 + W * 0.4,
        right: rightAt(g, k) - 2 - W * 0.4,
        top: g.surfaceY + 2 + W * 0.4,
        bottom: floorAt(g, k) - 1 - W * 0.4,
        glassLeft: leftAt(g, k) + 1,
        glassRight: rightAt(g, k) - 1,
      },
      surfaceY: g.surfaceY,
      gravelY: g.gravelY,
      backFloorY: floorAt(g, 1),
      width: g.w,
      night: nightness(s),
      hunger: hungerOf(fish, s.ledger),
      stress: effectiveStress(fish),
      bond: fish.bond,
      health: fish.health,
      traits: fish.traits,
      stage: fish.stage,
      swimBladder: fish.illness.swimBladder,
      pellets: s.pellets.map((p) => ({ id: p.id, x: toX(g, p.fx) + 0.5, y: pelletY(g, s, p) + 0.5, settled: p.settledAt !== null })),
      pois,
      aerator: { x: toX(g, scene.aeratorFx), y: g.gravelY - 2 },
      pointer,
      anticipation: anticipationOf(s),
      feedX: toX(g, s.ledger.feedFx),
      canEat: wantsFood(s),
      game,
      toy,
      // In a view where the owner cannot be asked, the fish does not ask either.
      want: wishesOpen(s) && this.askable ? s.want?.kind ?? null : null,
      askX: this.askX,
      abilities: effectiveAbilities(fish, s.ledger),
      rides: fish.habits.rides,
      mounds: s.mounds.map((m) => {
        const sh = moundShape(g, m);
        return { x: sh.x, y: sh.base, z: m.z, size: m.size };
      }),
      leapReady: leapReady(s),
      bottle: this.bottleSense(s, g),
    };
  }

  /** Where the bottle's mouth is, and whether there is something to read or to put in. */
  private bottleSense(s: WorldState, g: TankGeom): BottleSense {
    const b = bottleOf(s);
    const sh = bottleShape(g, b);
    const task = b.message?.from === 'owner' ? (this.bottleOpen ? 'read' : null) : outboxReady(s) ? 'write' : null;
    if (task !== this.bottleSeen.task) this.bottleSeen = { task, at: this.time };
    return { x: sh.mouth.x, y: sh.mouth.y, dir: sh.dir, task, since: this.time - this.bottleSeen.at };
  }

  /** Which of three depth looks the fish is drawn with: front, between, back. Steps, not a slide, with a margin so it does not flicker. */
  /** The floor of the layer the fish swims in, at its depth as of the last update: the drawn fish never lies under it. */
  private floorNow = Infinity;
  private depthLook = 0;
  /** The scale the fish is drawn at: a step smaller for the depth look, and smaller still inside a hole. */
  private lookScale = 1;
  /** Whether the turn now drawn pivots about the snout (at a hole) rather than the middle; chosen while side-on and kept until side-on again. */
  private turnsAtSnout = false;

  private depthLevel(z: number): number {
    if (this.depthLook === 0 && z > 0.37) this.depthLook = 1;
    if (this.depthLook === 1 && z > 0.7) this.depthLook = 2;
    else if (this.depthLook === 1 && z < 0.29) this.depthLook = 0;
    if (this.depthLook === 2 && z < 0.62) this.depthLook = 1;
    return this.depthLook;
  }

  /**
   * Chooses how the fish is drawn, once a frame before its body moves, and tells
   * the body: a turn through the depth mirrors the body about the point where its
   * pivot is drawn, so the fish seen end-on does not hop sideways.
   */
  private chooseLook(body: FishBody): void {
    // A fish turning in open water pivots where its turn does; at a hole it turns about its snout,
    // which stays at the mouth. The choice is made while it is side-on and held through the turn.
    const den = this.brain.den;
    if (body.face >= 1 && !body.flipping) this.turnsAtSnout = !!den && den.phase !== 'approach';
    // The depth look holds through a turn, so the fish does not change size while it turns.
    if (!body.flipping) this.depthLevel(Math.min(1, body.z));
    const inside = Math.max(0, body.z - 1);
    this.lookScale = [1, 0.91, BACK_SCALE][this.depthLook] * (1 - Math.min(0.45, inside * 1.3));
    body.snoutTurn = this.turnsAtSnout;
    body.drawScale = this.lookScale;
  }

  /**
   * Whether any of the fish is above the water's surface in a leap, in the air or with its tail still
   * out as it falls back in. A fish swimming at the surface stays under it, as it always has.
   */
  aboveWater(g: TankGeom): boolean {
    const body = this.body;
    return !!body && (body.airborne || (this.brain.current === 'leap' && body.joints.some((j) => j.y < g.surfaceY + 2)));
  }

  /**
   * Draws again the part of the fish that is above the water, over the air the foreground paints
   * above the surface, so a leaping fish shows against it. The surface line stays in front of it
   * where the fish crosses it.
   */
  drawAboveWater(r: Raster, s: WorldState, g: TankGeom, pointer: Pt | null): void {
    if (this.airScratch.w !== r.w || this.airScratch.h !== r.h) this.airScratch.resize(r.w, r.h);
    this.airScratch.clear(CLEAR);
    this.draw(this.airScratch, s, pointer);
    r.drawHazed(this.airScratch, 0, (_x, y) => y < g.surfaceY);
  }

  /** The box the drawn fish covers, roughly, padded for fins: what a coral's stand waits to be clear of before it changes side. */
  drawnBox(): { x0: number; y0: number; x1: number; y1: number } | null {
    return this.viewBox();
  }

  /** The box the drawn fish covers, roughly, padded for fins. */
  private viewBox(): { x0: number; y0: number; x1: number; y1: number } | null {
    const body = this.body;
    if (!body) return null;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const j of body.joints) {
      x0 = Math.min(x0, j.x);
      x1 = Math.max(x1, j.x);
      y0 = Math.min(y0, j.y);
      y1 = Math.max(y1, j.y);
    }
    const pad = body.length * 0.2 + 2;
    return { x0: x0 - pad, x1: x1 + pad, y0: y0 - pad, y1: y1 + pad };
  }

  /**
   * Whether the fish overlaps anything standing in the front layer, so the
   * page does not swap it in front of or behind that thing in plain view.
   */
  /** Whether the fish, as drawn, overlaps the message bottle. */
  overlapsBottle(s: WorldState, g: TankGeom): boolean {
    const box = this.viewBox();
    if (!box) return false;
    const b = bottleBox(g, bottleOf(s));
    return box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0;
  }

  overlapsFront(s: WorldState, g: TankGeom, scene: TankScene, standOver: (key: string) => boolean = () => false): boolean {
    const box = this.viewBox();
    if (!box) return false;
    const hit = (x0: number, x1: number, y0: number, y1: number) => box.x0 < x1 && box.x1 > x0 && box.y0 < y1 && box.y1 > y0;
    if (this.overlapsBottle(s, g)) return true;
    // A coral is met only where it is drawn, not across its whole box; a stand already drawn over the fish stays over it either way.
    for (const sl of frontStands(g, s)) if (!standOver(sl.key) && sliceInk(sl, box.x0, box.y0, box.x1, box.y1) > 0) return true;
    for (const d of s.decor) {
      if (d.z > 0.5) continue;
      if (d.kind === 'wish') {
        const item = s.wishes.find((w) => w.id === d.wishId);
        if (!item) continue;
        const sh = wishShape(g, d, item, openingNeed(s.fish));
        if (sh.coral) {
          if (sliceInk({ x0: sh.x0, y0: sh.y0, art: sh.coral }, box.x0, box.y0, box.x1, box.y1) > 0) return true;
          continue;
        }
        if (hit(sh.x0, sh.x0 + sh.w * sh.px, sh.y0, sh.y0 + sh.h * sh.px)) return true;
      } else {
        const sh = rockShape(g, d);
        if (hit(sh.cx - sh.W / 2, sh.cx + sh.W / 2, sh.base - sh.H * 1.2, sh.base)) return true;
      }
    }
    const depth = g.gravelY - g.surfaceY;
    for (const p of s.plants) {
      if (p.z > 0.5 || p.front) continue;
      const tall = p.species === 'carpet' ? 7 : p.growth * (p.species === 'stem' ? 0.72 : 0.5) * depth;
      const x = toXAt(g, p.fx, 0);
      if (hit(x - 4, x + 4, g.gravelY - tall, g.gravelY)) return true;
    }
    const ax = toX(g, scene.aeratorFx);
    if (hit(ax - 5, ax + 5, g.gravelY - 4, g.gravelY + 1)) return true;
    if (s.egg) {
      const ex = toX(g, s.egg.fx);
      if (hit(ex - 4, ex + 4, g.gravelY - 9, g.gravelY)) return true;
    }
    return false;
  }

  /**
   * Draws the fish at its depth: a step smaller and shaded at the back, turned
   * for a turn through the depth, and inside a hole only where the opening
   * shows it. A fish at the front is drawn straight onto the tank.
   */
  draw(r: Raster, s: WorldState, pointer: Pt | null): void {
    const fish = s.fish;
    const body = this.body;
    if (!fish || !body) return;
    const fade = fish.alive || fish.diedAt === null ? 0 : clamp01((s.simTime - fish.diedAt) / (CORPSE_MINUTES * 60_000) * 1.4 - 0.2);
    const inside = Math.max(0, body.z - 1);
    // The look and the pivot were chosen before the body moved, so the body's turns agree with them.
    const level = this.depthLook;
    const scale = this.lookScale;
    const haze = inside > 0 ? Math.min(0.8, BACK_HAZE * 0.6 + inside * 1.4) : [0, BACK_HAZE / 2, BACK_HAZE][level];
    const sq = body.face;
    const den = this.brain.den;
    const head = body.joints[0];
    const pivot = this.turnsAtSnout ? head : body.joints[body.flipping ? body.flipPivot : MID_PIVOT];
    // Into a hole it shows its back; coming out, its face; in open water, whichever way it turns.
    const away = (!!den && (den.phase === 'turn' || den.phase === 'in' || den.phase === 'inside')) || (body.flipping && body.flipAway);
    const place = (x: number, y: number): Pt => {
      const xs = pivot.x + (x - pivot.x) * sq;
      return { x: head.x + (xs - head.x) * scale, y: head.y + (y - head.y) * scale };
    };
    // Foreshortened about the pivot, then shrunk toward the snout for depth; and, out of a hole and
    // out of the air, laid along the gravel where the swimming would have taken the body under it.
    const joints = body.joints.map((j) => place(j.x, j.y));
    if (inside === 0 && !body.airborne) restAboveFloor(joints, body.segLen * scale, this.floorNow, maxHalfWidth(body.length * scale, fish.stage));
    const view: FishView = {
      joints,
      length: body.length * scale,
      segLen: body.segLen * scale,
      baseSegLen: body.segLen,
      tailAmp: body.tailAmp,
      tailPhase: body.tailPhase,
      finPhase: body.finPhase,
      squash: sq,
      eyes: sq < 0.35 ? (away ? 'none' : 'front') : 'side',
      haze,
      centre: joints[body.joints.indexOf(pivot)] ?? place(pivot.x, pivot.y),
    };
    const look = {
      stage: fish.stage,
      form: fish.form,
      illness: fish.illness,
      health: fish.health,
      dead: !fish.alive,
      fade,
      seed: fish.genes.seed % 100000,
      gulp: this.brain.gulp > 0 ? 1 : 0,
      genome: genomeOf(fish.genes),
      torn: fish.torn ?? 0,
      fed: conditionOf(fish),
    };
    const lookAt = this.brain.lookAt ?? pointer;
    const hole = inside > 0 && den ? this.lastPois.find((p) => p.key === den.key)?.hole ?? null : null;
    if (!hole) {
      drawFish(r, view, look, lookAt, this.time);
      // A speck of gravel it carries shows as a dot just in front of its snout.
      if (this.brain.carrying && fish.alive) {
        const snout = view.joints[0];
        r.seti(Math.round(snout.x + Math.cos(body.heading) * 1.5 * scale), Math.round(snout.y + Math.sin(body.heading) * 1.5 * scale), INK);
      }
      return;
    }
    // Inside a hole, only what the opening shows is drawn.
    if (this.scratch.w !== r.w || this.scratch.h !== r.h) this.scratch.resize(r.w, r.h);
    this.scratch.clear(CLEAR);
    drawFish(this.scratch, view, look, lookAt, this.time);
    r.drawHazed(this.scratch, 0, (x, y) => inHole(hole, x, y));
    // Deep in a hole, a pair of eyes glints in the dark now and then; twice, quickly, for a yes to an offer.
    if (den?.phase === 'inside') {
      if (this.time >= this.glintAt) {
        this.glintUntil = this.time + 0.8 + Math.random() * 1.2;
        this.glintAt = this.glintUntil + 3 + Math.random() * 8;
      }
      const yes = this.time < this.brain.glintUntil;
      if (yes ? Math.floor((this.brain.glintUntil - this.time) / 0.25) % 2 === 1 : this.time < this.glintUntil) {
        const ex = Math.round(hole.x);
        const ey = Math.round(hole.y);
        r.seti(ex - 1, ey, INK);
        r.seti(ex + 1, ey, INK);
      }
    }
  }
}
