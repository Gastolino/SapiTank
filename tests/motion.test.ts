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
const watch = (seed: number, growth: number, minutes: number, wanting = false) => {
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
    for (const seed of [11, 23]) {
      const m = watch(seed, 9, 3, true);
      expect(m.circles).toBe(0);
      expect(m.pastVertical).toBe(0);
      expect(m.flipsPerMin).toBeLessThan(12);
      expect(m.decisionsPerMin).toBeLessThan(14);
      // It comes to show its want, but does not spend its day at the glass.
      expect(m.asking).toBeGreaterThan(0);
      expect(m.asking).toBeLessThan(0.5);
    }
  });

  for (const [stage, growth] of [
    ['a fry', 1],
    ['a juvenile', 9],
    ['an adult', 22],
  ] as const) {
    it(`does not circle in front of the glass, as ${stage}`, () => {
      for (const seed of [11, 23]) {
        const m = watch(seed, growth, 2);
        expect(m.circles).toBe(0);
        expect(m.pastVertical).toBe(0);
        expect(m.flipsPerMin).toBeLessThan(12);
        expect(m.decisionsPerMin).toBeLessThan(14);
        // The back layer is a place it goes, not where it lives; the cave the same.
        expect(m.back).toBeLessThan(0.65);
        expect(m.inside).toBeLessThan(0.25);
      }
    });
  }
});
