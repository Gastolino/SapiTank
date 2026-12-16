import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { advance, createWorld } from '../src/world/world';
import { BACK_SCALE, floorAt, leftAt, makeGeom, rightAt, scaleAt, toX } from '../src/tank/geom';
import { TankScene, moundShape, snailPlace } from '../src/tank/scene';
import { Creature, streamLift } from '../src/creature/creature';
import { FishBody, JOINTS, MID_PIVOT } from '../src/creature/body';
import type { Bounds, MoveCommand } from '../src/creature/body';
import { maxHalfWidth } from '../src/creature/fishRender';
import { lengthFor } from '../src/world/biology';
import { CLEAR, INK, Raster } from '../src/render/raster';
import { angleDiff } from '../src/util/math';
import { devCoral } from '../src/world/wishes';
import type { CoralType } from '../src/art/coral';

/**
 * Runs a fish without a screen for a few minutes and measures how it moves.
 * These guard what the owner asked for: no circling in front of the glass,
 * reversals made by turning through the depth, and a cave that is used, not
 * lived in.
 */
const watch = (seed: number, growth: number, minutes: number, wanting = false, askable = true, corals: CoralType[] = []) => {
  const s = createWorld(seed, Date.UTC(2026, 0, 1, 10), 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.fish!.growth = growth;
  s.fish!.name = 'T';
  corals.forEach((t, i) => devCoral(s, t, 7, i ? 0.2 : 0.62, 1));
  if (wanting) {
    s.debug.wishesEarly = true;
    s.want = { kind: 'food', since: s.simTime };
  }
  const g = makeGeom(225, 160, 22, 7);
  const scene = new TankScene();
  const c = new Creature();
  c.askable = askable;
  const dt = 1 / 60;
  let last: number | null = null;
  let acc = 0;
  let bout = '';
  let circles = 0;
  let pastVertical = 0;
  let back = 0;
  let inside = 0;
  let frames = 0;
  let flips = 0;
  let decisions = 0;
  let lastDecisionT = -1;
  let asking = 0;
  for (let f = 0; f < minutes * 3600; f++) {
    c.sync(s, g, scene);
    c.update(dt, s, g, scene, null, null, 1);
    scene.update(dt, s, g);
    if (f % 60 === 0) advance(s, 1, { ownerPresent: true });
    const b = c.body!;
    frames += 1;
    if (b.flips !== flips || b.flipping) {
      // A turn through the depth mirrors the heading mid-turn; that is not circling.
      flips = b.flips;
      acc = 0;
      last = b.heading;
    }
    if (c.brain.current !== bout) {
      bout = c.brain.current;
      acc = 0;
    }
    if (last !== null) {
      acc += angleDiff(b.heading, last);
      if (Math.abs(acc) >= Math.PI * 2) {
        circles += 1;
        acc = 0;
      }
    }
    last = b.heading;
    // The heading may point up or down, never back over the top.
    const pitch = Math.atan2(Math.sin(b.heading), Math.abs(Math.cos(b.heading)));
    if (Math.abs(pitch) > 1.21 && !b.flipping) pastVertical += 1;
    if (b.z >= 0.5 && b.z <= 1.02) back += 1;
    if (b.z > 1.15) inside += 1;
    if (c.brain.current === 'ask') asking += 1;
    // The want lasts the whole watch.
    if (wanting && s.want) s.want.since = s.simTime;
    const d = c.brain.decisions[c.brain.decisions.length - 1];
    if (d && d.t !== lastDecisionT) {
      lastDecisionT = d.t;
      decisions += 1;
    }
  }
  return { circles, pastVertical, back: back / frames, inside: inside / frames, flipsPerMin: flips / minutes, decisionsPerMin: decisions / minutes, asking: asking / frames };
};

describe('how the fish moves', () => {
  it('shows a want now and then without circling or turning more', () => {
    let asking = 0;
    for (const seed of [11, 23]) {
      const m = watch(seed, 9, 3, true);
      expect(m.circles).toBe(0);
      expect(m.pastVertical).toBe(0);
      expect(m.flipsPerMin).toBeLessThan(12);
      expect(m.decisionsPerMin).toBeLessThan(14);
      // It does not spend its day at the glass.
      expect(m.asking).toBeLessThan(0.5);
      asking += m.asking;
    }
    // It comes to show its want. A shy fish may not get round to it in three minutes, so the two are taken together.
    expect(asking).toBeGreaterThan(0);
  });

  it('swims as it always has with a full-grown coral colony and its stands in the tank, and a table coral', () => {
    for (const seed of [11, 23]) {
      const m = watch(seed, 9, 2, false, true, ['staghorn', 'table']);
      expect(m.circles).toBe(0);
      expect(m.pastVertical).toBe(0);
      expect(m.flipsPerMin).toBeLessThan(12);
      expect(m.decisionsPerMin).toBeLessThan(14);
      expect(m.back).toBeLessThan(0.65);
    }
  });

  it('does not ask in a view where the owner cannot be asked', () => {
    const m = watch(11, 9, 2, true, false);
    expect(m.asking).toBe(0);
    expect(m.circles).toBe(0);
  });

  for (const [stage, growth] of [
    ['a fry', 1],
    ['a juvenile', 9],
    ['an adult', 22],
  ] as const) {
    it(`does not circle in front of the glass, as ${stage}`, () => {
      let back = 0;
      let inside = 0;
      for (const seed of [11, 23]) {
        const m = watch(seed, growth, 2);
        expect(m.circles).toBe(0);
        expect(m.pastVertical).toBe(0);
        expect(m.flipsPerMin).toBeLessThan(12);
        expect(m.decisionsPerMin).toBeLessThan(14);
        back += m.back / 2;
        inside += m.inside / 2;
      }
      // The back layer is a place it goes, not where it lives; the cave the same. One long rest at the
      // back can fill most of two minutes, so the two fish are taken together.
      expect(back).toBeLessThan(0.65);
      expect(inside).toBeLessThan(0.25);
    });
  }
});

describe('a turn at the side glass', () => {
  /**
   * A behemoth with its snout at the right glass, in the front or the back layer, swimming
   * or still, level or rising, straight or bent, turns for a spot behind it. Returns how far
   * the turned body is from the glass it turned at, and how far past it, when it is end-on.
   */
  const turnAtGlass = (speed: number, pitch: number, bend: number, z: number) => {
    const g = makeGeom(225, 160, 22, 7);
    const L = lengthFor(45);
    const W = maxHalfWidth(L, 'behemoth') * scaleAt(z);
    const b: Bounds = {
      left: leftAt(g, z) + 2 + W * 0.4,
      right: rightAt(g, z) - 2 - W * 0.4,
      top: g.surfaceY + 2 + W * 0.4,
      bottom: floorAt(g, z) - 1 - W * 0.4,
      glassLeft: leftAt(g, z) + 1,
      glassRight: rightAt(g, z) - 1,
    };
    const body = new FishBody(b.right - 1, (b.top + b.bottom) / 2, L, pitch, 7);
    body.z = body.zTarget = z;
    body.drawScale = z ? BACK_SCALE : 1;
    // A bent body curls back from its snout, as after a turn toward the glass.
    for (let i = 1; i < JOINTS; i++) {
      const a = pitch + Math.PI + (bend * i) / JOINTS;
      body.joints[i] = { x: body.joints[i - 1].x + Math.cos(a) * body.segLen, y: body.joints[i - 1].y + Math.sin(a) * body.segLen };
    }
    body.speed = speed * body.cruise;
    const cmd: MoveCommand = { tx: body.x - 80, ty: body.y, speed: body.cruise, arrive: 12, urgency: 0.1, steep: false, wander: 0, free: true, depth: z };
    for (let f = 0; f < 120; f++) {
      const facing = body.facing;
      body.update(1 / 60, cmd, b, f / 60);
      if (body.facing !== facing) {
        // Mirrored this frame: the body as it now is, after any shift left over has had one frame to ease in.
        const maxX = Math.max(...body.joints.map((j) => j.x));
        return { past: maxX - b.glassRight, inside: b.glassRight - maxX, seg: body.segLen * body.drawScale };
      }
    }
    throw new Error('the fish did not turn');
  };

  it('straightens a coiled body when it is still, and never lets a head finned backwards buckle it', () => {
    const b: Bounds = { left: 10, right: 246, top: 20, bottom: 140, glassLeft: 8, glassRight: 248 };
    const fold = (body: FishBody): number => {
      let f = 0;
      for (let i = 1; i < JOINTS; i++) {
        const a = Math.atan2(body.joints[i - 1].y - body.joints[i].y, body.joints[i - 1].x - body.joints[i].x);
        f = Math.max(f, Math.abs(angleDiff(a, body.heading)));
      }
      return f;
    };
    const still: MoveCommand = { tx: 0, ty: 0, speed: 0, arrive: 12, urgency: 0, steep: false, wander: 0, free: false, depth: 0 };
    // Come to a halt coiled, it straightens about its middle: a small fish within a few seconds, a big one more slowly.
    for (const [length, seconds] of [
      [15, 2.5],
      [60, 6],
    ]) {
      const coiled = new FishBody(128, 80, length, 0, 7);
      for (let i = 1; i < JOINTS; i++) {
        const a = Math.PI + 0.25 * i;
        coiled.joints[i] = { x: coiled.joints[i - 1].x + Math.cos(a) * coiled.segLen, y: coiled.joints[i - 1].y + Math.sin(a) * coiled.segLen };
      }
      for (let f = 0; f < seconds * 60; f++) coiled.update(1 / 60, { ...still, tx: coiled.x, ty: coiled.y }, b, f / 60);
      expect(fold(coiled)).toBeLessThan(0.3);
    }
    // Pushed back along its own length, a gently bent body goes back whole instead of folding.
    const backed = new FishBody(200, 80, 60, 0, 7);
    for (let i = 1; i < JOINTS; i++) {
      const a = Math.PI + 0.02 * i;
      backed.joints[i] = { x: backed.joints[i - 1].x + Math.cos(a) * backed.segLen, y: backed.joints[i - 1].y + Math.sin(a) * backed.segLen };
    }
    for (let f = 0; f < 180; f++) {
      backed.x -= 0.3;
      backed.update(1 / 60, { ...still, tx: backed.x, ty: backed.y }, b, f / 60);
    }
    expect(fold(backed)).toBeLessThan(Math.PI / 4);
  });

  it('begins a turn on a frame that lasted no time, as the first frame of a page can, and goes on', () => {
    const g = makeGeom(225, 160, 22, 7);
    const L = lengthFor(9);
    const b: Bounds = { left: leftAt(g, 0) + 4, right: rightAt(g, 0) - 4, top: g.surfaceY + 4, bottom: floorAt(g, 0) - 4, glassLeft: leftAt(g, 0) + 1, glassRight: rightAt(g, 0) - 1 };
    const body = new FishBody(b.right - 2, (b.top + b.bottom) / 2, L, 0, 7);
    const cmd: MoveCommand = { tx: body.x - 80, ty: body.y, speed: body.cruise, arrive: 12, urgency: 0.1, steep: false, wander: 0, free: true, depth: 0 };
    const t0 = Date.now();
    body.update(0, cmd, b, 0);
    for (let f = 1; f < 120; f++) body.update(1 / 60, cmd, b, f / 60);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(body.facing).toBeLessThan(0);
  });

  it('puts a big fish just inside the glass it turned at, so it can swim as far as it can before it reaches the other glass', () => {
    const inside: number[] = [];
    for (const speed of [0, 0.6, 1.2])
      for (const pitch of [0, -0.5])
        for (const bend of [0, 0.8])
          for (const z of [0, 1]) {
            const t = turnAtGlass(speed, pitch, bend, z);
            // Nothing of the turned body is left past the glass to slide in while the fish is end-on.
            expect(t.past).toBeLessThan(0.3);
            // It is not held back from that glass by more than the spacing of the joints it can turn about.
            expect(t.inside).toBeLessThan(2 * t.seg + 1);
            inside.push(t.inside);
          }
    inside.sort((a, b) => a - b);
    expect(inside[Math.floor(inside.length / 2)]).toBeLessThan(lengthFor(45) / (JOINTS - 1) + 1);
  });
});

/** A fish in the tank at an hour of the day, stepped a frame at a time. */
const tank = (seed: number, hour: number, growth: number) => {
  const s = createWorld(seed, Date.UTC(2026, 0, 1, hour), 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.fish!.growth = growth;
  s.fish!.name = 'T';
  const g = makeGeom(225, 160, 22, 7);
  const scene = new TankScene();
  const c = new Creature();
  let frame = 0;
  const step = (seconds = 1 / 60, until?: () => boolean): boolean => {
    for (let f = 0; f < seconds * 60; f++) {
      c.sync(s, g, scene);
      c.update(1 / 60, s, g, scene, null, null, 1);
      scene.update(1 / 60, s, g);
      if (frame++ % 60 === 0) advance(s, 1, { ownerPresent: true });
      if (until?.()) return true;
    }
    return false;
  };
  return { s, g, scene, c, step };
};

describe('an offer', () => {
  // The fish's own choices use Math.random; seeded, each of these runs sees the same fish every time instead of
  // now and then one that the test's time limits do not fit.
  const real = Math.random;
  beforeEach(() => {
    Math.random = seeded(2026);
  });
  afterEach(() => {
    Math.random = real;
  });

  it('gets a yes shown at the glass, even by a young fish', () => {
    for (const seed of [11, 23, 37]) {
      const { s, g, scene, c, step } = tank(seed, 10, 6.5);
      // Out in the tank, not in its hole, when the owner offers something.
      step(20);
      step(60, () => !c.brain.den && c.brain.current !== 'rest');
      c.onAsked(s);
      step(2);
      c.reactToWish('yes', s, g, scene);
      // A yes: it faces you, head-on, and bobs.
      const bob = () => c.brain.current === 'greet' && !c.body!.flipping && c.body!.face <= 0.15;
      expect(step(20, bob)).toBe(true);
    }
  });

  it('draws a fish free to answer, but not one asleep at night or frightened', () => {
    const greets = (c: Creature) => () => c.brain.current === 'greet' || c.brain.lastScores.some((x) => x.id === 'greet');
    // By day, out in the tank, it comes to look.
    const day = tank(23, 10, 9);
    day.step(20);
    day.step(60, () => !day.c.brain.den && day.c.brain.fear <= 0.2);
    day.c.onAsked(day.s);
    expect(day.step(10, greets(day.c))).toBe(true);
    // At night, once it has settled to rest (out in the open: this tank has no cave), it sleeps on.
    const night = tank(11, 22, 9);
    night.s.decor = night.s.decor.filter((d) => d.kind !== 'cave');
    expect(night.step(180, () => night.c.brain.current === 'rest')).toBe(true);
    night.c.onAsked(night.s);
    expect(night.step(30, greets(night.c))).toBe(false);
    // Frightened, it keeps away.
    const scared = tank(23, 10, 9);
    scared.step(20);
    scared.c.brain.fear = 0.6;
    scared.c.onAsked(scared.s);
    expect(scared.step(30, greets(scared.c))).toBe(false);
  });

  /** Where the fish is drawn while it faces you: about its middle joint, shrunk toward the snout for depth. */
  const middleOf = (c: Creature) => {
    const b = c.body!;
    const head = b.joints[0];
    const mid = b.joints[MID_PIVOT];
    return { x: head.x + (mid.x - head.x) * b.drawScale, y: head.y + (mid.y - head.y) * b.drawScale };
  };
  /** Dips of at least a pixel below where it rests, and back, in a run of heights. */
  const dipsIn = (ys: number[]) => {
    let n = 0;
    let base = ys[0];
    let down = false;
    for (const y of ys) {
      if (!down) base = Math.min(base, y);
      if (!down && y - base >= 1) down = true;
      if (down && y - base <= 0.5) {
        n++;
        down = false;
      }
    }
    return n;
  };

  it('shows a yes facing you, holding still, with two small dips and no change of size', () => {
    for (const [seed, growth] of [
      [11, 9],
      [23, 9],
      [37, 22],
      [11, 45],
    ] as const) {
      const { s, g, scene, c, step } = tank(seed, 10, growth);
      step(20);
      step(60, () => !c.brain.den && c.brain.current !== 'rest');
      c.onAsked(s);
      step(2);
      c.reactToWish('yes', s, g, scene);
      const br = c.brain as unknown as { sub: number; answerYes: boolean };
      const looking = () => c.brain.current === 'greet' && br.sub === 1 && br.answerYes;
      expect(step(20, looking)).toBe(true);
      const ys: number[] = [];
      const scales = new Set<number>();
      for (let f = 0; f < 300 && looking(); f++) {
        step(1 / 60);
        scales.add(c.body!.drawScale);
        if (c.body!.face <= 0.15 && !c.body!.flipping) ys.push(middleOf(c).y);
      }
      // Facing you it bobs twice, and between and after the dips it stays where it is: no glide up or down.
      expect(dipsIn(ys)).toBe(2);
      expect(Math.abs(ys[ys.length - 1] - ys[0])).toBeLessThan(0.5);
      expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(Math.min(4, Math.max(2, 0.5 * maxHalfWidth(c.body!.length, s.fish!.stage))) + 0.5);
      expect(scales.size).toBe(1);
    }
  });

  it('asks with its middle over the "?", from either side, and nudges the glass', () => {
    for (const [growth, from] of [
      [9, -1],
      [9, 1],
      [22, -1],
      [22, 1],
    ] as const) {
      const { s, g, scene, c, step } = tank(11, 10, growth);
      s.debug.wishesEarly = true;
      const wants = () => {
        s.want = { kind: 'food', since: s.simTime };
        return false;
      };
      c.askX = 140;
      step(2, wants);
      // It starts in front, well to one side of the "?".
      const b = c.body!;
      const dx = 140 + from * 60 - b.x;
      b.x += dx;
      for (const j of b.joints) j.x += dx;
      const br = c.brain as unknown as { force: (id: string, why: string, body: FishBody, sn: unknown) => void; lastCheck: number; sub: number };
      br.force('ask', 'done', b, c.senses(s, g, scene, null, null));
      // Nothing better comes along while it asks.
      br.lastCheck = 1e9;
      const facing = () => wants() || (c.brain.current === 'ask' && br.sub >= 1 && b.face <= 0.15 && !b.flipping);
      expect(step(30, facing)).toBe(true);
      expect(Math.abs(middleOf(c).x - 140)).toBeLessThan(1.5);
      const ys: number[] = [];
      for (let f = 0; f < 180; f++) {
        step(1 / 60, wants);
        ys.push(middleOf(c).y);
      }
      expect(dipsIn(ys)).toBeGreaterThanOrEqual(2);
    }
  });

  it('shows a yes that comes while the fish goes into its hole: by a glint once it is inside, or at the glass if it comes out first', () => {
    for (const phase of ['turn', 'in'] as const) {
      const { s, g, scene, c, step } = tank(300, 10, 9);
      // Frightened now and then, it goes to its hole.
      let reached = false;
      for (let k = 0; k < 300 && !reached; k++) {
        if (!c.brain.den) {
          c.brain.fear = 1;
          (c.brain as unknown as { until: number }).until = 0;
        }
        reached = step(10, () => c.brain.den?.phase === phase);
      }
      expect(reached).toBe(true);
      c.reactToWish('yes', s, g, scene);
      const r = new Raster(g.w, g.h);
      const glints = () => {
        const den = c.brain.den;
        if (den?.phase !== 'inside' || c.time >= c.brain.glintUntil) return false;
        r.clear(CLEAR);
        c.draw(r, s, null);
        const hole = c.senses(s, g, scene, null, null).pois.find((p) => p.key === den.key)?.hole;
        if (!hole) return false;
        const at = Math.round(hole.y) * r.w + Math.round(hole.x);
        return r.px[at - 1] === INK && r.px[at + 1] === INK;
      };
      const br = c.brain as unknown as { sub: number; answerYes: boolean };
      const looks = () => c.brain.current === 'greet' && br.sub === 1 && br.answerYes && c.body!.face <= 0.15;
      expect(step(20, () => glints() || looks())).toBe(true);
    }
  });

  it('shows a yes that comes on the way to its hole: going to rest it glints it from inside, otherwise it turns back to show it', () => {
    let resting = 0;
    for (const seed of [301, 302, 303, 304]) {
      const { s, g, scene, c, step } = tank(seed, 10, 9);
      // Tired by day, it goes to rest, now and then in its hole.
      let reached = false;
      for (let k = 0; k < 300 && !reached; k++) {
        if (!c.brain.den) {
          c.brain.fatigue = 1;
          (c.brain as unknown as { until: number }).until = 0;
        }
        reached = step(10, () => c.brain.den?.phase === 'approach' && c.brain.fear <= 0.2);
      }
      expect(reached).toBe(true);
      const toRest = c.brain.current === 'rest';
      c.reactToWish('yes', s, g, scene);
      const br = c.brain as unknown as { sub: number; answerYes: boolean };
      const looks = () => c.brain.current === 'greet' && br.sub === 1 && br.answerYes && c.body!.face <= 0.15;
      const glints = () => c.brain.den?.phase === 'inside' && c.time < c.brain.glintUntil;
      if (toRest) {
        resting++;
        // A tired fish keeps going and shows the yes from inside, or at the glass if it comes out first.
        expect(step(20, () => glints() || looks())).toBe(true);
      } else expect(step(20, looks)).toBe(true);
    }
    expect(resting).toBeGreaterThan(0);
  }, 30_000);
});

/** A seeded stand-in for Math.random, so a test of motion that forces rare acts sees the same run every time. */
const seeded = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** The most the spine turns from the way the snout points, along the body. */
const foldOf = (b: FishBody): number => {
  let f = 0;
  for (let i = 1; i < JOINTS; i++) f = Math.max(f, Math.abs(angleDiff(Math.atan2(b.joints[i - 1].y - b.joints[i].y, b.joints[i - 1].x - b.joints[i].x), b.heading)));
  return f;
};

describe('bursts of energy', () => {
  const real = Math.random;
  afterEach(() => {
    Math.random = real;
  });

  it('dash, turn sharply and dash again without folding the body, at every stage, practised or not', () => {
    Math.random = seeded(5);
    for (const growth of [1, 9, 22, 45])
      for (const practice of [0, 0.9]) {
        const { s, g, scene, c, step } = tank(23, 10, growth);
        s.fish!.abilities = { speed: practice, stamina: practice, agility: practice };
        Object.assign(s.fish!.traits, { playfulness: 0.85, activity: 0.8 });
        const folds: number[] = [];
        let bursts = 0;
        let peak = 0;
        for (let k = 0; k < 8; k++) {
          step(1.5);
          const br = c.brain as unknown as { force: (id: string, why: string, body: FishBody, sn: unknown) => void; dashReadyAt: number };
          br.dashReadyAt = 0;
          br.force('dash', 'done', c.body!, c.senses(s, g, scene, null, null));
          for (let f = 0; f < 600 && c.brain.current === 'dash'; f++) {
            const out = c.update(1 / 60, s, g, scene, null, null, 1);
            scene.update(1 / 60, s, g);
            bursts += out.bursts.length;
            const b = c.body!;
            peak = Math.max(peak, b.speed / b.cruise);
            if (!b.flipping) folds.push(foldOf(b));
          }
        }
        folds.sort((a, b) => a - b);
        // Never folded as far as the earlier probes' worst (150 degrees), and past a right angle less
        // often than in ordinary swimming, which the probes found at 2 to 5 per cent of frames.
        expect(folds[folds.length - 1]).toBeLessThan((5 * Math.PI) / 6);
        expect(folds.filter((f) => f > Math.PI / 2).length / folds.length).toBeLessThan(0.03);
        expect(bursts).toBeGreaterThan(4);
        expect(peak).toBeGreaterThan(practice ? 3 : 2);
        // Bursts it finishes train its stamina.
        expect(s.fish!.abilities.stamina).toBeGreaterThan(practice ? practice * 0.99 : 0);
      }
  });
});

describe('a mouse cursor in the water, on a computer', () => {
  const real = Math.random;
  afterEach(() => {
    Math.random = real;
  });

  /** Runs a fish of a temperament for some minutes with a cursor resting in the water, moving or still; on a phone no finger is down. */
  const withCursor = (traits: Partial<Record<'boldness' | 'playfulness' | 'curiosity', number>>, how: 'moving' | 'still' | 'touch', minutes = 2) => {
    const { s, g, scene, c, step } = tank(23, 10, 22);
    Object.assign(s.fish!.traits, traits);
    // The fish goes about its business for ten seconds before the cursor comes into the water.
    step(10);
    let chasing = 0;
    let frames = 0;
    let near = 0;
    const gaps: number[] = [];
    const folds: number[] = [];
    let inPlace = 0;
    let was = false;
    let from: { x: number; y: number } | null = null;
    for (let f = 0; f < minutes * 3600; f++) {
      const t = f / 60;
      const p = how === 'moving' ? { x: 128 + 70 * Math.sin(t * 1.3), y: 75 + 30 * Math.sin(t * 0.9), idleFor: 0 } : { x: 110, y: 80, idleFor: t };
      const pv = how === 'touch' ? null : { ...p, down: false, dragging: false, hover: true };
      c.sync(s, g, scene);
      c.update(1 / 60, s, g, scene, pv, null, 1);
      scene.update(1 / 60, s, g);
      if (f % 60 === 0) advance(s, 1, { ownerPresent: true });
      const b = c.body!;
      frames++;
      const gap = Math.hypot(b.x - p.x, b.y - p.y);
      if (c.brain.current === 'chase') {
        chasing++;
        gaps.push(gap);
        if (!b.flipping) folds.push(foldOf(b));
      }
      if (gap < 20 + b.length * 0.3) near++;
      const mid = { x: b.joints[MID_PIVOT].x, y: b.joints[MID_PIVOT].y };
      if (b.flipping && !was && from && Math.hypot(mid.x - from.x, mid.y - from.y) < 0.5 * b.length) inPlace++;
      if (!b.flipping && was) from = mid;
      was = b.flipping;
    }
    gaps.sort((a, b) => a - b);
    const at = (q: number) => gaps[Math.floor(q * (gaps.length - 1))] ?? Infinity;
    return { chasing: chasing / frames, near: near / frames, gap: at(0.5), closest: at(0.1), folds, inPlace, minutes };
  };

  it('is chased in short bursts by a playful fish, which tires of it, without folding or twirling', () => {
    Math.random = seeded(7);
    const m = withCursor({ boldness: 0.75, playfulness: 0.9, curiosity: 0.6 }, 'moving', 3);
    expect(m.chasing).toBeGreaterThan(0.05);
    // It tires of it: not endless.
    expect(m.chasing).toBeLessThan(0.6);
    expect(Math.max(...m.folds)).toBeLessThan((5 * Math.PI) / 6);
    expect(m.folds.filter((f) => f > Math.PI / 2).length / m.folds.length).toBeLessThan(0.05);
    // No more turns on the spot than ordinary swimming makes, about one a minute.
    expect(m.inPlace / m.minutes).toBeLessThan(2.5);
  });

  it('draws a bold fish to look at a still cursor near it, and keeps a shy fish away', () => {
    Math.random = seeded(9);
    const bold = withCursor({ boldness: 0.85, playfulness: 0.3, curiosity: 0.8 }, 'still');
    const shy = withCursor({ boldness: 0.1, playfulness: 0.3, curiosity: 0.8 }, 'still');
    expect(bold.chasing).toBeGreaterThan(0.05);
    // The bold fish comes up close to it; the shy one keeps well away (over seeds, medians of 14 to 34
    // pixels against 49 to 72).
    expect(bold.gap).toBeLessThan(40);
    expect(shy.gap).toBeGreaterThan(40);
    expect(bold.gap).toBeLessThan(0.7 * shy.gap);
  });

  it('is left alone on a phone, where only a finger held in the water leads the fish', () => {
    Math.random = seeded(11);
    const m = withCursor({ boldness: 0.85, playfulness: 0.9 }, 'touch');
    expect(m.chasing).toBe(0);
  });
});

describe('a snail', () => {
  const real = Math.random;
  afterEach(() => {
    Math.random = real;
  });

  it('is watched from close by, facing it, and nudged by a bold, playful fish, which sends it into its shell', () => {
    Math.random = seeded(13);
    const { s, g, scene, c, step } = tank(23, 10, 9);
    Object.assign(s.fish!.traits, { boldness: 0.9, playfulness: 0.95, curiosity: 0.9 });
    // The creature makes the fish's brain on its first frame.
    step(1);
    const br = c.brain as unknown as { force: (id: string, why: string, body: FishBody, sn: unknown) => void; sub: number; novelty: Record<string, number>; poi: { key: string } | null; lastCheck: number };
    let watching = 0;
    let facing = 0;
    const folds: number[] = [];
    for (let k = 0; k < 8 && !s.fish!.habits.nudges; k++) {
      step(1);
      for (const key of Object.keys(br.novelty)) br.novelty[key] = 1;
      br.force('snail', 'done', c.body!, c.senses(s, g, scene, null, null));
      // Nothing better comes along on its way.
      br.lastCheck = 1e9;
      for (let f = 0; f < 1800 && c.brain.current === 'snail'; f++) {
        step(1 / 60);
        const b = c.body!;
        const p = br.poi ? c.senses(s, g, scene, null, null).pois.find((q) => q.key === br.poi!.key) : undefined;
        if (!b.flipping) folds.push(foldOf(b));
        if (br.sub === 1 && p) {
          watching++;
          if ((p.x - b.x) * b.facing > 0) facing++;
        }
      }
    }
    expect(s.fish!.habits.nudges).toBeGreaterThan(0);
    expect(s.snails.some((n) => (n.retractedUntil ?? 0) > s.simTime)).toBe(true);
    // While it watches, its head is turned to the snail.
    expect(facing / watching).toBeGreaterThan(0.8);
    expect(Math.max(...folds)).toBeLessThan((5 * Math.PI) / 6);
  });
});

describe('the stream of bubbles from the air stone', () => {
  const real = Math.random;
  afterEach(() => {
    Math.random = real;
  });

  it('lifts a fish in it, a small one more than a big one, and not one at the back or beside it', () => {
    const g = makeGeom(225, 160, 22, 7);
    const scene = new TankScene();
    const ax = toX(g, scene.aeratorFx);
    const at = (x: number, length: number, z = 0) => {
      const b = new FishBody(x, (g.surfaceY + g.gravelY) / 2, length, 0, 7);
      b.z = z;
      return streamLift(g, scene, b, length > 40 ? 'adult' : 'juvenile');
    };
    expect(at(ax, 20)).toBeGreaterThan(5);
    expect(at(ax, 64)).toBeGreaterThan(0);
    expect(at(ax, 64)).toBeLessThan(at(ax, 20));
    expect(at(ax + 20, 20)).toBe(0);
    expect(at(ax, 20, 1)).toBe(0);
    // A current carries the whole fish: its shape does not change as it rises.
    const b = new FishBody(ax, 90, 26, 0, 7);
    const bounds: Bounds = { left: 4, right: 220, top: 12, bottom: 120, glassLeft: 2, glassRight: 222 };
    const shape = () => b.joints.map((j) => j.y - b.y);
    for (let f = 0; f < 30; f++) b.update(1 / 60, { tx: b.x, ty: b.y, speed: 0, arrive: 6, urgency: 0, steep: true, wander: 0, hold: true }, bounds, f / 60);
    const before = shape();
    const y0 = b.y;
    b.stream = 10;
    for (let f = 30; f < 90; f++) b.update(1 / 60, { tx: b.x, ty: b.y, speed: 0, arrive: 6, urgency: 0, steep: true, wander: 0, hold: true, ride: 0 }, bounds, f / 60);
    expect(y0 - b.y).toBeGreaterThan(9);
    const after = shape();
    expect(Math.max(...after.map((v, i) => Math.abs(v - before[i])))).toBeLessThan(0.5);
  });

  it('is ridden level to the surface by a playful fish, which counts the ride', () => {
    Math.random = seeded(17);
    for (const growth of [9, 22]) {
      const { s, g, scene, c, step } = tank(11, 10, growth);
      Object.assign(s.fish!.traits, { playfulness: 0.9 });
      step(1);
      const br = c.brain as unknown as { force: (id: string, why: string, body: FishBody, sn: unknown) => void; sub: number; lastCheck: number };
      br.force('ride', 'done', c.body!, c.senses(s, g, scene, null, null));
      br.lastCheck = 1e9;
      const folds: number[] = [];
      expect(step(60, () => {
        if (br.sub === 1 && !c.body!.flipping) folds.push(foldOf(c.body!));
        return s.fish!.habits.rides > 0;
      })).toBe(true);
      // Carried up whole, it barely bends as it rides.
      folds.sort((a, b) => a - b);
      expect(folds[Math.floor(folds.length / 2)]).toBeLessThan(0.2);
      expect(c.body!.y).toBeLessThan(g.surfaceY + 12);
    }
  });
});

describe('a speck of gravel', () => {
  const real = Math.random;
  afterEach(() => {
    Math.random = real;
  });

  it('is carried in the mouth to a spot and dropped there, where a mound grows that snails climb over', () => {
    Math.random = seeded(19);
    const { s, g, scene, c, step } = tank(11, 10, 9);
    step(1);
    const br = c.brain as unknown as { force: (id: string, why: string, body: FishBody, sn: unknown) => void; lastCheck: number };
    let carried = 0;
    for (let k = 0; k < 3; k++) {
      br.force('carry', 'speck', c.body!, c.senses(s, g, scene, null, null));
      br.lastCheck = 1e9;
      expect(step(30, () => {
        if (c.brain.carrying) carried++;
        return c.brain.current !== 'carry';
      })).toBe(true);
    }
    expect(carried).toBeGreaterThan(0);
    // All three went to the same favourite spot.
    expect(s.mounds).toHaveLength(1);
    expect(s.fish!.habits.specks).toBe(3);
    // A snail crawling where a mound stands goes over it.
    const m = s.mounds[0];
    m.size = 1;
    const sh = moundShape(g, m);
    const n = { ...s.snails[0], z: m.z, zTarget: m.z };
    const left = leftAt(g, m.z);
    n.p = 0.25 + (0.5 * (sh.x - left)) / (rightAt(g, m.z) - left);
    expect(snailPlace(g, n, s).y).toBeLessThan(floorAt(g, m.z) - 1 - sh.h * 0.8);
  });
});

describe('a leap', () => {
  const real = Math.random;
  afterEach(() => {
    Math.random = real;
  });

  it('carries the fish out of the water on an arc and back in cleanly; only in a leap is it above the surface', () => {
    Math.random = seeded(23);
    for (const growth of [4, 22]) {
      const { s, g, scene, c, step } = tank(11, 10, growth);
      s.fish!.abilities = { speed: 0.95, stamina: 0.9, agility: 0.95 };
      Object.assign(s.fish!.traits, { boldness: 0.8, playfulness: 0.85 });
      // Swimming as usual first: its snout never leaves the water.
      let snoutOut = 0;
      step(30, () => {
        if (c.body!.y < g.surfaceY && c.brain.current !== 'leap') snoutOut++;
        return false;
      });
      expect(snoutOut).toBe(0);
      // A leap is made from the upper water, so the fish is let swim until it is there.
      step(60, () => c.body!.y < g.surfaceY + 0.45 * (g.gravelY - g.surfaceY) && c.body!.z < 0.5 && !c.brain.den);
      const br = c.brain as unknown as { force: (id: string, why: string, body: FishBody, sn: unknown) => void; lastCheck: number };
      br.force('leap', 'done', c.body!, c.senses(s, g, scene, null, null));
      br.lastCheck = 1e9;
      let highest = Infinity;
      let maxFold = 0;
      const flew = step(20, () => {
        const b = c.body!;
        if (b.airborne) highest = Math.min(highest, b.y);
        if (c.brain.current === 'leap' && !b.flipping) maxFold = Math.max(maxFold, foldOf(b));
        return s.fish!.habits.leaps > 0 && !b.airborne && b.y > g.surfaceY;
      });
      expect(flew).toBe(true);
      // Its snout cleared the surface, within the air above the water.
      expect(highest).toBeLessThan(g.surfaceY - 2);
      expect(highest).toBeGreaterThan(0);
      expect(maxFold).toBeLessThan((5 * Math.PI) / 6);
      // Back in, its whole body is under the surface again within a couple of seconds, and stays there.
      expect(step(2.5, () => c.body!.joints.every((j) => j.y > g.surfaceY - 0.5))).toBe(true);
      let out = 0;
      step(10, () => {
        if (!c.body!.airborne && c.body!.y < g.surfaceY) out++;
        return false;
      });
      expect(out).toBe(0);
      expect(s.events.some((e) => e.text === 'T LEAPT OUT OF THE WATER.')).toBe(true);
    }
  });
});
