import { describe, expect, it } from 'vitest';
import { advance, createWorld } from '../src/world/world';
import { makeGeom } from '../src/tank/geom';
import { TankScene } from '../src/tank/scene';
import { Creature } from '../src/creature/creature';
import { angleDiff } from '../src/util/math';

/**
 * Runs a fish without a screen for a few minutes and measures how it moves.
 * These guard what the owner asked for: no circling in front of the glass,
 * reversals made by turning through the depth, and a cave that is used, not
 * lived in.
 */
const watch = (seed: number, growth: number, minutes: number, wanting = false, askable = true) => {
  const s = createWorld(seed, Date.UTC(2026, 0, 1, 10), 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.fish!.growth = growth;
  s.fish!.name = 'T';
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
});
