import { afterEach, describe, expect, it } from 'vitest';
import { advance, createWorld, dropFood } from '../src/world/world';
import { makeGeom } from '../src/tank/geom';
import { TankScene } from '../src/tank/scene';
import { Creature } from '../src/creature/creature';
import { FishBody, JOINTS, MID_PIVOT } from '../src/creature/body';
import { maxHalfWidth } from '../src/creature/fishRender';
import { bottleShape } from '../src/tank/bottle';
import { bottleOf, fishReads, fishWrites, moveBottle, ownerWrite, setOutbox } from '../src/world/bottle';
import { angleDiff } from '../src/util/math';
import type { WorldState } from '../src/world/types';
import { SAVE_KEY, save } from '../src/world/save';
import { MindLink } from '../src/mind/link';
import { BottleTalk } from '../src/mind/bottleTalk';
import { buildReport, reportToShortText, reportToText } from '../src/dev/report';

/** A seeded stand-in for Math.random, so a run of motion is the same every time. */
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

/** The most the spine turns from the way the snout points, along the body (as the motion tests measure it). */
const foldOf = (b: FishBody): number => {
  let f = 0;
  for (let i = 1; i < JOINTS; i++) f = Math.max(f, Math.abs(angleDiff(Math.atan2(b.joints[i - 1].y - b.joints[i].y, b.joints[i - 1].x - b.joints[i].x), b.heading)));
  return f;
};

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
  /** Steps a frame; the fish's nosing of the bottle is handled as the page handles it. */
  const tick = (): 'read' | 'write' | undefined => {
    c.sync(s, g, scene);
    const out = c.update(1 / 60, s, g, scene, null, null, 1);
    scene.update(1 / 60, s, g);
    if (frame++ % 60 === 0) advance(s, 1, { ownerPresent: true });
    if (out.bottle === 'read') fishReads(s);
    if (out.bottle === 'write') fishWrites(s);
    return out.bottle;
  };
  return { s, g, scene, c, tick };
};

/** Runs a visit to the bottle and measures it. */
const visit = (s: WorldState, c: Creature, tick: () => 'read' | 'write' | undefined, g: ReturnType<typeof makeGeom>, seconds = 60) => {
  const sh = bottleShape(g, bottleOf(s));
  const folds: number[] = [];
  let acc = 0;
  let last: number | null = null;
  let circles = 0;
  let pastVertical = 0;
  let flips = c.body!.flips;
  let inPlace = 0;
  let from: { x: number; y: number } | null = null;
  let was = false;
  let acted: { x: number; y: number; facing: number; pitch: number; z: number; W: number; bottom: number } | null = null;
  let frames = 0;
  for (let f = 0; f < seconds * 60 && !acted; f++) {
    const act = tick();
    const b = c.body!;
    frames++;
    if (!b.flipping) folds.push(foldOf(b));
    if (b.flips !== flips || b.flipping) {
      flips = b.flips;
      acc = 0;
      last = b.heading;
    }
    if (last !== null) {
      acc += angleDiff(b.heading, last);
      if (Math.abs(acc) >= Math.PI * 2) circles++;
    }
    last = b.heading;
    const pitch = Math.atan2(Math.sin(b.heading), Math.abs(Math.cos(b.heading)));
    if (Math.abs(pitch) > 1.21 && !b.flipping) pastVertical++;
    const mid = { x: b.joints[MID_PIVOT].x, y: b.joints[MID_PIVOT].y };
    if (b.flipping && !was && from && Math.hypot(mid.x - from.x, mid.y - from.y) < 0.5 * b.length) inPlace++;
    if (!b.flipping && was) from = mid;
    was = b.flipping;
    if (act) acted = { x: b.x, y: b.y, facing: b.facing, pitch, z: b.z, W: maxHalfWidth(b.length, s.fish!.stage), bottom: g.gravelY - 1 - 0.4 * maxHalfWidth(b.length, s.fish!.stage) };
  }
  return { sh, folds, circles, pastVertical, inPlace, acted, seconds: frames / 60 };
};

describe('the fish at the message bottle', () => {
  const real = Math.random;
  afterEach(() => {
    Math.random = real;
  });

  it('swims to the bottle and noses its mouth from the side, within the fold limits, from wherever it is, at every stage', () => {
    Math.random = seeded(29);
    const pooled: number[] = [];
    let visits = 0;
    let turns = 0;
    let minutes = 0;
    for (const growth of [1, 9, 22, 45])
      for (const fx of [0.15, 0.6, 0.78])
        for (const wait of [3, 17, 41]) {
          const { s, g, scene, c, tick } = tank(11, 10, growth);
          // The bottle at the left with its mouth to the right, or right of the middle with its mouth to the left.
          moveBottle(s, fx);
          // The fish goes about its business for a while first, so it sets off from wherever it happens to be.
          for (let i = 0; i < wait * 60; i++) tick();
          ownerWrite(s, 'hello');
          const br = c.brain as unknown as { force: (id: string, why: string, body: FishBody, sn: unknown) => void; lastCheck: number };
          br.force('bottle', 'done', c.body!, c.senses(s, g, scene, null, null));
          br.lastCheck = 1e9;
          const m = visit(s, c, tick, g, 40);
          const what = `growth ${growth}, bottle at ${fx}, after ${wait}s`;
          expect(m.acted, what).not.toBeNull();
          visits++;
          // The message is gone from the world the moment it is read.
          expect(bottleOf(s).message).toBeNull();
          const a = m.acted!;
          // Its snout at the cork, facing it, in the front layer, level: it came in from the side.
          expect(Math.hypot(a.x - (m.sh.mouth.x + m.sh.dir * (1.5 + 0.12 * a.W)), a.y - Math.min(m.sh.mouth.y, a.bottom)), what).toBeLessThan(3 + 0.3 * a.W);
          expect(a.facing, what).toBe(-m.sh.dir);
          expect(a.z, what).toBeLessThan(0.3);
          expect(Math.abs(a.pitch), what).toBeLessThan(0.35);
          // No circling, never past the vertical, no turning back and forth on the spot.
          expect(m.circles, what).toBe(0);
          expect(m.pastVertical, what).toBe(0);
          expect(m.inPlace, what).toBeLessThanOrEqual(2);
          turns += m.inPlace;
          minutes += m.seconds / 60;
          pooled.push(...m.folds);
        }
    expect(visits).toBe(36);
    // No more turns on the spot than ordinary swimming makes, about one a minute; a behemoth in a small tank needs a few.
    expect(turns / minutes).toBeLessThan(2.5);
    // Never folded as far as the other motion checks allow (150 degrees), and past a right angle less often
    // than ordinary swimming does, which measures 3 to 6 per cent of frames for these fish.
    expect(Math.max(...pooled)).toBeLessThan((5 * Math.PI) / 6);
    expect(pooled.filter((f) => f > Math.PI / 2).length / pooled.length).toBeLessThan(0.03);
  });

  it('goes to read by itself once it notices, and comes back to put in what it wrote', () => {
    Math.random = seeded(31);
    const { s, tick } = tank(23, 11, 22);
    for (let i = 0; i < 120; i++) tick();
    ownerWrite(s, 'hello');
    let read = -1;
    for (let f = 0; f < 120 * 60 && read < 0; f++) if (tick() === 'read') read = f / 60;
    expect(read).toBeGreaterThan(3);
    expect(read).toBeLessThan(120);
    // What it wrote goes in when it is ready, by its own trip back.
    setOutbox(s, { text: 'HI' }, 50_000);
    let wrote = -1;
    for (let f = 0; f < 180 * 60 && wrote < 0; f++) if (tick() === 'write') wrote = f / 60;
    expect(wrote).toBeGreaterThan(45);
    expect(bottleOf(s).message).toMatchObject({ from: 'fish', text: 'HI' });
  });

  it('waits while it eats, and while it sleeps at night', () => {
    Math.random = seeded(37);
    const fed = tank(23, 11, 22);
    for (let i = 0; i < 60; i++) fed.tick();
    ownerWrite(fed.s, 'hello');
    for (let k = 0; k < 6; k++) dropFood(fed.s, 0.2 + 0.1 * k);
    let readWhileFood = 0;
    for (let f = 0; f < 40 * 60; f++) if (fed.tick() === 'read' && fed.s.pellets.length) readWhileFood++;
    expect(readWhileFood).toBe(0);

    const night = tank(23, 23, 22);
    for (let i = 0; i < 60; i++) night.tick();
    const br = night.c.brain as unknown as { force: (id: string, why: string, body: FishBody, sn: unknown) => void; lastCheck: number };
    br.force('rest', 'done', night.c.body!, night.c.senses(night.s, night.g, night.scene, null, null));
    ownerWrite(night.s, 'hello');
    let readAsleep = 0;
    for (let f = 0; f < 60 * 60; f++) if (night.tick() === 'read' && night.c.brain.current === 'rest') readAsleep++;
    expect(readAsleep).toBe(0);
  });

  it('does not go to read while its mind is busy, and goes once it is free', () => {
    Math.random = seeded(41);
    const { s, c, tick } = tank(23, 11, 22);
    for (let i = 0; i < 60; i++) tick();
    c.bottleOpen = false;
    ownerWrite(s, 'hello');
    let read = 0;
    for (let f = 0; f < 60 * 60; f++) if (tick() === 'read') read++;
    expect(read).toBe(0);
    c.bottleOpen = true;
    for (let f = 0; f < 120 * 60 && !read; f++) if (tick() === 'read') read++;
    expect(read).toBe(1);
  });
});

describe('the owner’s words, once the fish has read them', () => {
  const real = Math.random;
  afterEach(() => {
    Math.random = real;
  });

  it('are kept nowhere: not in the world, its save, its event log, the telemetry, the report or the mind’s link', async () => {
    Math.random = seeded(43);
    const MARK = 'MARKER-NOWHERE-5813';
    const { s, g, scene, c } = tank(23, 11, 22);
    s.fish!.mind = 10;
    for (let i = 0; i < 60; i++) {
      c.sync(s, g, scene);
      c.update(1 / 60, s, g, scene, null, null, 1);
    }
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    } as Storage;
    ownerWrite(s, `${MARK} hello little fish`);
    // While it waits unread, the save holds it, and only the save.
    save(storage, s);
    expect(store.get(SAVE_KEY)).toContain(MARK);
    const asked: string[] = [];
    const link = new MindLink({ use: async () => ({ json: async (input: string) => (asked.push(input), { thought: 'hm', kind: 'kind', joke: false, reply: 'HELLO' }) }) });
    await link.ready;
    const talk = new BottleTalk(link, () => 0, () => 0.5);
    const br = c.brain as unknown as { force: (id: string, why: string, body: FishBody, sn: unknown) => void; lastCheck: number };
    br.force('bottle', 'done', c.body!, c.senses(s, g, scene, null, null));
    br.lastCheck = 1e9;
    let pending: Promise<void> | null = null;
    for (let f = 0; f < 60 * 60 && !pending; f++) {
      c.sync(s, g, scene);
      const out = c.update(1 / 60, s, g, scene, null, null, 1);
      scene.update(1 / 60, s, g);
      if (f % 60 === 0) advance(s, 1, { ownerPresent: true });
      if (out.bottle) pending = talk.fishAt(s, out.bottle);
    }
    expect(pending).not.toBeNull();
    // As the page does, the save follows the read at once.
    save(storage, s);
    await pending;
    expect(asked.some((q) => q.includes(MARK))).toBe(true);
    const report = buildReport({ world: s, brain: c.brain, body: c.body, telemetry: c.telemetry, flags: [], build: 't', realNow: 0, speed: 1, fps: 60, windowSec: 600 });
    const places: Record<string, string> = {
      world: JSON.stringify(s),
      save: store.get(SAVE_KEY) ?? '',
      events: JSON.stringify(s.events),
      careLog: JSON.stringify(s.careLog),
      telemetry: JSON.stringify(c.telemetry),
      brain: JSON.stringify(c.brain),
      report: reportToText(report, [], s),
      short: reportToShortText(report, []),
      talk: JSON.stringify(talk),
      link: JSON.stringify(link),
    };
    for (const [where, text] of Object.entries(places)) expect(text, where).not.toContain(MARK);
    expect(bottleOf(s).outbox?.text).toBe('HELLO');
  });
});
