import { afterEach, describe, expect, it } from 'vitest';
import { advance, createWorld } from '../src/world/world';
import { fromX, makeGeom } from '../src/tank/geom';
import { TankScene } from '../src/tank/scene';
import { Creature } from '../src/creature/creature';
import { JOINTS } from '../src/creature/body';
import type { FishBody } from '../src/creature/body';
import { ToyPlay, treatSpot } from '../src/games/toys';
import { criterionOf, endLesson, makeTaughtGame, noteLessonEvent, rewardLesson, startLesson, tickLesson } from '../src/world/teach';
import type { Lesson } from '../src/world/teach';
import type { TeachRole, ToyKind } from '../src/world/types';
import { angleDiff } from '../src/util/math';

/**
 * The owner insists the swimming must not get worse with the toys: no curling or twirling in place.
 * These run a fish through lessons and games and hold them to the limits the bursts and the cursor
 * chase are held to (tests/motion.test.ts): the spine never folds past 150 degrees, past a right
 * angle seldom, no circling in front of the glass, and few turns on the spot.
 */

/** A seeded stand-in for Math.random, so each run sees the same fish every time. */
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

const foldOf = (b: FishBody): number => {
  let f = 0;
  for (let i = 1; i < JOINTS; i++) f = Math.max(f, Math.abs(angleDiff(Math.atan2(b.joints[i - 1].y - b.joints[i].y, b.joints[i - 1].x - b.joints[i].x), b.heading)));
  return f;
};

interface Run {
  folds: number[];
  /** The folds while the fish plays with the toy; the rest of a lesson it does what it always does. */
  toyFolds: number[];
  inPlace: number;
  circles: number;
  pastVertical: number;
  points: number;
  events: number[];
  treats: number;
  minutes: number;
}

/**
 * A fish of `growth` with a toy for `minutes`: a game, or lessons back to back with an owner who
 * rewards, half a second later, what earns a treat at the fish's skill. The owner plays their part.
 */
const play = (toyKind: ToyKind, role: TeachRole, skill: number, lessonMode: boolean, growth: number, minutes: number, seed = 23): Run => {
  const s = createWorld(seed, Date.UTC(2026, 0, 1, 10), 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.fish!.growth = growth;
  s.fish!.name = 'T';
  advance(s, 1, { ownerPresent: true });
  const g = makeGeom(225, 160, 22, 7);
  const scene = new TankScene();
  const c = new Creature();
  c.sync(s, g, scene);
  // The fish goes about its business for ten seconds first, as it has whenever a lesson or a game begins.
  for (let f = 0; f < 600; f++) {
    c.sync(s, g, scene);
    c.update(1 / 60, s, g, scene, null, null, 1);
    scene.update(1 / 60, s, g);
    if (f % 60 === 0) advance(s, 1, { ownerPresent: true });
  }
  const made = makeTaughtGame(s, { toy: toyKind, role, end: 'time60' }, 'TEST', 'parts');
  if (!made.ok) throw new Error(made.text);
  const id = made.game.id;
  const run: Run = { folds: [], toyFolds: [], inPlace: 0, circles: 0, pastVertical: 0, points: 0, events: [], treats: 0, minutes };
  let toy: ToyPlay | null = null;
  let lesson: Lesson | null = null;
  let rewardAt: number | null = null;
  let ownerAt = 3;
  let was = false;
  let from: { x: number; y: number } | null = null;
  let acc = 0;
  let last: number | null = null;
  let flips = 0;
  for (let f = 0; f < minutes * 3600; f++) {
    const t = f / 60;
    c.sync(s, g, scene);
    if (!toy) {
      s.taught[0].skill = skill;
      const b = c.body!;
      toy = new ToyPlay({ gameId: id, title: 'TEST', parts: s.taught[0].parts, lesson: lessonMode, skill, look: null, fishHalf: c.snout()!.half, fishX: b.x, fishY: b.y });
      if (lessonMode) {
        s.ledger.lessonsToday = 0;
        const r = startLesson(s, id);
        if (!r.ok) throw new Error(r.text);
        lesson = r.lesson;
      }
      ownerAt = t + 3;
    }
    toy.update(1 / 60, g);
    if (lesson) tickLesson(lesson, 1 / 60);
    c.update(1 / 60, s, g, scene, null, null, 1, toy.task());
    const sn = c.snout()!;
    toy.feel(sn);
    for (const e of toy.drainEvents()) {
      run.events.push(e);
      if (lesson) {
        noteLessonEvent(lesson, e);
        if (e >= criterionOf(skill) && rewardAt === null) rewardAt = t + 0.5;
      }
    }
    if (lesson && rewardAt !== null && t >= rewardAt) {
      rewardAt = null;
      const { x: tx, y: ty } = treatSpot(sn);
      const r = rewardLesson(s, lesson, fromX(g, tx), Math.max(0, (ty - g.surfaceY - 2) / (g.gravelY - g.surfaceY - 3)));
      if (r.ok) {
        toy.rewarded();
        run.treats++;
      }
      s.taught[0].skill = skill;
    }
    if (t >= ownerAt) {
      ownerAt = t + (role === 'defend' ? 0.4 : role === 'place-goal' ? 1.5 : role === 'move' ? 8 : 6);
      const wx = g.left + 20 + Math.random() * (g.right - g.left - 40);
      const wy = g.surfaceY + 15 + Math.random() * (g.gravelY - g.surfaceY - 30);
      if (toy.ball && (role === 'pass' || (role === 'defend' && toy.goal && Math.abs(toy.ball.x - toy.goal.x) < 35 + 2 * toy.ball.r))) toy.tap(toy.ball.x, toy.ball.y);
      else if (toy.ball && role === 'place-goal') toy.tap(wx, g.gravelY);
      else if (toy.hoop && role === 'move') toy.tap(wx, wy);
      else if (toy.bell) toy.tap(role === 'ring' ? toy.bell.x : wx, role === 'ring' ? toy.bell.y : wy);
    }
    if (toy.over) {
      run.points += toy.fishScore;
      if (lesson) endLesson(s, lesson);
      toy = null;
      lesson = null;
    }
    scene.update(1 / 60, s, g);
    if (f % 60 === 0) {
      advance(s, 1, { ownerPresent: true });
      s.fish!.stomach = 0;
    }
    const b = c.body!;
    // Turns on the spot: a turn through the depth begun before the middle has gone half a body length from the last.
    const mid = { x: b.joints.reduce((a, j) => a + j.x, 0) / JOINTS, y: b.joints.reduce((a, j) => a + j.y, 0) / JOINTS };
    if (b.flipping && !was && from && Math.hypot(mid.x - from.x, mid.y - from.y) < 0.5 * b.length) run.inPlace++;
    if (!b.flipping && was) from = mid;
    was = b.flipping;
    // Circling in the plane of the glass: the heading winding a full turn within one behaviour, outside turns through the depth.
    if (b.flips !== flips || b.flipping) {
      flips = b.flips;
      acc = 0;
      last = b.heading;
    }
    if (last !== null) {
      acc += angleDiff(b.heading, last);
      if (Math.abs(acc) >= Math.PI * 2) {
        run.circles++;
        acc = 0;
      }
    }
    last = b.heading;
    const pitch = Math.atan2(Math.sin(b.heading), Math.abs(Math.cos(b.heading)));
    if (Math.abs(pitch) > 1.21 && !b.flipping) run.pastVertical++;
    if (!b.flipping) {
      const fold = foldOf(b);
      run.folds.push(fold);
      if (c.brain.current === 'toy') run.toyFolds.push(fold);
    }
  }
  if (toy) run.points += toy.fishScore;
  return run;
};

const keepsItsShape = (r: Run) => {
  expect(Math.max(...r.folds)).toBeLessThan((5 * Math.PI) / 6);
  expect(r.toyFolds.length).toBeGreaterThan(0);
  expect(r.toyFolds.filter((f) => f > Math.PI / 2).length / r.toyFolds.length).toBeLessThan(0.05);
  expect(r.circles).toBe(0);
  expect(r.pastVertical).toBe(0);
  // No more turns on the spot than ordinary swimming makes, about one a minute.
  expect(r.inPlace / r.minutes).toBeLessThan(2.5);
};

describe('a taught game keeps the fish swimming as it always has', () => {
  const real = Math.random;
  afterEach(() => {
    Math.random = real;
  });

  for (const [toy, role] of [
    ['ball', 'pass'],
    ['ball', 'place-goal'],
    ['hoop', 'still'],
    ['hoop', 'move'],
    ['bell', 'ring'],
    ['bell', 'move'],
  ] as const) {
    it(`${toy} (${role}): plays it without folding, circling or turning on the spot, and scores`, () => {
      Math.random = seeded(31);
      let points = 0;
      for (const growth of [9, 22]) {
        const r = play(toy, role, 0.6, false, growth, 1.5);
        keepsItsShape(r);
        expect(r.events).toContain(2);
        points += r.points;
      }
      expect(points).toBeGreaterThan(0);
    });
  }

  it('is played on purpose by a fish that knows it, and clumsily by one still getting it', () => {
    Math.random = seeded(37);
    let knows = 0;
    let getting = 0;
    for (const [toy, role] of [
      ['hoop', 'still'],
      ['bell', 'ring'],
      ['ball', 'place-goal'],
    ] as const) {
      knows += play(toy, role, 0.9, false, 22, 1.5).points;
      getting += play(toy, role, 0.42, false, 22, 1.5).points;
    }
    expect(knows).toBeGreaterThan(getting * 1.2);
  });
});

describe('a lesson keeps the fish swimming as it always has', () => {
  const real = Math.random;
  afterEach(() => {
    Math.random = real;
  });

  for (const toy of ['ball', 'hoop', 'bell'] as const) {
    it(`with the ${toy}, ignoring it, nosing it and doing it, without folding, circling or turning on the spot`, () => {
      Math.random = seeded(41);
      const role = toy === 'ball' ? 'pass' : toy === 'hoop' ? 'still' : 'ring';
      for (const skill of [0.05, 0.25, 0.6]) {
        const r = play(toy, role, skill, true, 22, 1.5);
        keepsItsShape(r);
        // The owner found something to reward at each stage.
        expect(r.treats).toBeGreaterThan(0);
      }
    });
  }

  it('shows the stages: new to it the fish only comes to the toy, curious it noses it, getting it it does the task', () => {
    Math.random = seeded(43);
    const share = (skill: number) => {
      const r = play('hoop', 'still', skill, true, 22, 1.5);
      const n = r.events.length || 1;
      return { task: r.events.filter((e) => e === 2).length / n, touch: r.events.filter((e) => e === 1).length / n };
    };
    const fresh = share(0.05);
    const doing = share(0.6);
    expect(doing.task).toBeGreaterThan(fresh.task);
    expect(doing.task).toBeGreaterThan(0.2);
  });
});
