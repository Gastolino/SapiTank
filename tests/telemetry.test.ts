import { describe, expect, it } from 'vitest';
import { REPERTOIRE, Telemetry, longestCycle, shuffledRepeatRate } from '../src/creature/telemetry';
import type { BehaviourId } from '../src/creature/brain';
import type { FishBody } from '../src/creature/body';

const AREA = { left: 0, right: 120, top: 0, bottom: 80 };

/** A stand-in for the body with only the fields the telemetry reads. */
const fakeBody = (x: number, y: number, speed: number, burst = 0, length = 40): FishBody =>
  ({ x, y, speed, burst, length }) as unknown as FishBody;

/** Plays a script of behaviours, each for a number of seconds, at 60 frames per second. */
const play = (t: Telemetry, script: [BehaviourId, number][], pos = (time: number) => ({ x: 20 + (time % 60), y: 30 }), start = 0): number => {
  let time = start;
  const dt = 1 / 60;
  for (const [id, seconds] of script) {
    const frames = Math.round(seconds * 60);
    for (let i = 0; i < frames; i++) {
      time += dt;
      const p = pos(time);
      t.frame(dt, time, id, fakeBody(p.x, p.y, 10, i % 90 < 20 ? 0.2 : 0), AREA, false);
    }
  }
  return time;
};

describe('behaviour telemetry', () => {
  it('measures time shares and switches', () => {
    const t = new Telemetry();
    t.reset(0);
    const script: [BehaviourId, number][] = [];
    for (let i = 0; i < 10; i++) script.push(['cruise', 10], ['rest', 10]);
    play(t, script);
    const s = t.stats();
    expect(s.shares[0].share).toBeCloseTo(0.5, 1);
    expect(s.switches).toBe(19);
    expect(s.switchesPerMin).toBeCloseTo(19 / (200 / 60), 0);
    expect(s.meanBout).toBeCloseTo(10, 0);
  });

  it('scores a two-behaviour loop as low variety and highly repetitive', () => {
    const t = new Telemetry();
    t.reset(0);
    const script: [BehaviourId, number][] = [];
    for (let i = 0; i < 10; i++) script.push(['cruise', 5], ['rest', 5]);
    play(t, script);
    const s = t.stats();
    expect(s.variety).toBeCloseTo(Math.log(2) / Math.log(REPERTOIRE.length), 2);
    expect(s.repeatRate).toBeGreaterThan(0.8);
  });

  it('scores a varied sequence as more varied and less repetitive', () => {
    const t = new Telemetry();
    t.reset(0);
    const order: BehaviourId[] = ['cruise', 'investigate', 'rest', 'forage', 'bubbles', 'cruise', 'surface', 'rest', 'investigate', 'hide', 'cruise', 'forage'];
    play(t, order.map((id, i) => [id, 4 + (i % 3)] as [BehaviourId, number]));
    const s = t.stats();
    expect(s.variety).toBeGreaterThan(0.5);
    expect(s.repeatRate).toBeLessThan(0.2);
  });

  it('counts bursts of tail beats and events', () => {
    const t = new Telemetry();
    t.reset(0);
    const end = play(t, [['cruise', 30]]);
    t.event('startled', end);
    t.event('ate', end);
    const s = t.stats();
    // The fake body bursts for 20 frames in every 90.
    expect(s.burstsPerMin).toBeCloseTo((30 * 60) / 90 * 2, -1);
    expect(s.events.startled).toBe(1);
    expect(s.events.ate).toBe(1);
  });

  it('maps where the fish spends its time', () => {
    const t = new Telemetry();
    t.reset(0);
    play(t, [['rest', 60]], () => ({ x: 5, y: 75 }));
    const s = t.stats();
    // All the time sits in the bottom-left cell.
    expect(s.heat[(s.rows - 1) * s.cols]).toBeCloseTo(1, 5);
    expect(s.spread).toBeCloseTo(1 / (s.rows * s.cols), 5);
    expect(s.stillShare).toBe(0);
  });

  it('restricts statistics to a recent window', () => {
    const t = new Telemetry();
    t.reset(0);
    const end = play(t, [['cruise', 120], ['rest', 60]]);
    const recent = t.stats(60);
    expect(recent.seconds).toBeCloseTo(60, 0);
    expect(recent.shares[0].id).toBe('rest');
    expect(recent.shares[0].share).toBeGreaterThan(0.95);
    expect(end).toBeGreaterThan(179);
  });
});

describe('loop detection', () => {
  it('finds a short cycle repeated back to back, and how many times', () => {
    const seq = ['rest', 'cruise', 'graze', 'cruise', 'graze', 'cruise', 'graze', 'cruise', 'graze', 'hide'];
    const c = longestCycle(seq);
    expect(c).not.toBeNull();
    expect(c!.pattern.length).toBe(2);
    expect(c!.times).toBe(4);
  });

  it('reports nothing for a sequence without back-to-back repeats', () => {
    expect(longestCycle(['rest', 'cruise', 'graze', 'hide', 'rest', 'explore', 'cruise', 'patrol'])).toBeNull();
  });

  it('gives a high chance baseline when only two behaviours alternate', () => {
    const seq: string[] = [];
    for (let i = 0; i < 30; i++) seq.push(i % 2 ? 'rest' : 'cruise');
    // With two behaviours and no repeats of one behaviour, every order is the same alternation.
    expect(shuffledRepeatRate(seq)).toBeGreaterThan(0.9);
  });

  it('gives a lower chance baseline when many behaviours are in use', () => {
    const ids = ['rest', 'cruise', 'graze', 'hide', 'explore', 'patrol', 'forage', 'investigate'];
    const seq: string[] = [];
    for (let i = 0; i < 40; i++) seq.push(ids[(i * 5) % ids.length]);
    expect(shuffledRepeatRate(seq)).toBeLessThan(0.6);
  });

  it('is repeatable, so two reports of the same record agree', () => {
    const seq = ['rest', 'cruise', 'graze', 'cruise', 'hide', 'rest', 'graze', 'cruise', 'rest', 'hide', 'cruise'];
    expect(shuffledRepeatRate(seq)).toBe(shuffledRepeatRate(seq));
  });
});

describe('window coverage', () => {
  it('reports the share of the window spent in darkness', () => {
    const t = new Telemetry();
    t.reset(0);
    const dt = 1 / 30;
    let time = 0;
    for (let i = 0; i < 30 * 120; i++) {
      time += dt;
      t.frame(dt, time, 'rest', fakeBody(40, 40, 0), AREA, i >= 30 * 30);
    }
    expect(t.stats().nightShare).toBeCloseTo(0.75, 1);
  });

  it('says when old acts have fallen out of the record', () => {
    const t = new Telemetry();
    t.reset(0);
    const script: [BehaviourId, number][] = [];
    for (let i = 0; i < 330; i++) script.push(['cruise', 1], ['rest', 1]);
    play(t, script);
    const s = t.stats();
    expect(s.clipped).toBe(true);
    // The kept acts cover the last 600 of 660, about 600 seconds.
    expect(s.seconds).toBeLessThan(t.observed);
    expect(s.seconds).toBeGreaterThan(550);
  });
});

