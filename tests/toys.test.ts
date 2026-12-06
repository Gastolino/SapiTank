import { describe, expect, it } from 'vitest';
import { makeGeom } from '../src/tank/geom';
import {
  BALL_MAX,
  CUE_WINDOW_S,
  ToyPlay,
  ballRadius,
  bellCued,
  goalScored,
  hoopPass,
  placeGoal,
  pushBall,
  stepBall,
  waterOf,
} from '../src/games/toys';
import type { BallState, HoopState } from '../src/games/toys';
import type { SnoutView } from '../src/games/types';
import type { GameParts } from '../src/world/types';

const g = makeGeom(225, 160, 22, 7);
const w = waterOf(g);

/** A seeded stand-in for random numbers, so the physics sees the same kicks every run. */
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

const snout = (x: number, y: number, vx = 0, vy = 0, z = 0): SnoutView => ({ x, y, vx, vy, heading: Math.atan2(vy, vx || 1), z, length: 60, half: 6 });

const play = (parts: GameParts, lesson = false, fishX = 40) =>
  new ToyPlay({ gameId: 1, title: 'TEST', parts, lesson, skill: 0.5, look: null, fishHalf: 6, fishX, fishY: 60 });

describe('the ball', () => {
  it('stays in the water whatever kicks it, and slows to rest where the water stops it', () => {
    const rnd = seeded(3);
    const b: BallState = { x: 100, y: 60, vx: 0, vy: 0, r: ballRadius(6) };
    for (let f = 0; f < 60 * 120; f++) {
      if (f % 90 === 0) {
        b.vx += (rnd() - 0.5) * 400;
        b.vy += (rnd() - 0.5) * 400;
      }
      stepBall(b, 1 / 60, w);
      expect(b.x - b.r).toBeGreaterThanOrEqual(w.left - 1e-9);
      expect(b.x + b.r).toBeLessThanOrEqual(w.right + 1e-9);
      expect(b.y - b.r).toBeGreaterThanOrEqual(w.top - 1e-9);
      expect(b.y + b.r).toBeLessThanOrEqual(w.floor + 1e-9);
      expect(Math.hypot(b.vx, b.vy)).toBeLessThanOrEqual(BALL_MAX + 1e-9);
    }
    // Left alone it drifts to a stop, as light as the water, and stays in the water.
    for (let f = 0; f < 60 * 30; f++) stepBall(b, 1 / 60, w);
    expect(Math.hypot(b.vx, b.vy)).toBeLessThan(0.5);
    const at = { x: b.x, y: b.y };
    for (let f = 0; f < 60 * 10; f++) stepBall(b, 1 / 60, w);
    expect(Math.hypot(b.x - at.x, b.y - at.y)).toBeLessThan(1);
    // Off the gravel it bounces back up, with less speed than it came with.
    const drop: BallState = { x: 100, y: w.floor - 10, vx: 0, vy: 30, r: 4 };
    for (let f = 0; f < 30; f++) stepBall(drop, 1 / 60, w);
    expect(drop.vy).toBeLessThan(0);
    expect(Math.abs(drop.vy)).toBeLessThan(30 * 0.6);
  });

  it('bounces off the glass with less speed than it came with', () => {
    const b: BallState = { x: w.right - 10, y: 60, vx: 40, vy: 0, r: 4 };
    for (let f = 0; f < 30; f++) stepBall(b, 1 / 60, w);
    expect(b.vx).toBeLessThan(0);
    expect(Math.abs(b.vx)).toBeLessThan(40 * 0.6);
  });

  it('is pushed by a snout that touches it, the way the snout moves', () => {
    const b: BallState = { x: 100, y: 60, vx: 0, vy: 0, r: 4 };
    expect(pushBall(b, { x: 80, y: 60, vx: 20, vy: 0 }, 3)).toBe(false);
    expect(pushBall(b, { x: 94, y: 60, vx: 20, vy: 0 }, 3)).toBe(true);
    expect(b.vx).toBeGreaterThan(20);
    expect(Math.abs(b.vy)).toBeLessThan(1e-6);
    // Out of the snout's way.
    expect(b.x - 94).toBeCloseTo(7, 6);
  });

  it('scores only when it rolls into the goal’s mouth under the crossbar, from the field', () => {
    const goal = placeGoal(w.right, 4, w);
    expect(goal.side).toBe(1);
    const low = w.floor - 4;
    const at = (x: number, y: number): BallState => ({ x, y, vx: 0, vy: 0, r: 4 });
    expect(goalScored(goal, w, { x: goal.x - 2, y: low }, at(goal.x + 1, low))).toBe(true);
    // Over the crossbar.
    expect(goalScored(goal, w, { x: goal.x - 2, y: w.floor - goal.h - 6 }, at(goal.x + 1, w.floor - goal.h - 6))).toBe(false);
    // Out of the net, the wrong way.
    expect(goalScored(goal, w, { x: goal.x + 1, y: low }, at(goal.x - 2, low))).toBe(false);
    // Short of the mouth.
    expect(goalScored(goal, w, { x: goal.x - 9, y: low }, at(goal.x - 3, low))).toBe(false);
    // A goal on the left faces the other way.
    const left = placeGoal(w.left, 4, w);
    expect(left.side).toBe(-1);
    expect(goalScored(left, w, { x: left.x + 2, y: low }, at(left.x - 1, low))).toBe(true);
  });

  it('is pushed into the goal by a fish coming from the side away from it, which scores and reports the task', () => {
    const game = play({ toy: 'ball', role: 'place-goal', end: 'time60' });
    game.update(1 / 60, g);
    const goal = game.goal!;
    const ball = game.ball!;
    // Put the ball on the gravel a little way out from the mouth, and sweep the snout through it, goalward.
    ball.x = goal.x - goal.side * 20;
    ball.y = w.floor - ball.r;
    let x = ball.x - goal.side * 14;
    const events: number[] = [];
    for (let f = 0; f < 60 * 4 && game.fishScore === 0; f++) {
      x += goal.side * 30 * (1 / 60);
      game.feel(snout(x, w.floor - ball.r - 1, goal.side * 30, 0));
      game.update(1 / 60, g);
      events.push(...game.drainEvents());
    }
    expect(game.fishScore).toBe(1);
    expect(events).toContain(0);
    expect(events).toContain(1);
    expect(events.filter((e) => e === 2).length).toBeGreaterThanOrEqual(1);
    // The ball comes back out in the field, away from the goal, and drifts down to the goal's height, under its crossbar.
    expect(Math.abs(game.ball!.x - game.goal!.x)).toBeGreaterThan(20);
    for (let f = 0; f < 60 * 6; f++) game.update(1 / 60, g);
    expect(game.ball!.y).toBeGreaterThan(w.floor - game.goal!.h);
    expect(game.ball!.y).toBeLessThan(w.floor - game.ball!.r);
  });

  it('takes the owner’s role: a pass goes to the fish, a kick in defence goes away from the goal and counts a save near it', () => {
    const pass = play({ toy: 'ball', role: 'pass', end: 'time30' });
    pass.update(1 / 60, g);
    pass.feel(snout(30, 50, 0, 0));
    const b = pass.ball!;
    expect(pass.tap(b.x + 30, b.y)).toBe(false);
    expect(pass.tap(b.x, b.y)).toBe(true);
    expect(Math.sign(b.vx)).toBe(Math.sign(30 - b.x));
    const def = play({ toy: 'ball', role: 'defend', end: 'points5' });
    def.update(1 / 60, g);
    const goal = def.goal!;
    def.ball!.x = goal.x - goal.side * 10;
    expect(def.tap(def.ball!.x, def.ball!.y)).toBe(true);
    expect(Math.sign(def.ball!.vx)).toBe(-goal.side);
    expect(def.score).toBe(1);
    expect(def.board().map((p) => p.label)).toEqual(['TIME', 'YOU', 'FISH']);
    expect(def.board()[1].value).toBe('1/5');
  });

  it('lets the owner move the goal only after a goal, never onto the ball', () => {
    const game = play({ toy: 'ball', role: 'place-goal', end: 'time30' });
    game.update(1 / 60, g);
    expect(game.tap(60, w.floor)).toBe(true);
    const goal = game.goal!;
    expect(game.tap(150, w.floor)).toBe(false);
    expect(game.goal).toBe(goal);
    expect(game.goal!.side).toBe(-1);
  });
});

describe('the hoop', () => {
  const h: HoopState = { x: 100, y: 60, r: 12, dir: 1 };
  it('counts a pass through the ring the right way, in the front layer', () => {
    expect(hoopPass(h, { x: 98, y: 60 }, { x: 101, y: 60 }, 0)).toBe(true);
    expect(hoopPass(h, { x: 98, y: 66 }, { x: 102, y: 70 }, 0)).toBe(true);
  });
  it('does not count a pass from the wrong side, outside the ring, or behind it', () => {
    expect(hoopPass(h, { x: 101, y: 60 }, { x: 98, y: 60 }, 0)).toBe(false);
    expect(hoopPass(h, { x: 98, y: 75 }, { x: 101, y: 75 }, 0)).toBe(false);
    expect(hoopPass(h, { x: 98, y: 47 }, { x: 101, y: 47 }, 0)).toBe(false);
    expect(hoopPass(h, { x: 98, y: 60 }, { x: 101, y: 60 }, 0.8)).toBe(false);
    // Moving along without crossing.
    expect(hoopPass(h, { x: 90, y: 60 }, { x: 99, y: 60 }, 0)).toBe(false);
    expect(hoopPass({ ...h, dir: -1 }, { x: 101, y: 60 }, { x: 98, y: 60 }, 0)).toBe(true);
  });

  it('scores laps in a game, and the owner moves it to face the fish', () => {
    const game = play({ toy: 'hoop', role: 'move', end: 'time30' }, false, 30);
    game.update(1 / 60, g);
    const hp = game.hoop!;
    expect(hp.dir).toBe(1);
    let x = hp.x - 30;
    for (let f = 0; f < 120; f++) {
      x += 0.5;
      game.feel(snout(x, hp.y, 30, 0));
      game.update(1 / 60, g);
    }
    expect(game.fishScore).toBe(1);
    expect(game.drainEvents()).toContain(2);
    // Back through the other way: no lap.
    for (let f = 0; f < 120; f++) {
      x -= 0.5;
      game.feel(snout(x, hp.y, -30, 0));
      game.update(1 / 60, g);
    }
    expect(game.fishScore).toBe(1);
    // Moved to the left of the fish, it faces it the other way.
    game.tap(20, 60);
    expect(game.hoop!.dir).toBe(-1);
    for (let f = 0; f < 240; f++) game.update(1 / 60, g);
    expect(game.hoop!.x).toBeGreaterThan(w.left);
    expect(game.board().map((p) => p.label)).toEqual(['TIME', 'HOOPS']);
  });
});

describe('the bell', () => {
  it(`must be touched within ${CUE_WINDOW_S} seconds of ringing`, () => {
    const b = { x: 100, y: 50, r: 5, cueAt: 10 };
    expect(bellCued(b, 9.9)).toBe(false);
    expect(bellCued(b, 10)).toBe(true);
    expect(bellCued(b, 10 + CUE_WINDOW_S)).toBe(true);
    expect(bellCued(b, 10 + CUE_WINDOW_S + 0.01)).toBe(false);
    expect(bellCued({ ...b, cueAt: null }, 11)).toBe(false);
  });

  const touchAfter = (wait: number) => {
    const game = play({ toy: 'bell', role: 'ring', end: 'time60' });
    game.update(1 / 60, g);
    const b = game.bell!;
    game.feel(snout(b.x - 30, b.y));
    expect(game.tap(b.x + 30, b.y)).toBe(false);
    expect(game.tap(b.x, b.y)).toBe(true);
    for (let f = 0; f < wait * 60; f++) game.update(1 / 60, g);
    game.feel(snout(b.x - b.r - 1, b.y, 10, 0));
    return { game, events: game.drainEvents() };
  };
  it('counts a touch in the window, and not one after it, which is only a touch', () => {
    const inTime = touchAfter(2);
    expect(inTime.game.fishScore).toBe(1);
    expect(inTime.events).toContain(2);
    const late = touchAfter(CUE_WINDOW_S + 1);
    expect(late.game.fishScore).toBe(0);
    expect(late.events).toContain(1);
    expect(late.events).not.toContain(2);
  });

  it('when moved, glides to where the owner tapped and rings when it gets there', () => {
    const game = play({ toy: 'bell', role: 'move', end: 'time30' });
    game.update(1 / 60, g);
    game.tap(40, 90);
    expect(game.task()!.cued).toBe(false);
    for (let f = 0; f < 60 * 5; f++) game.update(1 / 60, g);
    expect(game.bell!.x).toBeCloseTo(40, 3);
    expect(game.task()!.cued).toBe(true);
  });
});

describe('a lesson', () => {
  it('reports coming to the toy once a visit and each touch once, and keeps time for a lesson', () => {
    const lesson = play({ toy: 'bell', role: 'ring', end: 'time30' }, true);
    lesson.update(1 / 60, g);
    expect(lesson.timeLeft).toBeGreaterThan(80);
    const b = lesson.bell!;
    // Swimming past at a distance, away from it: nothing.
    lesson.feel(snout(b.x - 60, b.y, -20, 0));
    expect(lesson.drainEvents()).toEqual([]);
    // Coming to it, closer and closer: one visit.
    for (let x = b.x - 30; x < b.x - b.r - 6; x += 1) lesson.feel(snout(x, b.y, 20, 0));
    expect(lesson.drainEvents()).toEqual([0]);
    lesson.feel(snout(b.x - b.r - 1, b.y, 20, 0));
    lesson.feel(snout(b.x - b.r - 1, b.y, 20, 0));
    expect(lesson.drainEvents()).toEqual([1]);
    // A treat draws the fish back for a while.
    expect(lesson.task()!.pull).toBe(0);
    lesson.rewarded();
    expect(lesson.task()!.pull).toBeCloseTo(1, 6);
    lesson.stop();
    expect(lesson.over).toBe(true);
  });

  it('ends a game to points when either side reaches them', () => {
    const game = play({ toy: 'bell', role: 'ring', end: 'points5' });
    game.update(1 / 60, g);
    game.fishScore = 5;
    expect(game.over).toBe(true);
  });
});
