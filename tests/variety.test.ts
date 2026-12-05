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

describe('drawing the fish from its genome', () => {
  const draw = (stage: Stage, growth: number, genome: Genome | null, facing: 1 | -1 = 1): Raster => {
    const r = new Raster(240, 160);
    r.clear(CLEAR);
    const L = lengthFor(growth);
    const body = new FishBody(120 + (facing * L) / 2, 80, L, facing > 0 ? 0 : Math.PI, 7);
    const look: FishLook = { stage, form: null, illness: { ich: 0, finrot: 0, swimBladder: 0 }, health: 1, dead: false, fade: 0, seed: 5, gulp: 0, genome };
    drawFish(r, { joints: body.joints, length: L, segLen: body.segLen, tailAmp: 0.15, tailPhase: 0.6, finPhase: 0, squash: 1, eyes: 'side', baseSegLen: body.segLen, haze: 0, centre: { x: 120, y: 80 } }, look, null, 0);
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
    const sail: Genome = { ...rollGenome(5), tail: 'round', tailLength: 0.8, dorsal: 'sail', finLength: 1.4, back: 0, belly: 0, depth: 1 };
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
