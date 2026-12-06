/**
 * The message bottle as the tank draws it: a corked bottle lying on the front
 * gravel, its mouth toward the middle of the tank, in the tank's two colours.
 * Empty, it shows only dark glass with a glint; holding a message, a small
 * swirled paper shows inside, the same whoever wrote it.
 */
import { INK, PAPER, dither } from '../render/raster';
import type { Raster } from '../render/raster';
import { toX } from './geom';
import type { TankGeom } from './geom';
import type { Bottle } from '../world/bottle';

/**
 * The bottle with its mouth to the right: '#' glass, 'g' the inside of the glass, dark with a faint
 * sheen toward the top, 'h' a glint on it, 'c' the cork, '.' clear. With its mouth to the left it
 * is this mirrored.
 */
const SHAPE = [
  '..############..........',
  '.#ghhhhggggggg##........',
  '#ghggggggggggggg##......',
  '#ggggggggggggggg#####ccc',
  '#ggggggggggggggggggggccc',
  '#ggggggggggggggg#####ccc',
  '#gggggggggggggg##.......',
  '.#gggggggggggg##........',
  '..############..........',
];
/** The rolled paper inside, drawn in ink over the dark glass, its curl toward the bottle's base. */
const PAPER_ROLL = ['.########.', '#.#......#', '#..#.....#', '.########.'];

export const BOTTLE_W = SHAPE[0].length;
export const BOTTLE_H = SHAPE.length;

export interface BottleShape {
  /** Top left of the drawing, in tank pixels. */
  x0: number;
  y0: number;
  /** Which way the mouth points: 1 right, -1 left. */
  dir: 1 | -1;
  /** Just outside the cork, where the fish puts its snout to read or write. */
  mouth: { x: number; y: number };
  /** The box a tap on the bottle lands in, a little larger than the drawing for a finger. */
  hit: { x0: number; x1: number; y0: number; y1: number };
}

/** Where the bottle lies: on the front gravel, half sunk in it, its mouth toward the middle of the tank. */
export const bottleShape = (g: TankGeom, b: Pick<Bottle, 'fx'>): BottleShape => {
  const cx = Math.round(toX(g, b.fx));
  const dir: 1 | -1 = b.fx < 0.5 ? 1 : -1;
  const x0 = cx - Math.floor(BOTTLE_W / 2);
  const y0 = g.gravelY - BOTTLE_H + 1;
  const mouth = { x: dir > 0 ? x0 + BOTTLE_W : x0 - 1, y: y0 + Math.floor(BOTTLE_H / 2) };
  return { x0, y0, dir, mouth, hit: { x0: x0 - 4, x1: x0 + BOTTLE_W + 4, y0: y0 - 5, y1: y0 + BOTTLE_H + 3 } };
};

/** Whether a tap at (x, y), in tank pixels, lands on the bottle. */
export const bottleHit = (g: TankGeom, b: Pick<Bottle, 'fx'>, x: number, y: number): boolean => {
  const h = bottleShape(g, b).hit;
  return x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1;
};

/** Draws the bottle, and the paper inside it when it holds a message. */
export const drawBottle = (r: Raster, g: TankGeom, b: Pick<Bottle, 'fx' | 'message'>): void => {
  const sh = bottleShape(g, b);
  const at = (i: number) => (sh.dir > 0 ? i : BOTTLE_W - 1 - i);
  const solid = (i: number, y: number) => (SHAPE[y]?.[i] ?? '.') !== '.';
  // A dark rim round the glass keeps it apart from the speckled gravel it lies in.
  for (let y = -1; y <= BOTTLE_H; y++)
    for (let i = -1; i <= BOTTLE_W; i++) {
      if (solid(i, y)) continue;
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1 && !near; dx++) near = solid(i + dx, y + dy);
      if (near) r.seti(sh.x0 + at(i), sh.y0 + y, PAPER);
    }
  for (let y = 0; y < BOTTLE_H; y++)
    for (let i = 0; i < BOTTLE_W; i++) {
      const c = SHAPE[y][i];
      const px = sh.x0 + at(i);
      const py = sh.y0 + y;
      if (c === '#' || c === 'h') r.seti(px, py, INK);
      // The glass: dark, with a faint sheen of light in its upper half.
      else if (c === 'g') r.seti(px, py, y === 2 && dither(px, py, 4) ? INK : PAPER);
      // The cork is ink with a grain of dark pores.
      else if (c === 'c') r.seti(px, py, (px * 2 + py) % 5 === 0 ? PAPER : INK);
    }
  if (!b.message) return;
  const w = PAPER_ROLL[0].length;
  // The paper lies in the body of the bottle, in the dark below the sheen, its curl toward the base.
  const left = 3;
  for (let y = 0; y < PAPER_ROLL.length; y++)
    for (let i = 0; i < w; i++) if (PAPER_ROLL[y][i] === '#') r.seti(sh.x0 + at(left + i), sh.y0 + 3 + y, INK);
};
