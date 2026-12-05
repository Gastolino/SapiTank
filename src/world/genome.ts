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
export type Pattern = 'none' | 'bars' | 'stripes' | 'spots' | 'saddle' | 'eyebar' | 'bellyline' | 'mottled' | 'finspots';
export type Scales = 'none' | 'fine' | 'coarse' | 'diamond';
export type Lateral = 'none' | 'dotted' | 'solid';
export type Mouth = 'up' | 'level' | 'down';
/** Barbels hanging from the mouth: a short pair, a long pair, both, or long whiskers trailing back. */
export type Barbels = 'none' | 'stub' | 'long' | 'double' | 'whisker';
export type HeadShape = 'round' | 'pointed' | 'blunt';
export type PelvicShape = 'small' | 'feelers';
export type Membrane = 'clear' | 'dotted';
export type FinBands = 'none' | 'band' | 'bands' | 'edge';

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

  // Markings, in two colours: marks on the body's own tone.
  pattern: Pattern;
  /** How many marks: bars, saddles and stripes, and how thickly spots lie: 2 to 8. */
  marks: number;
  /** How large each mark is: 0 small to 1 large. */
  markSize: number;
  /** How strongly the marks show: 0 faint to 1 solid. */
  markStrength: number;
  /** The body's tone: 0 pale to 1 dark. A dark body shows its marks pale. */
  tone: number;
  scales: Scales;
  lateral: Lateral;
  /** A dark eyespot ringed with pale at the base of the tail. */
  tailSpot: boolean;

  // The face.
  /** Eye size, as a factor: 0.8 to 1.5. */
  eye: number;
  /** Where the eye sits on the head: -0.6 low to 1 high. */
  eyeHeight: number;
  /** A ring round the eye. */
  eyeRing: boolean;
  /** Which way the mouth is set: turned up to the surface, level, or down to the floor. */
  mouth: Mouth;
  barbels: Barbels;
  /** How thick the lips are, 0 to 1; they show only on a behemoth. */
  lips: number;

  // More of the body and fins.
  head: HeadShape;
  /** How thick the body is where the tail fin joins it: 0 slim to 1 thick. */
  tailBase: number;
  /** Small pelvic fins, or long thread-like feelers. */
  pelvic: PelvicShape;
  /** Size of the pectoral fin, as a factor: 0.75 to 1.45. */
  pectoral: number;
  /** Clear fins, or fins whose membrane is dotted between the rays. */
  membrane: Membrane;
  /** Bands across the dorsal, anal and tail fins: none, one, two, or a dark edge. */
  finBands: FinBands;

  // How it swims, as it is drawn: the body and the brain move every fish alike.
  /** How wide its tail beats, as a factor on the drawn wave: 0.75 to 1.3. */
  beat: number;
  /** How quickly its tail beats, as a factor on the drawn wave: 0.8 to 1.25. */
  beatSpeed: number;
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

const PATTERNS: [Pattern, number][] = [
  ['none', 20],
  ['bars', 18],
  ['spots', 15],
  ['stripes', 12],
  ['saddle', 9],
  ['bellyline', 8],
  ['eyebar', 7],
  ['mottled', 6],
  ['finspots', 5],
];

const SCALES: [Scales, number][] = [
  ['fine', 40],
  ['coarse', 25],
  ['none', 20],
  ['diamond', 15],
];

const LATERALS: [Lateral, number][] = [
  ['dotted', 55],
  ['none', 25],
  ['solid', 20],
];

const MOUTHS: [Mouth, number][] = [
  ['level', 60],
  ['up', 22],
  ['down', 18],
];

const BARBELS: [Barbels, number][] = [
  ['none', 72],
  ['stub', 12],
  ['long', 7],
  ['double', 5],
  ['whisker', 4],
];

const HEADS: [HeadShape, number][] = [
  ['round', 50],
  ['pointed', 30],
  ['blunt', 20],
];

const PELVICS: [PelvicShape, number][] = [
  ['small', 88],
  ['feelers', 12],
];

const MEMBRANES: [Membrane, number][] = [
  ['clear', 80],
  ['dotted', 20],
];

const FIN_BANDS: [FinBands, number][] = [
  ['none', 65],
  ['band', 15],
  ['edge', 12],
  ['bands', 8],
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
    // Drawn after the shape, so the shape of a fish saved before markings existed stays as it was.
    pattern: pick(rnd(), PATTERNS),
    marks: mid(rnd, 2, 8),
    markSize: rnd(),
    markStrength: mid(rnd, 0, 1),
    tone: rnd() ** 2,
    scales: pick(rnd(), SCALES),
    lateral: pick(rnd(), LATERALS),
    tailSpot: rnd() < 0.12,
    eye: mid(rnd, 0.8, 1.5),
    eyeHeight: mid(rnd, -0.6, 1),
    eyeRing: rnd() < 0.1,
    mouth: pick(rnd(), MOUTHS),
    barbels: pick(rnd(), BARBELS),
    lips: rnd() ** 2,
    head: pick(rnd(), HEADS),
    tailBase: mid(rnd, 0, 1),
    pelvic: pick(rnd(), PELVICS),
    pectoral: mid(rnd, 0.75, 1.45),
    membrane: pick(rnd(), MEMBRANES),
    finBands: pick(rnd(), FIN_BANDS),
    beat: mid(rnd, 0.75, 1.3),
    beatSpeed: mid(rnd, 0.8, 1.25),
  };
};

/** A fish's genome: the one its egg carries, or the one its seed gives. */
export const genomeOf = (genes: Pick<Genes, 'seed' | 'genome'>): Genome => genes.genome ?? rollGenome(genes.seed);
