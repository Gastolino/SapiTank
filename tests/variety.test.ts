import { describe, expect, it } from 'vitest';
import { genomeOf, inheritGenome, rollGenome } from '../src/world/genome';
import type { Genome } from '../src/world/genome';
import { TRAIT_DRIFT_REACH, addToChannel, advance, conditionOf, createWorld, driftTraits, formFrom, killFish, recordTap } from '../src/world/world';
import type { CareProfile, WorldState } from '../src/world/types';
import { FishBody } from '../src/creature/body';
import { drawFish } from '../src/creature/fishRender';
import type { FishLook } from '../src/creature/fishRender';
import { CLEAR, Raster } from '../src/render/raster';
import { lengthFor } from '../src/world/biology';
import { CORPSE_MINUTES } from '../src/world/constants';
import type { Stage } from '../src/world/constants';
import { migrate } from '../src/world/save';

describe('the genome a fish is born with', () => {
  it('comes from the egg’s seed, the same every time, and differs from fish to fish', () => {
    expect(rollGenome(4242)).toEqual(rollGenome(4242));
    const looks = new Set(Array.from({ length: 50 }, (_, i) => JSON.stringify(rollGenome(1000 + i * 7919))));
    expect(looks.size).toBe(50);
    // An egg that carries a genome of its own keeps it.
    const own: Genome = { ...rollGenome(1), tail: 'veil' };
    expect(genomeOf({ seed: 1, genome: own }).tail).toBe('veil');
    expect(genomeOf({ seed: 1 })).toEqual(rollGenome(1));
  });

  it('gives common, wild shapes often and fancy ones seldom, within their ranges', () => {
    const tails: Record<string, number> = {};
    for (let i = 0; i < 4000; i++) {
      const g = rollGenome(i * 2654435761);
      tails[g.tail] = (tails[g.tail] ?? 0) + 1;
      expect(g.depth).toBeGreaterThanOrEqual(0.75);
      expect(g.depth).toBeLessThanOrEqual(1.45);
      for (const v of [g.back, g.belly]) expect(v >= 0 && v <= 1).toBe(true);
      expect(g.deepest >= 0.25 && g.deepest <= 0.5).toBe(true);
    }
    const share = (...k: string[]) => k.reduce((a, t) => a + (tails[t] ?? 0), 0) / 4000;
    expect(share('round', 'square', 'forked')).toBeGreaterThan(0.58);
    expect(share('lyre', 'sword', 'veil')).toBeGreaterThan(0.1);
    expect(share('lyre', 'sword', 'veil')).toBeLessThan(0.2);
  });

  it('costs the world nothing: a new tank is the same as before', () => {
    const a = createWorld(77, Date.UTC(2026, 0, 1), 0);
    rollGenome(a.egg!.genes.seed);
    const b = createWorld(77, Date.UTC(2026, 0, 1), 0);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(a.egg!.genes.genome).toBeUndefined();
  });
});

describe('care shapes the adult by how much of each kind it had', () => {
  const care = (over: Partial<CareProfile>): CareProfile => ({ presence: 0, teach: 0, kind: 0, steps: 0, play: 0, outdoors: 0, music: 0, comfort: 0, neglect: 0, ...over });
  const hours = 100;
  it('marks a fish by each kind of care it was given, and by neglect, without one averaging out the others', () => {
    // Kept fed in a bare tank, it grows up plain; a comfortable, planted tank gives it camouflage blotches.
    const plain = formFrom(care({ comfort: 0.2 * 0.25 * hours }), hours);
    expect(plain.blotches).toBe(0);
    expect(formFrom(care({ comfort: 0.2 * 0.6 * hours }), hours).blotches).toBe(1);
    expect(plain.scars).toBe(0);
    expect(plain.finScale).toBe(1);
    // Given music and walks and play together, it shows all three, each in full.
    const doted = formFrom(care({ music: 0.1 * 0.6 * hours, steps: 0.15 * 0.6 * hours, outdoors: 0.1 * 0.6 * hours, play: 0.1 * 0.6 * hours, presence: 0.2 * 0.6 * hours, teach: 0.2 * 0.6 * hours, kind: 0.15 * 0.6 * hours }), hours);
    expect(doted.finScale).toBeCloseTo(2.2, 6);
    expect(doted.tailScale).toBeCloseTo(2, 6);
    expect(doted.barbels).toBeCloseTo(1, 6);
    expect(doted.eyeScale).toBeCloseTo(1.8, 6);
    // Neglected for much of its youth, it is scarred.
    expect(formFrom(care({ neglect: 0.3 * 0.5 * hours }), hours).scars).toBeGreaterThan(0.8);
  });
});

const CW = 420;
const CH = 300;
const CX = 210;
const CY = 150;
const draw = (stage: Stage, growth: number, genome: Genome | null, facing: 1 | -1 = 1, over: Partial<FishLook> = {}, time = 0, swim = { tailAmp: 0.15, tailPhase: 0.6 }): Raster => {
  const r = new Raster(CW, CH);
  r.clear(CLEAR);
  const L = lengthFor(growth);
  const body = new FishBody(CX + (facing * L) / 2, CY, L, facing > 0 ? 0 : Math.PI, 7);
  const look: FishLook = { stage, form: null, illness: { ich: 0, finrot: 0, swimBladder: 0 }, health: 1, dead: false, fade: 0, seed: 5, gulp: 0, genome, torn: 0, fed: 0, ...over };
  drawFish(r, { joints: body.joints, length: L, segLen: body.segLen, ...swim, finPhase: 0, squash: 1, eyes: 'side', baseSegLen: body.segLen, haze: 0, centre: { x: CX, y: CY } }, look, null, time);
  return r;
};
const inked = (r: Raster): { n: number; minY: number; maxY: number; minX: number; maxX: number } => {
  let n = 0;
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
  for (let y = 0; y < r.h; y++)
    for (let x = 0; x < r.w; x++)
      if (r.px[y * r.w + x] !== CLEAR) {
        n++;
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
      }
  return { n, minY, maxY, minX, maxX };
};
const count = (r: Raster, v: number): number => r.px.reduce((a, p) => a + (p === v ? 1 : 0), 0);
const differ = (a: Raster, b: Raster): number => a.px.reduce((n, p, i) => n + (p !== b.px[i] ? 1 : 0), 0);
/** A plain, wild fish to vary one thing at a time. */
const WILD: Genome = {
  ...rollGenome(5),
  depth: 1,
  back: 0.3,
  belly: 0.3,
  deepest: 0.35,
  tail: 'forked',
  tailLength: 1,
  dorsal: 'round',
  finLength: 1,
  pattern: 'none',
  marks: 5,
  markSize: 0.5,
  markStrength: 0.6,
  tone: 0,
  scales: 'fine',
  lateral: 'dotted',
  tailSpot: false,
  eye: 1,
  eyeHeight: 0.2,
  eyeRing: false,
  mouth: 'level',
  barbels: 'none',
  lips: 0,
  head: 'round',
  tailBase: 0.5,
  pelvic: 'small',
  pectoral: 1,
  membrane: 'clear',
  finBands: 'none',
  beat: 1,
  beatSpeed: 1,
};
/** The fanciest fish the genome allows, to check what a stage shows and keeps inside its box. */
const FANCY: Genome = {
  ...WILD,
  depth: 1.45,
  back: 1,
  belly: 1,
  tail: 'veil',
  tailLength: 1.4,
  dorsal: 'sail',
  finLength: 1.4,
  pattern: 'mottled',
  tone: 1,
  scales: 'diamond',
  lateral: 'solid',
  tailSpot: true,
  eye: 1.5,
  eyeHeight: 1,
  eyeRing: true,
  mouth: 'up',
  barbels: 'whisker',
  lips: 1,
  head: 'pointed',
  tailBase: 1,
  pelvic: 'feelers',
  pectoral: 1.45,
  membrane: 'dotted',
  finBands: 'bands',
  beat: 1.3,
  beatSpeed: 1.25,
};
const PAPER_PX = 1;
const INK_PX = 2;

describe('drawing the fish from its genome', () => {
  it('draws every fry alike, and shows the genome more as the fish grows', () => {
    const a = draw('fry', 3, rollGenome(11));
    const b = draw('fry', 3, rollGenome(99));
    expect(Array.from(a.px)).toEqual(Array.from(b.px));
    // The plainest and the fanciest genome make the same fry, facing either way and at any moment.
    for (const facing of [1, -1] as const)
      for (const time of [0, 1.3]) expect(Array.from(draw('fry', 3, FANCY, facing, {}, time).px)).toEqual(Array.from(draw('fry', 3, WILD, facing, {}, time).px));
    const differ = (stage: Stage, growth: number) => {
      const x = draw(stage, growth, rollGenome(11)).px;
      const y = draw(stage, growth, rollGenome(99)).px;
      let d = 0;
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) d++;
      return d;
    };
    expect(differ('juvenile', 11)).toBeGreaterThan(0);
    expect(differ('adult', 22)).toBeGreaterThan(differ('juvenile', 11));
  });

  it('keeps every shape within a sensible box around the fish, facing either way', () => {
    for (let i = 0; i < 120; i++) {
      const g = rollGenome(i * 977 + 3);
      for (const facing of [1, -1] as const) {
        const box = inked(draw('adult', 22, g, facing));
        const L = lengthFor(22);
        expect(box.n).toBeGreaterThan(40);
        expect(box.maxX - box.minX).toBeLessThan(L * 1.9);
        expect(box.maxY - box.minY).toBeLessThan(L * 1.1);
      }
    }
    // The fanciest fish, raised with every kind of care, stays in the box too, as an adult and a behemoth.
    const doted = { eyeScale: 1.8, finScale: 2.2, tailScale: 2, barbels: 1, blotches: 1, scars: 1 };
    for (const [stage, growth] of [['adult', 22], ['adult', 39], ['behemoth', 45]] as const)
      for (const facing of [1, -1] as const)
        for (const time of [0, 0.7, 1.9]) {
          const L = lengthFor(growth);
          const box = inked(draw(stage, growth, FANCY, facing, { form: doted }, time));
          expect(box.maxX - box.minX).toBeLessThan(L * 1.9);
          expect(box.maxY - box.minY).toBeLessThan(L * 1.1);
          // Nothing strays far from the fish's own place.
          expect(Math.min(box.minX, CW - box.maxX)).toBeGreaterThan(CX - L * 1.3);
          expect(Math.min(box.minY, CH - box.maxY)).toBeGreaterThan(CY - L * 0.65);
        }
  });

  it('puts the dorsal fin on the back, whichever way the fish faces', () => {
    const sail: Genome = { ...WILD, tail: 'round', tailLength: 0.8, dorsal: 'sail', finLength: 1.4, back: 0, belly: 0, depth: 1 };
    const plain: Genome = { ...sail, dorsal: 'low', finLength: 0.8 };
    for (const facing of [1, -1] as const) {
      const high = inked(draw('adult', 22, sail, facing));
      const low = inked(draw('adult', 22, plain, facing));
      // A sail rises higher above the fish than a low fin; below it, the two are alike.
      expect(high.minY).toBeLessThan(low.minY - 2);
      expect(Math.abs(high.maxY - low.maxY)).toBeLessThanOrEqual(1);
    }
  });
});

describe('markings in two colours', () => {
  const N = 4000;
  const rolls = Array.from({ length: N }, (_, i) => rollGenome((i * 2654435761) >>> 0));
  const share = (f: (g: Genome) => boolean) => rolls.filter(f).length / N;

  it('keeps the body and fins a saved fish already had, and adds markings after them', () => {
    // The first slice of the genome, as the build before markings rolled it for this seed.
    expect(rollGenome(4242)).toMatchObject({
      depth: 1.3206631646840834,
      back: 0.2253516366993146,
      belly: 0.7124168408081497,
      deepest: 0.44465670734643936,
      tail: 'spade',
      tailLength: 1.2023960082093255,
      dorsal: 'low',
      finLength: 1.0368984865024686,
    });
  });

  it('rolls plain and wild markings often and fancy ones seldom, within their ranges', () => {
    for (const g of rolls) {
      expect(g.marks >= 2 && g.marks <= 8).toBe(true);
      for (const v of [g.markSize, g.markStrength, g.tone]) expect(v >= 0 && v <= 1).toBe(true);
    }
    expect(share((g) => ['none', 'bars', 'spots', 'stripes'].includes(g.pattern))).toBeGreaterThan(0.55);
    expect(share((g) => ['mottled', 'finspots'].includes(g.pattern))).toBeLessThan(0.15);
    expect(share((g) => g.pattern === 'finspots')).toBeGreaterThan(0.02);
    // Most fish are pale or middling; a dark body is the exception.
    expect(share((g) => g.tone > 0.62)).toBeGreaterThan(0.1);
    expect(share((g) => g.tone > 0.62)).toBeLessThan(0.3);
    expect(share((g) => g.tailSpot)).toBeGreaterThan(0.07);
    expect(share((g) => g.tailSpot)).toBeLessThan(0.17);
    expect(share((g) => g.scales === 'diamond')).toBeLessThan(0.2);
    expect(share((g) => g.lateral === 'dotted')).toBeGreaterThan(0.45);
  });

  it('draws every pattern differently on a grown fish, and none of them on a fry', () => {
    const patterns = ['none', 'bars', 'stripes', 'spots', 'saddle', 'eyebar', 'bellyline', 'mottled'] as const;
    const adult = patterns.map((pattern) => draw('adult', 30, { ...WILD, pattern }));
    for (let a = 0; a < adult.length; a++) for (let b = a + 1; b < adult.length; b++) expect(differ(adult[a], adult[b])).toBeGreaterThan(8);
    const fry = draw('fry', 3, WILD);
    for (const pattern of patterns) expect(differ(draw('fry', 3, { ...WILD, pattern, tone: 1, tailSpot: true, scales: 'diamond', lateral: 'solid' }), fry)).toBe(0);
  });

  it('shows a juvenile’s markings, fainter and coarser, but not the ones too fine for its size', () => {
    const bars = { ...WILD, pattern: 'bars' as const };
    expect(differ(draw('juvenile', 11, bars), draw('juvenile', 11, WILD))).toBeGreaterThan(5);
    // Mottling, spotted fins, scales and the tail spot show only from adult size.
    for (const fine of [{ pattern: 'mottled' as const }, { pattern: 'finspots' as const }, { scales: 'coarse' as const }, { tailSpot: true }])
      expect(differ(draw('juvenile', 11, { ...WILD, ...fine }), draw('juvenile', 11, WILD))).toBe(0);
  });

  it('draws marks in ink on a pale body and pale on a dark one, keeping the outline and the eye', () => {
    for (const facing of [1, -1] as const) {
      const pale = draw('adult', 30, { ...WILD, scales: 'none', lateral: 'none' }, facing);
      const paleBars = draw('adult', 30, { ...WILD, scales: 'none', lateral: 'none', pattern: 'bars', markStrength: 1 }, facing);
      expect(count(paleBars, INK_PX) - count(pale, INK_PX)).toBeGreaterThan(40);
      const dark = draw('adult', 30, { ...WILD, scales: 'none', lateral: 'none', tone: 1 }, facing);
      const darkBars = draw('adult', 30, { ...WILD, scales: 'none', lateral: 'none', tone: 1, pattern: 'bars', markStrength: 1 }, facing);
      expect(count(darkBars, PAPER_PX) - count(dark, PAPER_PX)).toBeGreaterThan(40);
      // A dark body draws its outline in ink, with a pale rim inside, and the same silhouette as a pale one.
      const a = inked(pale);
      const b = inked(dark);
      expect([b.minX, b.maxX, b.minY, b.maxY]).toEqual([a.minX, a.maxX, a.minY, a.maxY]);
      // The eye keeps its pale ring on a dark head.
      const head = facing > 0 ? a.maxX : a.minX;
      let paperNearEye = 0;
      for (let y = a.minY; y <= a.maxY; y++)
        for (let x = head - facing * 14; x !== head; x += facing) if (dark.px[y * dark.w + x] === PAPER_PX) paperNearEye++;
      expect(paperNearEye).toBeGreaterThan(12);
    }
  });

  it('keeps the markings on the fish as it swims: they move with the body, not the screen', () => {
    const g: Genome = { ...WILD, pattern: 'spots', tone: 0.5 };
    // Shifted by whole pixels, the same fish is drawn exactly the same.
    const a = draw('adult', 30, g);
    const r = new Raster(CW, CH);
    r.clear(CLEAR);
    const L = lengthFor(30);
    const body = new FishBody(CX + L / 2 + 7, CY + 5, L, 0, 7);
    drawFish(r, { joints: body.joints, length: L, segLen: body.segLen, tailAmp: 0.15, tailPhase: 0.6, finPhase: 0, squash: 1, eyes: 'side', baseSegLen: body.segLen, haze: 0, centre: { x: CX + 7, y: CY + 5 } }, { stage: 'adult', form: null, illness: { ich: 0, finrot: 0, swimBladder: 0 }, health: 1, dead: false, fade: 0, seed: 5, gulp: 0, genome: g, torn: 0, fed: 0 }, null, 0);
    let same = 0;
    let total = 0;
    for (let y = 0; y < CH - 6; y++)
      for (let x = 0; x < CW - 8; x++) {
        const p = a.px[y * CW + x];
        if (!p) continue;
        total++;
        if (r.px[(y + 5) * CW + x + 7] === p) same++;
      }
    expect(same / total).toBeGreaterThan(0.97);
  });
});

/** The mean height of the pixels that are ink in one drawing and not in another. */
const inkOnlyIn = (a: Raster, b: Raster): { n: number; y: number; x: number } => {
  let n = 0;
  let sy = 0;
  let sx = 0;
  for (let i = 0; i < a.px.length; i++)
    if (a.px[i] === INK_PX && b.px[i] !== INK_PX) {
      n++;
      sy += Math.floor(i / a.w);
      sx += i % a.w;
    }
  return { n, y: n ? sy / n : 0, x: n ? sx / n : 0 };
};

describe('the face', () => {
  const rolls = Array.from({ length: 4000 }, (_, i) => rollGenome((i * 2654435761) >>> 0));
  const share = (f: (g: Genome) => boolean) => rolls.filter(f).length / rolls.length;

  it('rolls a plain face often and a fancy one seldom', () => {
    for (const g of rolls) {
      expect(g.eye >= 0.8 && g.eye <= 1.5).toBe(true);
      expect(g.eyeHeight >= -0.6 && g.eyeHeight <= 1).toBe(true);
      expect(g.lips >= 0 && g.lips <= 1).toBe(true);
    }
    expect(share((g) => g.barbels === 'none')).toBeGreaterThan(0.65);
    expect(share((g) => g.barbels === 'whisker')).toBeLessThan(0.07);
    expect(share((g) => g.barbels === 'whisker')).toBeGreaterThan(0.01);
    expect(share((g) => g.eyeRing)).toBeLessThan(0.14);
    expect(share((g) => g.mouth === 'level')).toBeGreaterThan(0.5);
  });

  it('sets the eye high or low on the head, and the mouth up or down, whichever way the fish faces', () => {
    for (const facing of [1, -1] as const) {
      const high = draw('adult', 30, { ...WILD, eyeHeight: 1 }, facing);
      const low = draw('adult', 30, { ...WILD, eyeHeight: -0.6 }, facing);
      expect(inkOnlyIn(high, low).y).toBeLessThan(inkOnlyIn(low, high).y - 1);
      const up = draw('adult', 30, { ...WILD, mouth: 'up' }, facing);
      const down = draw('adult', 30, { ...WILD, mouth: 'down' }, facing);
      // The snout, the front column of the fish, sits higher on a fish whose mouth is turned up.
      const snoutY = (r: Raster): number => {
        const b = inked(r);
        const x = facing > 0 ? b.maxX - 1 : b.minX + 1;
        const ys: number[] = [];
        for (let y = 0; y < r.h; y++) if (r.px[y * r.w + x]) ys.push(y);
        return ys.reduce((a, v) => a + v, 0) / ys.length;
      };
      expect(snoutY(up)).toBeLessThan(snoutY(down) - 1);
    }
  });

  it('hangs barbels from the mouth below the head, side-on and facing either way, swaying with time', () => {
    for (const facing of [1, -1] as const)
      for (const barbels of ['stub', 'long', 'double', 'whisker'] as const) {
        const plain = draw('adult', 30, WILD, facing);
        const withBarbels = draw('adult', 30, { ...WILD, barbels }, facing);
        const extra = inkOnlyIn(withBarbels, plain);
        expect(extra.n).toBeGreaterThan(3);
        // They hang below the spine, at the front of the fish.
        expect(extra.y).toBeGreaterThan(CY);
        const box = inked(plain);
        const front = facing > 0 ? box.maxX : box.minX;
        expect(Math.abs(extra.x - front)).toBeLessThan((box.maxX - box.minX) * 0.35);
        expect(differ(draw('adult', 30, { ...WILD, barbels }, facing, {}, 0), draw('adult', 30, { ...WILD, barbels }, facing, {}, 1))).toBeGreaterThan(0);
      }
  });

  it('grows a short pair of barbels on a fish raised on play, even when its genome gave it none', () => {
    const form = { eyeScale: 1, finScale: 1, tailScale: 1, barbels: 1, blotches: 0, scars: 0 };
    const played = draw('adult', 30, WILD, 1, { form });
    const plain = draw('adult', 30, WILD, 1, { form: { ...form, barbels: 0 } });
    expect(inkOnlyIn(played, plain).y).toBeGreaterThan(CY);
    // And longer barbels where it had them.
    const long = inked(draw('adult', 30, { ...WILD, barbels: 'long' }, 1, { form }));
    expect(long.maxY).toBeGreaterThan(inked(draw('adult', 30, { ...WILD, barbels: 'long' })).maxY);
  });

  it('shows the eye ring and barbels from adult size, and lips only on a behemoth', () => {
    const fine = { eyeRing: true, barbels: 'long' as const, lips: 1 };
    expect(differ(draw('juvenile', 11, { ...WILD, ...fine }), draw('juvenile', 11, WILD))).toBe(0);
    expect(differ(draw('adult', 30, { ...WILD, eyeRing: true }), draw('adult', 30, WILD))).toBeGreaterThan(4);
    expect(differ(draw('adult', 39, { ...WILD, lips: 1 }), draw('adult', 39, WILD))).toBe(0);
    expect(differ(draw('behemoth', 42, { ...WILD, lips: 1 }), draw('behemoth', 42, WILD))).toBeGreaterThan(3);
  });
});

/** How many pixels the fish covers in the column a given distance in from its snout or its tail. */
const column = (r: Raster, facing: 1 | -1, fromSnout: number): number => {
  const b = inked(r);
  const x = facing > 0 ? b.maxX - fromSnout : b.minX + fromSnout;
  let n = 0;
  for (let y = 0; y < r.h; y++) if (r.px[y * r.w + x]) n++;
  return n;
};

describe('more of the body and fins', () => {
  const rolls = Array.from({ length: 4000 }, (_, i) => rollGenome((i * 2654435761) >>> 0));
  const share = (f: (g: Genome) => boolean) => rolls.filter(f).length / rolls.length;

  it('rolls the wild head and fins often and the fancy ones seldom', () => {
    for (const g of rolls) {
      expect(g.tailBase >= 0 && g.tailBase <= 1).toBe(true);
      expect(g.pectoral >= 0.75 && g.pectoral <= 1.45).toBe(true);
    }
    expect(share((g) => g.head === 'round')).toBeGreaterThan(0.4);
    expect(share((g) => g.pelvic === 'feelers')).toBeLessThan(0.18);
    expect(share((g) => g.membrane === 'dotted')).toBeLessThan(0.28);
    expect(share((g) => g.finBands === 'none')).toBeGreaterThan(0.55);
  });

  it('shapes the snout pointed, round or blunt, and the tail base slim or thick, facing either way', () => {
    for (const facing of [1, -1] as const) {
      // Without a pectoral fin or barbels in the way, just behind the snout's tip.
      const snout = (head: Genome['head']) => column(draw('adult', 30, { ...WILD, head }, facing), facing, 2);
      expect(snout('pointed')).toBeLessThan(snout('round'));
      expect(snout('round')).toBeLessThan(snout('blunt'));
      const slim = draw('adult', 30, { ...WILD, tailBase: 0, tail: 'round' }, facing);
      const thick = draw('adult', 30, { ...WILD, tailBase: 1, tail: 'round' }, facing);
      expect(count(thick, INK_PX) + count(thick, PAPER_PX)).toBeGreaterThan(count(slim, INK_PX) + count(slim, PAPER_PX) + 10);
    }
  });

  it('trails pelvic feelers under the belly, swaying, and draws a larger pectoral fin larger', () => {
    for (const facing of [1, -1] as const) {
      const small = draw('adult', 30, WILD, facing);
      const feelers = draw('adult', 30, { ...WILD, pelvic: 'feelers' }, facing);
      const extra = inkOnlyIn(feelers, small);
      expect(extra.n).toBeGreaterThan(6);
      expect(extra.y).toBeGreaterThan(CY + 2);
      expect(differ(feelers, draw('adult', 30, { ...WILD, pelvic: 'feelers' }, facing, {}, 1))).toBeGreaterThan(0);
      expect(count(draw('adult', 30, { ...WILD, pectoral: 1.45 }, facing), INK_PX)).toBeGreaterThan(count(draw('adult', 30, { ...WILD, pectoral: 0.75 }, facing), INK_PX));
    }
  });

  it('dots the fin membrane and bands the fins of a grown fish only', () => {
    const big: Genome = { ...WILD, dorsal: 'sail', tail: 'round', finLength: 1.4 };
    for (const fins of [{ membrane: 'dotted' as const }, { finBands: 'band' as const }, { finBands: 'bands' as const }, { finBands: 'edge' as const }]) {
      expect(count(draw('adult', 39, { ...big, ...fins }), INK_PX)).toBeGreaterThan(count(draw('adult', 39, big), INK_PX) + 5);
      expect(differ(draw('juvenile', 11, { ...big, ...fins }), draw('juvenile', 11, big))).toBe(0);
    }
    // Pelvic fins too show only from adult size.
    expect(differ(draw('juvenile', 11, { ...WILD, pelvic: 'feelers' }), draw('juvenile', 11, WILD))).toBe(0);
  });
});

/** A tank with a fish just hatched from its egg. */
const hatched = (seed = 9): WorldState => {
  const s = createWorld(seed, Date.UTC(2026, 0, 1, 10), 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  return s;
};

describe('marks of the fish’s condition', () => {
  it('leaves fins torn after fin rot, mending over about a week once it clears', () => {
    const s = hatched();
    // Kept clean, so the rot does not come back by itself.
    s.debug.autoCare = { feed: true, waterChangeEveryDays: 1 };
    const fish = s.fish!;
    expect(fish.torn).toBeUndefined();
    fish.illness.finrot = 0.8;
    advance(s, 3600, { ownerPresent: true });
    expect(fish.torn!).toBeGreaterThan(0.75);
    // While the rot lasts the tears stay as bad as it got.
    fish.illness.finrot = 0.5;
    advance(s, 6 * 3600, { ownerPresent: true });
    expect(fish.torn!).toBeGreaterThan(0.75);
    fish.illness.finrot = 0;
    const peak = fish.torn!;
    advance(s, 3 * 86400, { ownerPresent: true });
    expect(fish.torn!).toBeCloseTo(peak - 3 / 7, 1);
    advance(s, 5 * 86400, { ownerPresent: true });
    expect(fish.torn).toBe(0);
  });

  it('looks gaunt on short rations, well fed beyond its need, and plain on ordinary meals', () => {
    const fish = hatched().fish!;
    const at = (share: number) => conditionOf({ ...fish, digestedRolling: fish.needRolling * share });
    expect(at(1)).toBe(0);
    expect(at(0.85)).toBe(0);
    expect(at(1.1)).toBe(0);
    expect(at(0.4)).toBe(-1);
    expect(at(0.6)).toBeLessThan(0);
    expect(at(1.5)).toBeGreaterThan(0);
    expect(at(3)).toBe(1);
  });

  it('draws torn fins shorter, a gaunt body thinner and a well-fed one fuller, but never on a fry', () => {
    const finny: Genome = { ...WILD, dorsal: 'sail', tail: 'round', finLength: 1.4 };
    for (const facing of [1, -1] as const) {
      const whole = draw('adult', 30, finny, facing);
      const torn = draw('adult', 30, finny, facing, { torn: 1 });
      expect(count(torn, INK_PX)).toBeLessThan(count(whole, INK_PX) - 10);
      const area = (fed: number) => inked(draw('adult', 30, WILD, facing, { fed })).n;
      expect(area(-1)).toBeLessThan(area(0) - 10);
      expect(area(1)).toBeGreaterThan(area(0) + 10);
    }
    expect(differ(draw('fry', 3, WILD, 1, { torn: 1, fed: -1 }), draw('fry', 3, WILD))).toBe(0);
    // A juvenile already shows them.
    expect(differ(draw('juvenile', 11, finny, 1, { torn: 1 }), draw('juvenile', 11, finny))).toBeGreaterThan(0);
  });

  it('draws scars in the colour that shows: ink on a pale body, pale on a dark one', () => {
    const form = { eyeScale: 1, finScale: 1, tailScale: 1, barbels: 0, blotches: 0, scars: 1 };
    const pale: Genome = { ...WILD, scales: 'none', lateral: 'none' };
    expect(inkOnlyIn(draw('adult', 30, pale, 1, { form }), draw('adult', 30, pale)).n).toBeGreaterThan(10);
    const dark: Genome = { ...pale, tone: 1 };
    const turned = (a: Raster, b: Raster) => a.px.reduce((n, p, i) => n + (p === PAPER_PX && b.px[i] === INK_PX ? 1 : 0), 0);
    expect(turned(draw('adult', 30, dark, 1, { form }), draw('adult', 30, dark))).toBeGreaterThan(10);
  });
});

describe('how each fish swims, in the drawing only', () => {
  const swimming = (g: Genome, tailPhase: number, stage: Stage = 'adult', growth = 30) => draw(stage, growth, g, 1, {}, 0, { tailAmp: 0.7, tailPhase });

  it('rolls a tail beat for each fish, most of them near the middle', () => {
    const rolls = Array.from({ length: 2000 }, (_, i) => rollGenome((i * 2654435761) >>> 0));
    for (const g of rolls) {
      expect(g.beat >= 0.75 && g.beat <= 1.3).toBe(true);
      expect(g.beatSpeed >= 0.8 && g.beatSpeed <= 1.25).toBe(true);
    }
    const middling = rolls.filter((g) => Math.abs(g.beatSpeed - 1.025) < 0.11).length / rolls.length;
    expect(middling).toBeGreaterThan(0.6);
  });

  it('sweeps a wide beat further than a narrow one', () => {
    const sweep = (beat: number) => {
      let lo = Infinity;
      let hi = -Infinity;
      for (let k = 0; k < 12; k++) {
        const b = inked(swimming({ ...WILD, beat }, (k / 12) * Math.PI * 2));
        lo = Math.min(lo, b.minY);
        hi = Math.max(hi, b.maxY);
      }
      return hi - lo;
    };
    expect(sweep(1.3)).toBeGreaterThan(sweep(0.75) + 2);
  });

  it('beats a quick fish’s tail ahead of a slow one’s, smoothly through the phase the body wraps', () => {
    const quick = { ...WILD, beatSpeed: 1.2 };
    expect(differ(swimming(quick, 2), swimming(WILD, 2.4))).toBe(0);
    expect(differ(swimming(quick, 2), swimming(WILD, 2))).toBeGreaterThan(5);
    // The body wraps its phase after a thousand turns; the drawn beat carries on without a jump.
    const odd = { ...WILD, beatSpeed: 1.137 };
    expect(differ(swimming(odd, Math.PI * 2 * 1000), swimming(odd, 0))).toBeLessThanOrEqual(2);
  });

  it('shows half the beat in a juvenile and none in a fry', () => {
    const lively = { ...WILD, beat: 1.3, beatSpeed: 1.25 };
    expect(differ(swimming(lively, 2, 'fry', 3), swimming(WILD, 2, 'fry', 3))).toBe(0);
    const juvenile = differ(swimming(lively, 2, 'juvenile', 11), swimming(WILD, 2, 'juvenile', 11));
    expect(juvenile).toBeGreaterThan(0);
  });
});

describe('inheritance', () => {
  const RANGES: Partial<Record<keyof Genome, [number, number]>> = {
    depth: [0.75, 1.45],
    back: [0, 1],
    belly: [0, 1],
    deepest: [0.25, 0.5],
    tailLength: [0.8, 1.4],
    finLength: [0.8, 1.4],
    marks: [2, 8],
    markSize: [0, 1],
    markStrength: [0, 1],
    tone: [0, 1],
    eye: [0.8, 1.5],
    eyeHeight: [-0.6, 1],
    lips: [0, 1],
    tailBase: [0, 1],
    pectoral: [0.75, 1.45],
    beat: [0.75, 1.3],
    beatSpeed: [0.8, 1.25],
  };
  const SHAPE_KEYS = ['tail', 'dorsal', 'pattern', 'scales', 'lateral', 'mouth', 'barbels', 'head', 'pelvic', 'membrane', 'finBands', 'tailSpot', 'eyeRing'] as const;
  const parent: Genome = { ...FANCY, depth: 1.2, back: 0.5, belly: 0.5, tailLength: 1.1, finLength: 1.1, tone: 0.5, eye: 1.1, pattern: 'saddle' };

  it('mixes the egg’s genome from its parent’s, the same every time for the same egg', () => {
    expect(inheritGenome(parent, 1234)).toEqual(inheritGenome(parent, 1234));
    expect(inheritGenome(parent, 1234)).not.toEqual(inheritGenome(parent, 1235));
    expect(inheritGenome(parent, 1234)).not.toEqual(inheritGenome({ ...parent, tone: 0.6 }, 1234));
    // It is a whole genome, with every part the egg's seed would give.
    expect(Object.keys(inheritGenome(parent, 1234)).sort()).toEqual(Object.keys(rollGenome(1234)).sort());
  });

  it('keeps each measure near the parent’s and passes on most shapes, sometimes reverting to a wild one', () => {
    const kids = Array.from({ length: 2000 }, (_, i) => inheritGenome(parent, (i * 2654435761) >>> 0));
    for (const [k, [lo, hi]] of Object.entries(RANGES) as [keyof Genome, [number, number]][]) {
      const values = kids.map((c) => c[k] as number);
      for (const v of values) {
        expect(v >= lo && v <= hi).toBe(true);
        expect(Math.abs(v - (parent[k] as number))).toBeLessThanOrEqual(0.12 * (hi - lo) + 1e-9);
      }
      // Not a copy: the measures vary from child to child.
      expect(new Set(values).size).toBeGreaterThan(1000);
    }
    for (const k of SHAPE_KEYS) {
      const kept = kids.filter((c) => c[k] === parent[k]).length / kids.length;
      expect(kept).toBeGreaterThan(0.8);
    }
    // A fancy parent's children now and then revert to a wild shape, usually a common one.
    const reverted = kids.filter((c) => c.tail !== 'veil');
    expect(reverted.length / kids.length).toBeGreaterThan(0.08);
    expect(reverted.length / kids.length).toBeLessThan(0.2);
    expect(reverted.filter((c) => ['round', 'square', 'forked'].includes(c.tail)).length / reverted.length).toBeGreaterThan(0.55);
  });

  it('keeps a family line within every range over many generations', () => {
    let g = rollGenome(1);
    for (let gen = 0; gen < 300; gen++) {
      g = inheritGenome(g, (gen * 2654435761 + 7) >>> 0);
      for (const [k, [lo, hi]] of Object.entries(RANGES) as [keyof Genome, [number, number]][]) {
        const v = g[k] as number;
        expect(Number.isFinite(v) && v >= lo && v <= hi).toBe(true);
      }
    }
  });

  it('lays the egg with its mixed genome, leaving the world’s random numbers as they were', () => {
    const dying = hatched(21);
    killFish(dying);
    const a = JSON.parse(JSON.stringify(dying)) as WorldState;
    const b = JSON.parse(JSON.stringify(dying)) as WorldState;
    b.fish!.genes.genome = FANCY;
    for (const w of [a, b]) advance(w, CORPSE_MINUTES * 60 + 120, { ownerPresent: false });
    expect(a.egg).not.toBeNull();
    expect(a.egg!.genes.genome).toEqual(inheritGenome(rollGenome(dying.fish!.genes.seed), a.egg!.genes.seed));
    expect(b.egg!.genes.genome).toEqual(inheritGenome(FANCY, b.egg!.genes.seed));
    // Apart from the genome, the two tanks are the same: the same egg seed, traits and random numbers.
    const strip = (w: WorldState) => JSON.stringify({ ...w, egg: { ...w.egg!, genes: { ...w.egg!.genes, genome: null } } });
    expect(strip(b)).toBe(strip(a));
    // And the egg hatches a fish that shows it.
    const laid = a.egg!.genes.genome;
    a.egg!.progress = 1;
    advance(a, 60, { ownerPresent: false });
    expect(a.egg).toBeNull();
    expect(genomeOf(a.fish!.genes)).toEqual(laid);
  });

  it('fills an egg genome saved by an older build from the egg’s seed', () => {
    // The first build with a genome knew only the body and fins.
    const old = { depth: 1.4, back: 0.1, belly: 0.9, deepest: 0.3, tail: 'veil', tailLength: 1.3, dorsal: 'sail', finLength: 1.2 } as unknown as Genome;
    const g = genomeOf({ seed: 77, genome: old });
    expect(g).toEqual({ ...rollGenome(77), ...old });
    expect(g.tail).toBe('veil');
    expect(g.pattern).toBe(rollGenome(77).pattern);
    // Loading such a save fills it in for good, and a fish with such a genome passes on a whole one.
    const s = hatched(5);
    s.egg = { genes: { seed: 77, genome: { ...old }, traits: s.fish!.traits, generation: 2, parentName: null }, progress: 0, fx: 0.5, laidAt: s.simTime };
    s.fish!.genes.genome = { ...old };
    const m = migrate(JSON.parse(JSON.stringify(s)) as WorldState);
    expect(m.egg!.genes.genome).toEqual({ ...rollGenome(77), ...old });
    expect(m.fish!.genes.genome).toEqual({ ...rollGenome(s.fish!.genes.seed), ...old });
    expect(migrate(JSON.parse(JSON.stringify(m)) as WorldState)).toEqual(m);
    s.egg = null;
    killFish(s);
    advance(s, CORPSE_MINUTES * 60 + 120, { ownerPresent: false });
    const child = s.egg!.genes.genome!;
    for (const k of Object.keys(rollGenome(1)) as (keyof Genome)[]) expect(child[k]).toBeDefined();
    for (const [k, [lo, hi]] of Object.entries(RANGES) as [keyof Genome, [number, number]][]) expect((child[k] as number) >= lo && (child[k] as number) <= hi).toBe(true);
  });
});

describe('temperament drifts with care', () => {
  /** A fish kept fed and clean for some days: visited and spoken to kindly each day, or left alone, and perhaps knocked at. */
  const keep = (days: number, how: { visit: boolean; knocks?: number }, seed = 9): WorldState => {
    const s = hatched(seed);
    s.debug.autoCare = { feed: true, waterChangeEveryDays: 3 };
    for (let d = 0; d < days; d++) {
      if (how.visit) {
        advance(s, 20 * 60, { ownerPresent: true });
        addToChannel(s, 'kind', 3);
      }
      for (let k = 0; k < (how.knocks ?? 0); k++) recordTap(s, true);
      advance(s, 86400 - (how.visit ? 20 * 60 : 0), { ownerPresent: false });
    }
    return s;
  };

  it('makes a fish bolder and more sociable over weeks of time together and kind words', () => {
    const week = keep(7, { visit: true }).fish!;
    const born = week.genes.traits;
    expect(week.traits.boldness - born.boldness).toBeGreaterThan(0.03);
    expect(week.traits.boldness - born.boldness).toBeLessThan(0.1);
    const month = keep(28, { visit: true }).fish!;
    expect(month.traits.boldness).toBeGreaterThan(week.traits.boldness + 0.05);
    expect(month.traits.sociability).toBeGreaterThan(born.sociability + 0.1);
    // The rest of its temperament stays as it hatched, but for its curiosity, which a tank left the same for weeks dulls a little.
    for (const k of ['activity', 'playfulness', 'greed', 'depth'] as const) expect(month.traits[k]).toBe(born[k]);
    expect(month.traits.curiosity).toBeLessThan(born.curiosity);
    expect(month.traits.curiosity).toBeGreaterThan(born.curiosity - 0.2);
  });

  it('makes a neglected or frightened fish shyer, and leaves alone a fish’s wish for company', () => {
    const visited = keep(14, { visit: true }).fish!;
    const alone = keep(14, { visit: false }).fish!;
    const born = alone.genes.traits;
    expect(alone.traits.boldness).toBeLessThan(born.boldness - 0.08);
    expect(alone.traits.sociability).toBeCloseTo(born.sociability, 2);
    const knocked = keep(14, { visit: true, knocks: 8 }).fish!;
    expect(knocked.traits.boldness).toBeLessThan(visited.traits.boldness - 0.05);
  });

  it('keeps every drift within its reach of the temperament the fish hatched with', () => {
    for (const warm of [true, false])
      for (const seed of [3, 13, 23, 33]) {
        const s = hatched(seed);
        const fish = s.fish!;
        // A hundred days of the warmest company, or of being left alone and frightened.
        if (warm) addToChannel(s, 'kind', 50);
        else {
          s.owner.lastPresentAt = s.simTime - 1e9;
          fish.acuteStress = 1;
        }
        for (let hr = 0; hr < 2400; hr++) driftTraits(s, fish, 1, 1);
        const moved = fish.traits.boldness - fish.genes.traits.boldness;
        expect(warm ? moved : -moved).toBeGreaterThan(0.1);
        for (const k of Object.keys(fish.traits) as (keyof typeof fish.traits)[]) {
          expect(Math.abs(fish.traits[k] - fish.genes.traits[k])).toBeLessThanOrEqual(TRAIT_DRIFT_REACH + 1e-9);
          expect(fish.traits[k] >= 0.05 && fish.traits[k] <= 0.95).toBe(true);
        }
      }
  });

  it('drifts the same way every time, without the world’s random numbers', () => {
    expect(keep(10, { visit: true, knocks: 2 }).fish!.traits).toEqual(keep(10, { visit: true, knocks: 2 }).fish!.traits);
    const s = hatched();
    const rng = { ...s.rng };
    const before = { ...s.fish!.traits };
    s.fish!.acuteStress = 1;
    driftTraits(s, s.fish!, 24, 1);
    expect(s.rng).toEqual(rng);
    // A day of the worst fright moves boldness by about a hundredth, no more.
    expect(before.boldness - s.fish!.traits.boldness).toBeGreaterThan(0.005);
    expect(before.boldness - s.fish!.traits.boldness).toBeLessThan(0.02);
  });
});
