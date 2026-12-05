/**
 * What a fish is born with, beyond its personality: the shape of its body and
 * fins. It is fixed at hatching, drawn from the egg's seed with a generator of
 * its own, so it costs the world's random sequence nothing and a saved fish
 * that predates it gets the same genome every time it is loaded. Common, wild
 * shapes come up often and the fancy ones seldom. Nothing here is ever shown as
 * a number: the owner only sees the fish.
 */
import type { Genes } from './types';

export type TailShape = 'round' | 'square' | 'forked' | 'deepfork' | 'spade' | 'lyre' | 'sword' | 'veil';
export type DorsalShape = 'round' | 'low' | 'spiny' | 'split' | 'sail';

export interface Genome {
  /** How deep the body is for its length, as a factor on the stage's usual depth: 0.75 to 1.45. */
  depth: number;
  /** How far the back arches above the line of the body: 0 flat to 1 humped. */
  back: number;
  /** How far the belly hangs below it: 0 lean to 1 pot-bellied. */
  belly: number;
  /** Where along the body it is deepest, as a fraction of its length from the snout: 0.25 to 0.5. */
  deepest: number;
  tail: TailShape;
  /** Length of the tail fin, as a factor: 0.8 to 1.4. */
  tailLength: number;
  dorsal: DorsalShape;
  /** Height of the dorsal and anal fins, as a factor: 0.8 to 1.4. */
  finLength: number;
}

const TAILS: [TailShape, number][] = [
  ['round', 25],
  ['square', 20],
  ['forked', 20],
  ['deepfork', 10],
  ['spade', 10],
  ['lyre', 6],
  ['sword', 5],
  ['veil', 4],
];

const DORSALS: [DorsalShape, number][] = [
  ['round', 35],
  ['low', 25],
  ['spiny', 15],
  ['split', 15],
  ['sail', 10],
];

/** A small generator of its own (mulberry32), so a genome never draws on the world's random numbers. */
const generator = (seed: number): (() => number) => {
  let a = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const pick = <T>(r: number, table: [T, number][]): T => {
  const total = table.reduce((a, [, w]) => a + w, 0);
  let x = r * total;
  for (const [v, w] of table) {
    x -= w;
    if (x < 0) return v;
  }
  return table[table.length - 1][0];
};

/** A value in [lo, hi], more often near the middle: the mean of two draws. */
const mid = (rnd: () => number, lo: number, hi: number): number => lo + ((rnd() + rnd()) / 2) * (hi - lo);

/** The genome an egg's seed gives. */
export const rollGenome = (seed: number): Genome => {
  const rnd = generator(seed);
  return {
    depth: mid(rnd, 0.75, 1.45),
    back: rnd() ** 1.6,
    belly: rnd() ** 1.6,
    deepest: mid(rnd, 0.25, 0.5),
    tail: pick(rnd(), TAILS),
    tailLength: mid(rnd, 0.8, 1.4),
    dorsal: pick(rnd(), DORSALS),
    finLength: mid(rnd, 0.8, 1.4),
  };
};

/** A fish's genome: the one its egg carries, or the one its seed gives. */
export const genomeOf = (genes: Pick<Genes, 'seed' | 'genome'>): Genome => genes.genome ?? rollGenome(genes.seed);
