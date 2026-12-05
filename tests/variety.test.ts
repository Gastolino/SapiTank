import { describe, expect, it } from 'vitest';
import { genomeOf, rollGenome } from '../src/world/genome';
import type { Genome } from '../src/world/genome';
import { createWorld, formFrom } from '../src/world/world';
import type { CareProfile } from '../src/world/types';
import { FishBody } from '../src/creature/body';
import { drawFish } from '../src/creature/fishRender';
import type { FishLook } from '../src/creature/fishRender';
import { CLEAR, Raster } from '../src/render/raster';
import { lengthFor } from '../src/world/biology';
import type { Stage } from '../src/world/constants';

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

const draw = (stage: Stage, growth: number, genome: Genome | null, facing: 1 | -1 = 1, over: Partial<FishLook> = {}, time = 0): Raster => {
  const r = new Raster(320, 220);
  r.clear(CLEAR);
  const L = lengthFor(growth);
  const body = new FishBody(160 + (facing * L) / 2, 110, L, facing > 0 ? 0 : Math.PI, 7);
  const look: FishLook = { stage, form: null, illness: { ich: 0, finrot: 0, swimBladder: 0 }, health: 1, dead: false, fade: 0, seed: 5, gulp: 0, genome, ...over };
  drawFish(r, { joints: body.joints, length: L, segLen: body.segLen, tailAmp: 0.15, tailPhase: 0.6, finPhase: 0, squash: 1, eyes: 'side', baseSegLen: body.segLen, haze: 0, centre: { x: 160, y: 110 } }, look, null, time);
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
};

describe('drawing the fish from its genome', () => {
  it('draws every fry alike, and shows the genome more as the fish grows', () => {
    const a = draw('fry', 3, rollGenome(11));
    const b = draw('fry', 3, rollGenome(99));
    expect(Array.from(a.px)).toEqual(Array.from(b.px));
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
    const PAPER = 1;
    const INK = 2;
    for (const facing of [1, -1] as const) {
      const pale = draw('adult', 30, { ...WILD, scales: 'none', lateral: 'none' }, facing);
      const paleBars = draw('adult', 30, { ...WILD, scales: 'none', lateral: 'none', pattern: 'bars', markStrength: 1 }, facing);
      expect(count(paleBars, INK) - count(pale, INK)).toBeGreaterThan(40);
      const dark = draw('adult', 30, { ...WILD, scales: 'none', lateral: 'none', tone: 1 }, facing);
      const darkBars = draw('adult', 30, { ...WILD, scales: 'none', lateral: 'none', tone: 1, pattern: 'bars', markStrength: 1 }, facing);
      expect(count(darkBars, PAPER) - count(dark, PAPER)).toBeGreaterThan(40);
      // A dark body draws its outline in ink, with a pale rim inside, and the same silhouette as a pale one.
      const a = inked(pale);
      const b = inked(dark);
      expect([b.minX, b.maxX, b.minY, b.maxY]).toEqual([a.minX, a.maxX, a.minY, a.maxY]);
      // The eye keeps its pale ring on a dark head.
      const head = facing > 0 ? a.maxX : a.minX;
      let paperNearEye = 0;
      for (let y = a.minY; y <= a.maxY; y++)
        for (let x = head - facing * 14; x !== head; x += facing) if (dark.px[y * dark.w + x] === PAPER) paperNearEye++;
      expect(paperNearEye).toBeGreaterThan(12);
    }
  });

  it('keeps the markings on the fish as it swims: they move with the body, not the screen', () => {
    const g: Genome = { ...WILD, pattern: 'spots', tone: 0.5 };
    // Shifted by whole pixels, the same fish is drawn exactly the same.
    const a = draw('adult', 30, g);
    const r = new Raster(320, 220);
    r.clear(CLEAR);
    const L = lengthFor(30);
    const body = new FishBody(160 + L / 2 + 7, 110 + 5, L, 0, 7);
    drawFish(r, { joints: body.joints, length: L, segLen: body.segLen, tailAmp: 0.15, tailPhase: 0.6, finPhase: 0, squash: 1, eyes: 'side', baseSegLen: body.segLen, haze: 0, centre: { x: 167, y: 115 } }, { stage: 'adult', form: null, illness: { ich: 0, finrot: 0, swimBladder: 0 }, health: 1, dead: false, fade: 0, seed: 5, gulp: 0, genome: g }, null, 0);
    let same = 0;
    let total = 0;
    for (let y = 0; y < 200; y++)
      for (let x = 0; x < 300; x++) {
        const p = a.px[y * 320 + x];
        if (!p) continue;
        total++;
        if (r.px[(y + 5) * 320 + x + 7] === p) same++;
      }
    expect(same / total).toBeGreaterThan(0.97);
  });
});
