/**
 * The message bottle as the tank draws it: a corked bottle standing on the front
 * gravel and leaning toward the middle of the tank, a spiral shell, a scallop and
 * a starfish at its foot, in the tank's two colours. Empty, it shows only dark
 * glass with a glint; holding a message, a rolled paper stands inside, light
 * against the dark glass, the same whoever wrote it.
 */
import { INK, PAPER, dither } from '../render/raster';
import type { Raster } from '../render/raster';
import { toX } from './geom';
import type { TankGeom } from './geom';
import type { Bottle } from '../world/bottle';

/**
 * The bottle leaning right: '#' and 'h' light (glass, a glint, the shells' lines), 'o' dark (the
 * inside of the glass and of the shells), 'c' the cork, 'q' a little sand settled in the glass,
 * ':' the starfish, '.' clear. Leaning left it is this mirrored. The owner chose this drawing on
 * 6 December 2026 from six made after a picture of theirs.
 */
const EMPTY = [
  '...............ccccc..........',
  '...............ccccc..........',
  '..............#ccc#...........',
  '..............#ccc#...........',
  '..............#ooo#...........',
  '..............#hoo#...........',
  '..............#hoo#...........',
  '.............#ooo#............',
  '.............#ooo#............',
  '............#ooooo#...........',
  '...........#ooooooo#..........',
  '..........#ooooooooh#.........',
  '........##hooooooooo#.........',
  '........#ohooooooooo#.........',
  '........#ohooooooooo#.........',
  '........#ohooooooooo#.........',
  '........#ohooooooooo#.........',
  '.......#ohooooooooo#..........',
  '...#####ooooooooooo#..........',
  '.##oooo#ooooooooooo#....#.....',
  '#oo###o#ooooooooooo#...#:#....',
  '#o#ooo#o#o#####oooo#...#:#....',
  '#o#o#oo#o#o#o#o#oo#..##:::##..',
  '#o#oo#o##o#o#o#o#o#...#:::#...',
  '#oo##oo##o#o#o#o#o#....#:#....',
  '.#ooooo#q#o#o#o#qq#...#:.:#...',
  '..################....#...#...',
  '...........#.#................',
];
/** The same bottle holding a message: a rolled paper stands in it, its curl at the top. */
const FULL = [
  '...............ccccc..........',
  '...............ccccc..........',
  '..............#ccc#...........',
  '..............#ccc#...........',
  '..............#ooo#...........',
  '..............#hoo#...........',
  '..............#hoo#...........',
  '.............#ooo#............',
  '.............#ooo#............',
  '............#ooooo#...........',
  '...........#ooooooo#..........',
  '..........#ooooooooh#.........',
  '........##hooooooooo#.........',
  '........#ohoo###oooo#.........',
  '........#oho#ooo#ooo#.........',
  '........#oho#o#o#ooo#.........',
  '........#oho#oo##ooo#.........',
  '.......#oho#####ooo#..........',
  '...#####ooo###o#ooo#..........',
  '.##oooo#ooo###o#ooo#....#.....',
  '#oo###o#ooo###o#ooo#...#:#....',
  '#o#ooo#o#o######ooo#...#:#....',
  '#o#o#oo#o#o#o#o#oo#..##:::##..',
  '#o#oo#o##o#o#o#o#o#...#:::#...',
  '#oo##oo##o#o#o#o#o#....#:#....',
  '.#ooooo#q#o#o#o#qq#...#:.:#...',
  '..################....#...#...',
  '...........#.#................',
];

export const BOTTLE_W = EMPTY[0].length;
export const BOTTLE_H = EMPTY.length;
/** How many of its bottom rows sit in the gravel. */
const SINK = 2;
/** The cork's columns and rows in the drawing, where the fish noses it. */
const CORK = (() => {
  let x0 = BOTTLE_W;
  let x1 = -1;
  let y0 = BOTTLE_H;
  let y1 = -1;
  EMPTY.forEach((row, y) =>
    [...row].forEach((c, x) => {
      if (c !== 'c') return;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }),
  );
  return { x0, x1, y0, y1 };
})();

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

/** Where the bottle stands: on the front gravel, its foot sunk in it, leaning toward the middle of the tank, its cork that way. */
export const bottleShape = (g: TankGeom, b: Pick<Bottle, 'fx'>): BottleShape => {
  const cx = Math.round(toX(g, b.fx));
  const dir: 1 | -1 = b.fx < 0.5 ? 1 : -1;
  const x0 = cx - Math.floor(BOTTLE_W / 2);
  const y0 = g.gravelY + SINK - (BOTTLE_H - 1);
  // Just beside the cork, on the side it leans toward, halfway down it.
  const mouth = { x: dir > 0 ? x0 + CORK.x1 + 1 : x0 + (BOTTLE_W - 1 - CORK.x1) - 1, y: y0 + CORK.y1 + 2 };
  return { x0, dir, y0, mouth, hit: { x0: x0 - 3, x1: x0 + BOTTLE_W + 3, y0: y0 - 4, y1: y0 + BOTTLE_H + 2 } };
};

/** Whether a tap at (x, y), in tank pixels, lands on the bottle. */
export const bottleHit = (g: TankGeom, b: Pick<Bottle, 'fx'>, x: number, y: number): boolean => {
  const h = bottleShape(g, b).hit;
  return x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1;
};

/** Draws the bottle, and the paper inside it when it holds a message. */
export const drawBottle = (r: Raster, g: TankGeom, b: Pick<Bottle, 'fx' | 'message'>): void => {
  const sh = bottleShape(g, b);
  const rows = b.message ? FULL : EMPTY;
  const at = (i: number) => (sh.dir > 0 ? i : BOTTLE_W - 1 - i);
  const solid = (i: number, y: number) => (rows[y]?.[i] ?? '.') !== '.';
  // A dark rim round it all keeps it apart from the speckled gravel it stands in.
  for (let y = -1; y <= BOTTLE_H; y++)
    for (let i = -1; i <= BOTTLE_W; i++) {
      if (solid(i, y)) continue;
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1 && !near; dx++) near = solid(i + dx, y + dy);
      if (near) r.seti(sh.x0 + at(i), sh.y0 + y, PAPER);
    }
  for (let y = 0; y < BOTTLE_H; y++)
    for (let i = 0; i < BOTTLE_W; i++) {
      const c = rows[y][i];
      const px = sh.x0 + at(i);
      const py = sh.y0 + y;
      if (c === '#' || c === 'h') r.seti(px, py, INK);
      else if (c === 'o') r.seti(px, py, PAPER);
      // The cork is light with a grain of dark pores.
      else if (c === 'c') r.seti(px, py, (px * 2 + py) % 5 === 0 ? PAPER : INK);
      // A little sand settled in the glass, and the starfish's speckle.
      else if (c === 'q') r.seti(px, py, dither(px, py, 2) ? INK : PAPER);
      else if (c === ':') r.seti(px, py, dither(px, py, 8) ? INK : PAPER);
    }
};
