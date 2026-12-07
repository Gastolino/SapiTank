import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CORAL_LAST_STAGE,
  CORAL_SPEC,
  CORAL_START_PX,
  CORAL_TYPES,
  coralArt,
  coralBySeed,
  coralFromWords,
  coralHash,
  coralThumb,
  growCoral,
  inkIn,
  brainsForming,
  settleBrains,
  coralRows,
} from '../src/art/coral';
import type { CoralBitmap, CoralType } from '../src/art/coral';

/** A bitmap's rows and the first drawn row of each column, to compare with a kept art. */
const artOfBitmap = (b: CoralBitmap): { w: number; h: number; rows: string[]; top: number[] } => {
  const top: number[] = [];
  for (let x = 0; x < b.w; x++) {
    let y = 0;
    while (y < b.h && !b.px[y * b.w + x]) y++;
    top.push(y);
  }
  return { w: b.w, h: b.h, rows: coralRows(b), top };
};
import { advance, createWorld, placeStored, removeDecor, rollWant, settleWant } from '../src/world/world';
import { CORAL_FLOOR, CORAL_STAGE_DAYS, coralFloor, coralStageAt, coralStands, decorStage, stepCorals } from '../src/world/coral';
import { CORAL_OFFER, buyWish, devCoral, judge, priceFor, recordWish, wantOffer, wishFacts } from '../src/world/wishes';
import { migrate } from '../src/world/save';
import type { Decor, Snail, WishItem, WorldState } from '../src/world/types';
import { floorAt, leftAt, makeGeom, rightAt, surfaceAt } from '../src/tank/geom';
import type { TankGeom } from '../src/tank/geom';
import { CORAL_GLASS, rockShape, wishShape, wishTop } from '../src/tank/shapes';
import { CoralSides, STAND_MARGIN, STAND_STAGE, coralSlices, drawCoralArt, frontStands, sliceInk } from '../src/tank/coral';
import type { CoralSlice } from '../src/tank/coral';
import { TankScene, snailPlace } from '../src/tank/scene';
import { CLEAR, INK, PAPER, Raster } from '../src/render/raster';
import { buildWishPrompt } from '../src/mind/wish';
import { stubJudge } from '../src/mind/stub';
import { Creature } from '../src/creature/creature';
import { TANK_TIERS } from '../src/world/constants';

const START = Date.UTC(2026, 0, 1, 11);
const DAY = 86_400_000;

const hatched = (seed = 12): WorldState => {
  const s = createWorld(seed, START, 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.fish!.name = 'Pip';
  s.debug.wishesEarly = true;
  return s;
};

/** The tank as the page makes it on a screen of cssW by cssH CSS pixels, at a tier. */
const device = (cssW: number, cssH: number, dpr: number, short: number): TankGeom => {
  const cw = cssW * dpr;
  const ch = cssH * dpr;
  let ui = Math.max(1, Math.round(3.2 * dpr));
  while (ui > 1 && cw / ui < 124) ui -= 1;
  const scale = Math.max(1, Math.round(Math.min(cw, ch) / short));
  const bottom = Math.max(3, Math.ceil((25 * dpr) / ui)) - 3;
  return makeGeom(Math.ceil(cw / scale), Math.ceil(ch / scale), Math.ceil(((27 + bottom) * ui) / scale), Math.ceil(((18 + 2) * ui) / scale));
};
const SCREENS: [number, number, number][] = [
  [390, 844, 3],
  [360, 740, 2],
  [844, 390, 3],
  [1280, 800, 1],
  [1920, 1080, 1],
  [1440, 900, 2],
];
const GEOMS: TankGeom[] = [
  ...SCREENS.flatMap(([w, h, d]) => TANK_TIERS.map((t) => device(w, h, d, t.short))),
  makeGeom(130, 282, 27, 18),
  makeGeom(156, 338, 22, 7),
  makeGeom(225, 160, 22, 7),
  makeGeom(256, 160, 22, 7),
];

/** Pieces of a bitmap, 8-connected, and how many of them reach its floor row. */
const pieces = (b: CoralBitmap): { all: number; floating: number } => {
  const seen = new Uint8Array(b.w * b.h);
  let all = 0;
  let floating = 0;
  for (let i = 0; i < b.px.length; i++) {
    if (!b.px[i] || seen[i]) continue;
    all++;
    let floor = false;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % b.w;
      const y = (j - x) / b.w;
      if (y === b.h - 1) floor = true;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          const k = yy * b.w + xx;
          if (xx >= 0 && yy >= 0 && xx < b.w && yy < b.h && b.px[k] && !seen[k]) {
            seen[k] = 1;
            stack.push(k);
          }
        }
    }
    if (!floor) floating++;
  }
  return { all, floating };
};

/** A coral wished thing, as the world keeps it. */
const coralItem = (id: number, type: string, planted = START): WishItem => ({
  id,
  kind: 'decor',
  name: 'CORAL',
  sprite: ['.##.', '####', '.##.'],
  coral: { v: 1, type, planted },
  price: 8,
  asked: 'a coral',
  t: START,
  source: 'claude',
});

describe('coral grown from a seed', () => {
  /**
   * Golden hashes of each type at two sizes and three stages, seed 4242. The full-grown staghorn
   * (on its rock), brain, table, elkhorn, bubble, fan and sea pen are pixel for pixel the
   * prototype the owner chose (checked against it when it was ported); the brain's maze is the
   * original Gray-Scott, DA 0.25, DB 0.125, f 0.055, k 0.062, made fast but not changed.
   */
  const GOLDEN: [CoralType, number, number, number, string][] = [
    ['staghorn', 110, 100, 0, 'e291b919'],
    ['staghorn', 110, 100, 3, '67f47971'],
    ['staghorn', 110, 100, 7, '384a43fe'],
    ['staghorn', 60, 70, 7, 'a9f74ad7'],
    ['brain', 84, 46, 0, '2ccad09b'],
    ['brain', 84, 46, 3, 'cc98cbc1'],
    ['brain', 84, 46, 7, '0066f2f1'],
    ['brain', 50, 28, 7, 'ec5e6893'],
    ['table', 120, 60, 0, '5f2ba819'],
    ['table', 120, 60, 3, 'ff76df41'],
    ['table', 120, 60, 7, '274397aa'],
    ['table', 60, 30, 7, '5287eb4a'],
    ['elkhorn', 120, 70, 0, '170808b3'],
    ['elkhorn', 120, 70, 3, '094758f8'],
    ['elkhorn', 120, 70, 7, '6d1ffb12'],
    ['elkhorn', 60, 40, 7, 'c3a33cd4'],
    ['bubble', 84, 46, 0, '4b3cf689'],
    ['bubble', 84, 46, 3, '15979e20'],
    ['bubble', 84, 46, 7, '99efc3c3'],
    ['bubble', 50, 30, 7, 'a5e8ea46'],
    ['fan', 100, 100, 0, '57b88ad7'],
    ['fan', 100, 100, 3, '9969ccec'],
    ['fan', 100, 100, 7, '6e3cb031'],
    ['fan', 50, 60, 7, '2267da97'],
    ['seapen', 40, 100, 0, '62d0bea2'],
    ['seapen', 40, 100, 3, 'fb0640f4'],
    ['seapen', 40, 100, 7, '0cd8790a'],
    ['seapen', 20, 60, 7, '898b010b'],
  ];

  it('grows the same pixels from the same seed, every time', () => {
    for (const [type, W, H, stage, hash] of GOLDEN) expect(`${type} ${W}x${H} ${stage} ${coralHash(growCoral(type, 4242, W, H, stage))}`).toBe(`${type} ${W}x${H} ${stage} ${hash}`);
  });

  it('never draws on the page random numbers or the world’s', () => {
    const spy = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random');
    });
    try {
      for (const t of CORAL_TYPES) growCoral(t, 99, 60, 50, 4);
      const s = hatched();
      const rng = JSON.stringify(s.rng);
      devCoral(s, 'staghorn', 7);
      stepCorals(s);
      const g = makeGeom(225, 160, 22, 7);
      const d = s.decor[s.decor.length - 1];
      wishShape(g, d, s.wishes[s.wishes.length - 1]);
      frontStands(g, s);
      expect(JSON.stringify(s.rng)).toBe(rng);
    } finally {
      spy.mockRestore();
    }
  });

  it('stands every type on its floor row, with nothing floating, and a single piece where it grows as one', () => {
    for (const t of CORAL_TYPES)
      for (const seed of [3, 17, 4242, 90001])
        for (const [W, H] of [
          [70, 60],
          [150, 120],
        ])
          for (const stage of [0, 3, 7]) {
            const b = growCoral(t, seed, W, H, stage);
            expect(b.w).toBeLessThanOrEqual(W);
            expect(b.h).toBeLessThanOrEqual(H);
            let foot = 0;
            for (let x = 0; x < b.w; x++) if (b.px[(b.h - 1) * b.w + x]) foot++;
            expect(foot).toBeGreaterThan(0);
            const p = pieces(b);
            // A bubble coral is a heap of vesicles, some resting on others; everything else stands on the floor.
            if (t !== 'bubble') expect(`${t} ${seed} ${stage}: ${p.floating}`).toBe(`${t} ${seed} ${stage}: 0`);
            if (t === 'brain' || t === 'elkhorn' || t === 'fan' || t === 'seapen') expect(p.all).toBe(1);
          }
  });

  it('starts about as big as any wished decoration and grows to its full size by stages', () => {
    for (const t of CORAL_TYPES) {
      const sizes = Array.from({ length: CORAL_LAST_STAGE + 1 }, (_, st) => growCoral(t, 7, 150, 120, st));
      const first = Math.max(sizes[0].w, sizes[0].h);
      // A brain is never drawn lower than its maze reads, so it starts a little bigger; a staghorn starts as stubs on its whole rock.
      expect(first).toBeLessThanOrEqual(t === 'brain' ? 48 : t === 'staghorn' ? 0.62 * 150 + 2 : 40);
      if (t !== 'staghorn') expect(Math.min(sizes[0].w, sizes[0].h)).toBeLessThanOrEqual(CORAL_START_PX + 8);
      expect(sizes[0].h).toBeLessThanOrEqual(36);
      for (let st = 1; st <= CORAL_LAST_STAGE; st++) expect(sizes[st].h).toBeGreaterThanOrEqual(sizes[st - 1].h);
      expect(sizes[CORAL_LAST_STAGE].h).toBeGreaterThan(sizes[0].h);
    }
  });

  it('grows a branching coral by showing more of the same branches, so each stage is the start of the next', () => {
    for (const t of ['staghorn', 'elkhorn', 'fan'] as const)
      for (const seed of [5, 4242]) {
        const full = growCoral(t, seed, 120, 100, CORAL_LAST_STAGE, false, false);
        for (const st of [0, 2, 4, 6]) {
          const young = growCoral(t, seed, 120, 100, st, false, false);
          let kept = 0;
          let drawn = 0;
          for (let i = 0; i < young.px.length; i++)
            if (young.px[i] === 2) {
              drawn++;
              if (full.px[i]) kept++;
            }
          // A branch thickens as it carries more tips, and a young fan's rim joins nearer tips, so not every pixel stays; nearly all do.
          expect(kept / drawn).toBeGreaterThan(t === 'fan' ? 0.75 : 0.93);
        }
      }
  });

  it('grows the brain coral’s maze within a time the tank can afford, at its largest', () => {
    const t0 = performance.now();
    growCoral('brain', 11, CORAL_SPEC.brain.maxW, CORAL_SPEC.brain.maxH, CORAL_LAST_STAGE);
    // About 60 to 100 ms on a desktop; generous for a busy test machine.
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it('forms the brain coral’s maze a slice a frame, the same maze in the end, so no frame is held up', () => {
    const W = CORAL_SPEC.brain.maxW, H = CORAL_SPEC.brain.maxH;
    // The first asks each take a few milliseconds and give the dome as it stands, its outline whole from the first.
    const t0 = performance.now();
    const first = coralArt('brain', 11, W, H, CORAL_LAST_STAGE);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(60);
    expect(brainsForming()).toBe(1);
    const whole = artOfBitmap(growCoral('brain', 11, W, H, CORAL_LAST_STAGE));
    expect([first.w, first.h]).toEqual([whole.w, whole.h]);
    expect(Array.from(first.top)).toEqual(Array.from(whole.top));
    let frames = 1;
    while (brainsForming() > 0 && frames < 400) {
      coralArt('brain', 11, W, H, CORAL_LAST_STAGE);
      frames++;
    }
    expect(brainsForming()).toBe(0);
    expect(frames).toBeGreaterThan(1);
    // Settled, it is the one maze, kept from then on.
    const done = coralArt('brain', 11, W, H, CORAL_LAST_STAGE);
    expect(done.rows).toEqual(whole.rows);
    expect(coralArt('brain', 11, W, H, CORAL_LAST_STAGE)).toBe(done);
    // Finished in one go, for tools and tests, it is the same maze too.
    coralArt('brain', 12, W, H, 3);
    settleBrains();
    expect(brainsForming()).toBe(0);
    expect(coralArt('brain', 12, W, H, 3).rows).toEqual(artOfBitmap(growCoral('brain', 12, W, H, 3)).rows);
  });

  it('keeps what it grew, by type, seed, stage, size and part, and never grows it twice', () => {
    const a = coralArt('fan', 31, 70, 80, 5);
    expect(coralArt('fan', 31, 70, 80, 5)).toBe(a);
    expect(coralArt('fan', 31, 70, 80, 4)).not.toBe(a);
    expect(coralArt('staghorn', 31, 40, 80, 5, true)).not.toBe(coralArt('staghorn', 31, 40, 80, 5, false));
  });

  it('counts its drawn pixels in a box from its summed mask, as a count over the pixels would', () => {
    const a = coralArt('staghorn', 77, 90, 80, 7);
    for (const [x0, y0, x1, y1] of [
      [0, 0, a.w, a.h],
      [3, 5, 20, 31],
      [-10, -4, 12, 9],
      [a.w - 7, a.h - 9, a.w + 6, a.h + 3],
      [40, 40, 40, 60],
    ]) {
      let n = 0;
      for (let y = Math.max(0, y0); y < Math.min(a.h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(a.w, x1); x++) if (a.px[y * a.w + x]) n++;
      expect(inkIn(a, x0, y0, x1, y1)).toBe(n);
    }
  });
});

describe('the size of a coral in the tank', () => {
  it('is a share of its layer on every tank and screen, inside the glass with room for snails, on the floor and under the surface', () => {
    let n = 0;
    for (const g of GEOMS)
      for (const type of CORAL_TYPES)
        for (const z of CORAL_SPEC[type].back ? [1] : [0, 1])
          for (const fx of [0.08, 0.92]) {
            const item = coralItem(500 + n++, type);
            const d: Decor = { id: 9000, kind: 'wish', fx, seed: item.id, scale: 1, z, wishId: item.id };
            const sh = wishShape(g, d, item);
            expect(sh.coral).toBeDefined();
            const k = z;
            const room = Math.floor(rightAt(g, k)) - Math.ceil(leftAt(g, k)) - 2 * CORAL_GLASS;
            const depth = floorAt(g, k) - surfaceAt(g, k);
            expect(sh.x0).toBeGreaterThanOrEqual(Math.ceil(leftAt(g, k)) + CORAL_GLASS);
            expect(sh.x0 + sh.w).toBeLessThanOrEqual(Math.floor(rightAt(g, k)) - CORAL_GLASS);
            expect(sh.y0 + sh.h - 1).toBe(floorAt(g, k));
            // Below the surface, and the status bar over it, with the fish's headroom kept.
            expect(sh.y0).toBeGreaterThan(surfaceAt(g, k) + 0.15 * depth - 1);
            expect(sh.w).toBeLessThanOrEqual(CORAL_SPEC[type].fw * room + 1);
            expect(sh.h).toBeLessThanOrEqual(CORAL_SPEC[type].fh * depth + 1);
            expect(sh.w).toBeLessThanOrEqual(CORAL_SPEC[type].maxW);
            expect(sh.h).toBeLessThanOrEqual(CORAL_SPEC[type].maxH);
          }
  }, 120_000);

  it('grows with the tank, and past the cave', () => {
    const phone = TANK_TIERS.map((t) => device(390, 844, 3, t.short));
    const desk = TANK_TIERS.map((t) => device(1280, 800, 1, t.short));
    for (const gs of [phone, desk]) {
      const tall = gs.map((g) => wishShape(g, { id: 9001, kind: 'wish', fx: 0.6, seed: 800, scale: 1, z: 1, wishId: 800 }, coralItem(800, 'staghorn')));
      for (let i = 1; i < tall.length; i++) expect(tall[i].w * tall[i].h).toBeGreaterThanOrEqual(tall[i - 1].w * tall[i - 1].h * 0.98);
      // A full-grown colony is wider than the cave that tank brings.
      gs.forEach((g, i) => {
        const cave = rockShape(g, { id: 1, kind: 'cave', fx: 0.3, seed: 5, scale: 1.4, z: 1 });
        expect(tall[i].w).toBeGreaterThan(cave.W);
      });
    }
  });

  it('starts small the day it is planted and is full grown in three weeks', () => {
    const item = coralItem(5, 'table', START);
    expect(coralStageAt(item, START)).toBe(0);
    expect(coralStageAt(item, START + CORAL_STAGE_DAYS * DAY - 1)).toBe(0);
    expect(coralStageAt(item, START + CORAL_STAGE_DAYS * DAY)).toBe(1);
    expect(coralStageAt(item, START + 21 * DAY)).toBe(CORAL_LAST_STAGE);
    expect(coralStageAt(item, START + 400 * DAY)).toBe(CORAL_LAST_STAGE);
    const g = makeGeom(256, 160, 22, 7);
    const at = (stage: number) => wishShape(g, { id: 9002, kind: 'wish', fx: 0.5, seed: 5, scale: stage / CORAL_LAST_STAGE, z: 1, wishId: 5 }, item);
    expect(Math.max(at(0).w, at(0).h)).toBeLessThanOrEqual(CORAL_START_PX + 2);
    expect(at(7).w).toBeGreaterThan(at(0).w * 2.5);
  });
});

describe('a coral in the tank', () => {
  const g = makeGeom(256, 160, 22, 7);

  it('stands at the back when it is tall, may stand in front when it is low, and keeps a third of the floor open', () => {
    const s = hatched();
    s.pearls = 200;
    s.decor = s.decor.filter((d) => d.kind === 'cave');
    s.wishes.push(coralItem(901, 'staghorn', undefined as never), coralItem(902, 'brain'), coralItem(903, 'elkhorn'), coralItem(904, 'bubble'));
    delete s.wishes[0].coral!.planted;
    expect(buyWish(s, 901, 0.6, 0).ok).toBe(true);
    const stag = s.decor.find((d) => d.wishId === 901)!;
    expect(stag.z).toBe(1);
    // Planted now, so it starts at the first stage.
    expect(s.wishes[0].coral!.planted).toBe(s.simTime);
    expect(decorStage(stag)).toBe(0);
    expect(buyWish(s, 902, 0.3, 0).ok).toBe(true);
    expect(s.decor.find((d) => d.wishId === 902)!.z).toBe(0);
    // The back floor holds a colony; another big coral there would leave less than a third of it open.
    expect(coralFloor(s, 1) + CORAL_SPEC.elkhorn.foot).toBeGreaterThan(CORAL_FLOOR);
    const pearls = s.pearls;
    expect(buyWish(s, 903, 0.2, 1).ok).toBe(false);
    expect(s.pearls).toBe(pearls);
    expect(buyWish(s, 904, 0.8, 0).ok).toBe(false);
    // Taken out and placed again, it keeps its seed and the days it has grown, and stands at the back.
    removeDecor(s, stag.id);
    s.simTime += 7 * DAY;
    const i = s.stored.findIndex((x) => x.wishId === 901);
    expect(placeStored(s, i, 0.5, 0).ok).toBe(true);
    const again = s.decor.find((d) => d.wishId === 901)!;
    expect(again.z).toBe(1);
    expect(again.seed).toBe(901);
    expect(decorStage(again)).toBe(2);
  });

  it('grows while the owner is away, its stage read again each hour and on every load', () => {
    const s = hatched();
    const id = devCoral(s, 'fan', 0);
    const d = s.decor.find((x) => x.id === id)!;
    expect(decorStage(d)).toBe(0);
    advance(s, 7 * 86_400, { ownerPresent: false });
    expect(decorStage(d)).toBe(2);
    d.scale = 0;
    const m = migrate(JSON.parse(JSON.stringify(s)) as WorldState);
    expect(decorStage(m.decor.find((x) => x.id === id)!)).toBe(2);
  });

  it('is drawn with the dark rim of wished drawings, and at the back keeps its one-pixel lines whole through the haze', () => {
    const s = hatched();
    s.decor = [];
    s.plants = [];
    s.snails = [];
    s.mounds = [];
    const id = devCoral(s, 'fan', 7, 0.5, 1);
    const d = s.decor.find((x) => x.id === id)!;
    const sh = wishShape(g, d, s.wishes[s.wishes.length - 1]);
    const scene = new TankScene();
    const r = new Raster(g.w, g.h);
    scene.drawBackLayer(r, s, g);
    const a = sh.coral!;
    let lines = 0;
    let kept = 0;
    for (let q = 0; q < a.lines.length; q++) {
      const i = a.lines[q];
      lines++;
      if (r.get(sh.x0 + (i % a.w), sh.y0 + Math.floor(i / a.w)) === INK) kept++;
    }
    expect(lines).toBeGreaterThan(100);
    expect(kept).toBe(lines);
    // Its rim is dark wherever it lies on the raster.
    const rw = a.w + 2;
    for (let q = 0; q < a.rim.length; q += 7) {
      const i = a.rim[q];
      expect(r.get(sh.x0 + (i % rw) - 1, sh.y0 + Math.floor(i / rw) - 1)).toBe(PAPER);
    }
  });

  it('lets snails climb it and pass under its branches, never through the glass, and works out its top once', () => {
    const s = hatched();
    s.decor = [];
    for (const type of CORAL_TYPES)
      for (const gg of [makeGeom(130, 282, 27, 18), makeGeom(256, 160, 22, 7)]) {
        s.decor = [];
        s.wishes = [];
        const id = devCoral(s, type, 7, 0.5, CORAL_SPEC[type].back ? 1 : 0);
        const d = s.decor.find((x) => x.id === id)!;
        const item = s.wishes[s.wishes.length - 1];
        const sh = wishShape(gg, d, item);
        expect(wishTop(gg, d, sh)).toBe(wishTop(gg, d, wishShape(gg, d, item)));
        let over = 0;
        for (const z of [0, 1])
          for (let p = 0; p <= 1; p += 0.002) {
            const n: Snail = { id: 1, p, dir: 1, size: 1, food: 1, starving: 0, pauseUntil: 0, z, zTarget: z };
            const at = snailPlace(gg, n, s);
            expect(Number.isFinite(at.x) && Number.isFinite(at.y)).toBe(true);
            expect(at.x).toBeGreaterThanOrEqual(leftAt(gg, z) - 1e-9);
            expect(at.x).toBeLessThanOrEqual(rightAt(gg, z) + 1e-9);
            if (at.tx !== 0 && at.y < floorAt(gg, z) - 2 && at.x > sh.x0 && at.x < sh.x0 + sh.w) over++;
          }
        // It climbs what it can stand on, a rock or a dome; a fan's stem or a sea pen's stalk, thinner than a snail, and a heap of vesicles, it passes behind.
        if (['staghorn', 'elkhorn', 'brain'].includes(type)) expect(`${type} ${gg.w} ${over > 0}`).toBe(`${type} ${gg.w} true`);
      }
  });

  it('works out a snail’s place quickly with a full-grown colony in the biggest tank', () => {
    const s = hatched();
    const gg = device(1920, 1080, 1, 320);
    devCoral(s, 'staghorn', 7, 0.6, 1);
    devCoral(s, 'brain', 7, 0.3, 0);
    const n: Snail = { id: 1, p: 0.5, dir: 1, size: 1, food: 1, starving: 0, pauseUntil: 0, z: 1, zTarget: 1 };
    snailPlace(gg, n, s);
    const t0 = performance.now();
    for (let i = 0; i < 14 * 3; i++) snailPlace(gg, { ...n, p: 0.25 + i * 0.01 }, s);
    // Fourteen snails, three times a frame, well within a frame.
    expect(performance.now() - t0).toBeLessThan(40);
  });
});

describe('a colony’s stands in front of the fish', () => {
  const g = makeGeom(256, 160, 22, 7);

  it('grows one or two sparse stands at 0.2 to 0.35 deep once the colony is big enough, clear of the cave’s mouth, only for one colony', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const s = hatched(seed);
      const id = devCoral(s, 'staghorn', 7, 0.3 + (seed % 7) * 0.08, 1);
      const stands = frontStands(g, s);
      const cave = rockShape(g, s.decor.find((d) => d.kind === 'cave')!).hole!;
      const colony = wishShape(g, s.decor.find((d) => d.id === id)!, s.wishes[s.wishes.length - 1]);
      expect(stands.length).toBeLessThanOrEqual(2);
      // A phone's tall tank too: a stand stays lower than its colony there.
      const phone = device(390, 844, 3, 150);
      const tall = wishShape(phone, s.decor.find((d) => d.id === id)!, s.wishes[s.wishes.length - 1]);
      for (const sl of frontStands(phone, s)) expect(sl.art.h).toBeLessThanOrEqual(Math.ceil(0.75 * tall.h));
      for (const sl of stands) {
        expect(sl.art.h).toBeLessThanOrEqual(Math.ceil(0.75 * colony.h));
        expect(sl.k).toBeGreaterThanOrEqual(0.2);
        expect(sl.k).toBeLessThanOrEqual(0.35);
        expect(sl.decorId).toBe(id);
        expect(sl.y0 + sl.art.h - 1).toBe(Math.round(floorAt(g, sl.k)));
        expect(sl.x0).toBeGreaterThanOrEqual(Math.ceil(leftAt(g, sl.k)) + CORAL_GLASS);
        expect(sl.x0 + sl.art.w).toBeLessThanOrEqual(Math.floor(rightAt(g, sl.k)) - CORAL_GLASS);
        expect(sl.x0 + sl.art.w + 2 <= cave.x - cave.rx - 2 || sl.x0 - 2 >= cave.x + cave.rx + 2).toBe(true);
        // Sparse: most of its box is open water.
        expect(inkIn(sl.art, 0, 0, sl.art.w, sl.art.h) / (sl.art.w * sl.art.h)).toBeLessThan(0.35);
      }
      // A second colony has none of its own.
      const second = devCoral(s, 'staghorn', 7, 0.8, 1);
      expect(frontStands(g, s).every((sl) => sl.decorId === id)).toBe(true);
      expect(coralSlices(g, s, s.decor.find((d) => d.id === second)!)).toHaveLength(1);
    }
    const young = hatched();
    devCoral(young, 'staghorn', STAND_STAGE - 1, 0.6, 1);
    expect(frontStands(g, young)).toHaveLength(0);
    const brain = hatched();
    devCoral(brain, 'brain', 7, 0.6, 1);
    expect(frontStands(g, brain)).toHaveLength(0);
  });

  const stand = (): CoralSlice => {
    for (let seed = 1; ; seed++) {
      const s = hatched(seed);
      devCoral(s, 'staghorn', 7, 0.6, 1);
      const st = frontStands(g, s);
      if (st.length) return st[0];
    }
  };

  it('changes side only while the fish covers none of its drawn pixels, so it never jumps in front of the fish or behind it', () => {
    const sl = stand();
    const sides = new CoralSides();
    // Over the stand's ink: find a small box on a branch, and one in open water beside it.
    let onInk: { x0: number; y0: number; x1: number; y1: number } | null = null;
    for (let y = 0; y + 6 <= sl.art.h && !onInk; y += 2)
      for (let x = 0; x + 6 <= sl.art.w && !onInk; x += 2)
        if (inkIn(sl.art, x, y, x + 6, y + 6) > 0) onInk = { x0: sl.x0 + x, y0: sl.y0 + y, x1: sl.x0 + x + 6, y1: sl.y0 + y + 6 };
    const clear = { x0: sl.x0 - 40, y0: sl.y0, x1: sl.x0 - 30, y1: sl.y0 + 8 };
    expect(onInk).not.toBeNull();
    expect(sliceInk(sl, clear.x0, clear.y0, clear.x1, clear.y1)).toBe(0);
    sides.update([sl], 0, clear);
    expect(sides.isOver(sl.key)).toBe(false);
    // The fish swims deeper while it is over the stand: the stand stays behind it, however deep it goes.
    for (let z = 0; z <= 0.8; z += 0.02) {
      sides.update([sl], z, onInk);
      expect(sides.isOver(sl.key)).toBe(false);
    }
    // Clear of it, deeper than the stand by the margin, the stand comes in front.
    sides.update([sl], 0.8, clear);
    expect(sides.isOver(sl.key)).toBe(true);
    // Coming back over it, shallower, it stays in front until the fish is clear again.
    for (let z = 0.8; z >= 0; z -= 0.02) sides.update([sl], z, onInk);
    expect(sides.isOver(sl.key)).toBe(true);
    // Within the margin of the stand's depth it keeps its side, so a fish hovering there does not flicker it.
    sides.update([sl], sl.k + STAND_MARGIN * 0.5, clear);
    expect(sides.isOver(sl.key)).toBe(true);
    sides.update([sl], sl.k - STAND_MARGIN * 1.5, clear);
    expect(sides.isOver(sl.key)).toBe(false);
    sides.update([sl], sl.k + STAND_MARGIN * 0.5, clear);
    expect(sides.isOver(sl.key)).toBe(false);
  });

  it('is drawn again over the fish only where the fish is, with its dark rim', () => {
    const sl = stand();
    const r = new Raster(g.w, g.h);
    r.clear(PAPER);
    const fish = new Raster(g.w, g.h);
    fish.clear(CLEAR);
    // A fish all light across the middle of the stand.
    const y = sl.y0 + Math.floor(sl.art.h / 2);
    for (let yy = y; yy < y + 6; yy++) for (let x = sl.x0 - 10; x < sl.x0 + sl.art.w + 10; x++) fish.seti(x, yy, INK);
    r.drawHazed(fish, 0);
    drawCoralArt(r, sl.art, sl.x0, sl.y0, fish);
    // Where the stand's ink is, inside the fish, the stand shows; outside the fish nothing was drawn.
    let shown = 0;
    for (let yy = y; yy < y + 6; yy++)
      for (let x = sl.x0; x < sl.x0 + sl.art.w; x++) {
        const v = sl.art.px[(yy - sl.y0) * sl.art.w + (x - sl.x0)];
        if (v) {
          expect(r.get(x, yy)).toBe(v === 2 ? INK : PAPER);
          shown++;
        }
      }
    expect(shown).toBeGreaterThan(0);
    expect(r.get(sl.x0 + 1, sl.y0)).toBe(PAPER);
  });

  it('meets the fish only where it is drawn when the fish changes layer, not across its box, and not once it is drawn over the fish', () => {
    let s: WorldState | null = null;
    let sl: CoralSlice | null = null;
    for (let seed = 1; !sl; seed++) {
      s = hatched(seed);
      devCoral(s, 'staghorn', 7, 0.6, 1);
      sl = frontStands(g, s)[0] ?? null;
    }
    const w = s!;
    // Only the coral, so nothing else in front can be met.
    w.decor = w.decor.filter((d) => d.id === sl!.decorId);
    w.plants = [];
    w.egg = null;
    w.bottle!.fx = sl.x0 > g.w / 2 ? 0.05 : 0.95;
    const scene = new TankScene();
    const c = new Creature();
    c.sync(w, g, scene);
    const body = c.body!;
    const headAt = (x: number, y: number) =>
      body.joints.forEach((j, i) => {
        j.x = x + i * body.segLen;
        j.y = y;
      });
    headAt(0, 0);
    const b0 = c.drawnBox()!;
    const box = { w: b0.x1 - b0.x0, h: b0.y1 - b0.y0, dx: -b0.x0, dy: -b0.y0 };
    // The fish's box reaching two pixels into the stand's box at its left edge, where it is open water...
    let open: { x: number; y: number } | null = null;
    let ink: { x: number; y: number } | null = null;
    for (let y = sl.y0; y + box.h < sl.y0 + sl.art.h; y++) {
      const x = sl.x0 + 2 - box.w;
      if (!open && sliceInk(sl, x, y, x + box.w, y + box.h) === 0) open = { x, y };
      const xi = sl.x0 + Math.floor(sl.art.w / 2) - Math.floor(box.w / 2);
      if (!ink && sliceInk(sl, xi, y, xi + box.w, y + box.h) > 0) ink = { x: xi, y };
    }
    expect(open).not.toBeNull();
    expect(ink).not.toBeNull();
    headAt(open!.x + box.dx, open!.y + box.dy);
    const b = c.drawnBox()!;
    expect(b.x1 > sl.x0 && b.x0 < sl.x0 + sl.art.w && b.y1 > sl.y0 && b.y0 < sl.y0 + sl.art.h).toBe(true);
    expect(c.overlapsFront(w, g, scene)).toBe(false);
    // ...and over its branches, which it meets, unless the stand is already drawn over the fish.
    headAt(ink!.x + box.dx, ink!.y + box.dy);
    expect(c.overlapsFront(w, g, scene)).toBe(true);
    expect(c.overlapsFront(w, g, scene, (key) => key === sl!.key)).toBe(false);
  });
});

describe('saving a coral', () => {
  it('keeps its type and planting through a save, and a save from before coral loads as it was', () => {
    const s = hatched();
    const id = devCoral(s, 'elkhorn', 3, 0.4, 0);
    const before = JSON.parse(JSON.stringify(s)) as WorldState;
    const m = migrate(JSON.parse(JSON.stringify(s)) as WorldState);
    const item = m.wishes.find((w) => w.coral)!;
    expect(item.coral).toEqual(before.wishes.find((w) => w.coral)!.coral);
    // An elkhorn stands at the back, whatever layer the save had it in.
    expect(m.decor.find((d) => d.id === id)!.z).toBe(1);
    // A tank from before coral holds no coral after loading, and its wishes are as they were.
    const old = hatched(5);
    old.wishes.push({ id: 77, kind: 'decor', name: 'SKULL', sprite: ['#####', '#ooo#', '#####'], price: 9, asked: 'a skull', t: START, source: 'claude', sound: { preset: 'none' }, smart: null });
    const loaded = migrate(JSON.parse(JSON.stringify(old)) as WorldState);
    expect(JSON.stringify(loaded.wishes)).toBe(JSON.stringify(old.wishes));
    expect(JSON.stringify(loaded)).not.toContain('"coral"');
  });

  it('keeps a coral of a type it does not know, for a later build, and draws it from its sprite; drops one that is not a coral', () => {
    const s = hatched();
    const odd = coralItem(70, 'pillar');
    const v2 = { ...coralItem(71, 'staghorn'), coral: { v: 2, type: 'staghorn' } as never };
    const junk = { ...coralItem(72, 'brain'), coral: 'brain' as never };
    const late = { ...coralItem(73, 'brain'), coral: { v: 1, type: 'brain', planted: 'soon' } as never };
    s.wishes.push(odd, v2, junk, late);
    s.decor.push({ id: 80, kind: 'wish', fx: 0.5, seed: 70, scale: 1, z: 0, wishId: 70 });
    const m = migrate(JSON.parse(JSON.stringify(s)) as WorldState);
    expect(m.wishes.find((w) => w.id === 70)!.coral).toEqual({ v: 1, type: 'pillar', planted: START });
    expect(m.wishes.find((w) => w.id === 71)!.coral).toEqual({ v: 2, type: 'staghorn' });
    expect(m.wishes.find((w) => w.id === 72)!.coral).toBeUndefined();
    expect(m.wishes.find((w) => w.id === 73)!.coral).toEqual({ v: 1, type: 'brain' });
    const g = makeGeom(225, 160, 22, 7);
    const sh = wishShape(g, m.decor.find((d) => d.id === 80)!, m.wishes.find((w) => w.id === 70)!);
    expect(sh.coral).toBeUndefined();
    expect(sh.rows).toEqual(odd.sprite);
  });
});

describe('the fish wanting a coral', () => {
  it('rolls a coral after the kinds it always rolled, under its own hash, so their rolls are as they were', () => {
    const hashUnit = (text: string): number => {
      let h = 2166136261;
      for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
      return (h >>> 0) / 4294967296;
    };
    let corals = 0;
    let others = 0;
    for (const seed of [1, 2, 3]) {
      const s = hatched(seed);
      Object.assign(s.fish!.traits, { greed: 0.9, boldness: 0.1, curiosity: 0.9, playfulness: 0.9 });
      s.ledger.startlesToday = 3;
      for (let hour = 0; hour < 3000; hour++) {
        // The roll as it was before coral: the four kinds in order, each against its drive.
        const drives = { food: s.fish!.traits.greed, decor: (1 - s.fish!.traits.boldness) * 1, game: 0, thing: s.fish!.traits.curiosity };
        s.ledger.gamesToday = 1;
        s.ledger.treatDay = undefined;
        s.ledger.lastDecorAt = undefined;
        let old: string | null = null;
        for (const kind of ['food', 'decor', 'game', 'thing'] as const)
          if (hashUnit(`${s.fish!.genes.seed}|want|${hour}|${kind}`) < 0.03 * drives[kind]) {
            old = kind;
            break;
          }
        const w = rollWant(s, hour);
        if (old) {
          expect(w?.kind).toBe(old);
          expect(w?.what).toBeUndefined();
          others++;
        } else if (w) {
          expect(w).toMatchObject({ kind: 'decor', what: 'coral' });
          corals++;
        }
      }
    }
    expect(others).toBeGreaterThan(100);
    expect(corals).toBeGreaterThan(10);
  });

  it('wants no coral while one stands, and is met by a coral standing, not by a home', () => {
    const s = hatched();
    s.pearls = 100;
    s.want = { kind: 'decor', what: 'coral', since: s.simTime };
    s.wishes.push({ id: 702, kind: 'decor', name: 'SKULL', sprite: ['#####', '#ooo#', '#ooo#', '#ooo#', '#####'], price: 10, asked: 'a skull', t: 0, source: 'claude' });
    expect(buyWish(s, 702, 0.5, 0).ok).toBe(true);
    expect(s.want).not.toBeNull();
    expect(wantOffer(s, 'decor')).toBe(CORAL_OFFER);
    // The owner offers nothing and the fish takes a coral: the want is met only once it stands.
    const res = recordWish(s, CORAL_OFFER, { understood: true, safe: true, kind: 'decor', take: true, name: 'CORAL', art: 'coral', coral: 'table' }, 'claude');
    expect(res.answer).toBe('yes');
    expect(res.item!.wanted).toBe(true);
    // Taken, the want is put by until the coral stands; a coral on the page is one to place, not to offer again.
    s.want = { kind: 'decor', what: 'coral', since: s.simTime };
    expect(wantOffer(s, 'decor')).toBeNull();
    expect(buyWish(s, res.item!.id, 0.7, 1).ok).toBe(true);
    expect(s.want).toBeNull();
    expect(coralStands(s)).toBe(true);
    for (let h = 0; h < 2000; h++) expect(rollWant(s, h)?.what).toBeUndefined();
    s.want = { kind: 'decor', what: 'coral', since: s.simTime };
    settleWant(s);
    expect(s.want).toBeNull();
  });
});

describe('asking Claude for a coral', () => {
  it('asks for one more answer, the coral’s type from a fixed list, with no number and no name', () => {
    const s = hatched();
    s.want = { kind: 'decor', what: 'coral', since: s.simTime };
    const prompt = buildWishPrompt({ words: 'a coral', page: 'decor', fish: wishFacts(s), owned: ['HOT DOG'], wanted: 'decor', wantedCoral: true });
    expect(prompt).not.toMatch(/\d\.\d/);
    expect(prompt).not.toContain('Pip');
    expect(prompt.length).toBeLessThan(20_000);
    expect(prompt).toContain('wants a coral to shelter in');
    expect(prompt).toContain('- coral: only for a decor that is a coral');
    for (const t of CORAL_TYPES) expect(prompt).toContain(`"${t}"`);
    expect(prompt.split('\n').filter((l) => l.startsWith('OFFER: '))).toHaveLength(1);
  });

  it('keeps the type only as code checks it, and falls back to the offer’s words', () => {
    const base = { understood: true, safe: true, kind: 'decor', take: true, name: 'CORAL', art: 'coral' };
    const coral = (raw: unknown, offer = 'a coral') => {
      const j = judge({ ...base, coral: raw }, offer);
      return j.ok ? j.j.coral ?? null : 'unclear';
    };
    expect(coral('brain')).toBe('brain');
    expect(coral(' Staghorn ')).toBe('staghorn');
    expect(coral('none', 'a staghorn coral')).toBeNull();
    expect(coral('kelp', 'a brain coral')).toBe('brain');
    expect(coral(undefined, 'a gorgonian')).toBe('fan');
    expect(coral(undefined, 'a coral')).toBe('any');
    expect(coral(undefined, 'a rock')).toBe('any');
    expect(coral(42, 'a sea pen')).toBe('seapen');
    // Only a decoration is a coral.
    const food = judge({ ...base, kind: 'food', coral: 'brain' }, 'a brain coral');
    expect(food.ok && food.j.coral).toBeFalsy();
  });

  it('reads the offer’s words: staghorn, branch or antler; brain; table or plate; elkhorn; bubble; fan or gorgonian; pen or feather; plain coral to any', () => {
    const cases: [string, string | null][] = [
      ['a staghorn', 'staghorn'],
      ['branching coral', 'staghorn'],
      ['an antler coral', 'staghorn'],
      ['a brain coral', 'brain'],
      ['table coral please', 'table'],
      ['a plate coral', 'table'],
      ['an elkhorn', 'elkhorn'],
      ['bubble coral', 'bubble'],
      ['a sea fan', 'fan'],
      ['a gorgonian', 'fan'],
      ['a sea pen', 'seapen'],
      ['a feather coral', 'seapen'],
      ['a coral', 'any'],
      ['some corals', 'any'],
      ['a table', null],
      ['a bubble', null],
      ['a brain', null],
      ['a hot dog', null],
    ];
    for (const [words, type] of cases) expect(`${words}: ${coralFromWords(words)}`).toBe(`${words}: ${type}`);
  });

  it('keeps a coral the fish takes as its type and the day it is placed, its sprite the coral small, and prices it as a decoration', () => {
    const s = hatched();
    const res = recordWish(s, 'a coral', { understood: true, safe: true, kind: 'decor', take: true, name: 'CORAL', art: 'coral' }, 'claude');
    expect(res.answer).toBe('yes');
    const item = res.item!;
    expect(item.coral).toEqual({ v: 1, type: coralBySeed(item.id) });
    expect(item.drawing).toBeUndefined();
    expect(item.sprite).toEqual(coralThumb(item.coral!.type as CoralType, item.id, 28));
    expect(item.price).toBe(priceFor('decor', item.sprite));
    expect(item.price).toBeGreaterThanOrEqual(3);
    expect(item.price).toBeLessThanOrEqual(24);
  });

  it('has the stand-in answer with the same words', () => {
    const ask = (words: string) =>
      stubJudge(buildWishPrompt({ words, page: 'decor', fish: { stage: 'adult', temperament: ['shy'], now: [], today: 'it has taken nothing new today' }, owned: [], wanted: null })) as Record<string, unknown>;
    expect(ask('a staghorn coral')).toMatchObject({ understood: true, kind: 'decor', art: 'coral', coral: 'staghorn' });
    expect(ask('a sea fan')).toMatchObject({ kind: 'decor', coral: 'fan' });
    expect(ask('a coral').coral).toBeUndefined();
    expect(ask('a castle').coral).toBe('none');
  });
});

describe('frame time', () => {
  let t: ReturnType<typeof vi.spyOn> | null = null;
  beforeEach(() => {
    t = null;
  });
  afterEach(() => t?.mockRestore());

  it('draws a tank with a full-grown colony quickly once the coral is grown', () => {
    const s = hatched();
    const g = device(1920, 1080, 1, 320);
    devCoral(s, 'staghorn', 7, 0.6, 1);
    devCoral(s, 'table', 7, 0.25, 1);
    const scene = new TankScene();
    const r = new Raster(g.w, g.h);
    scene.drawBackLayer(r, s, g);
    scene.drawFrontLayer(r, s, g);
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) {
      scene.drawBackLayer(r, s, g);
      scene.drawFrontLayer(r, s, g);
    }
    expect((performance.now() - t0) / 10).toBeLessThan(40);
  });
});
