/**
 * How a wished thing looks at each place it is drawn. A thing drawn in shapes
 * is rasterised afresh at the size each place needs, so it is crisp falling
 * through the water, standing in the tank, grown into a home for the fish and
 * shrunk onto the HUD; the rasters are kept, a few sizes for each drawing. A
 * thing drawn as a sprite only, as every thing was before shapes, is drawn
 * from its sprite, shrunk where a place is smaller than it.
 */
import type { WishCoral, WishKind } from '../world/types';
import { coralThumb } from './coral';
import { coralTypeOf } from '../world/coral';
import { lengthFor } from '../world/biology';
import { drawRows, fitRows, rowsSize } from '../render/sprite';
import { INK, PAPER } from '../render/raster';
import type { Pixel, Raster } from '../render/raster';
import { rasterise } from './shapes';
import type { Drawing } from './shapes';

/**
 * The size each kind of thing drawn in shapes takes in the tank, in tank
 * pixels along its longer side, one cell a pixel: food and games small and
 * plain, as an icon says a whole thing in a dozen pixels; things that stand
 * in the tank or hang on its glass big enough for detail and texture.
 */
export const ART_SIZE: Record<WishKind, number> = { food: 16, game: 16, decor: 28, thing: 28 };

/**
 * The size a drawn food falls at, in tank pixels: about a third of the fish's
 * length and some, from 11 beside a fry of 10 to the kind's 16 once the fish
 * is a juvenile of 26; below 11 a drawing stops reading as the thing.
 */
export const foodArtSize = (growth: number): number => Math.round(Math.max(11, Math.min(ART_SIZE.food, lengthFor(growth) * 0.35 + 7)));

/**
 * The biggest a sprite drawn as rows was before shapes, in cells. Such a
 * sprite stands in the tank at two pixels a cell, as it always did; a finer
 * one, bigger than this, at one.
 */
export const OLD_SPRITE = 14;

/** What a place needs to draw a wished thing: its kind, its sprite, and its drawing where it has one. */
export interface Look {
  kind: WishKind;
  sprite: string[];
  frame2?: string[];
  drawing?: Drawing;
  /** A coral is grown afresh at each size from its type and its id, as the tank grows it. */
  coral?: WishCoral;
  id?: number;
}

/**
 * A coral's rows to fit a square, full grown, where the thing is a coral this
 * build knows; else null. Its branches grow in pixels, so a coral grown smaller
 * than a wished decoration has hardly any: it is grown at that size at least,
 * and shrunk to fit, light winning, as a big sprite is.
 */
const coralWithin = (look: Look, size: number): string[] | null => {
  const type = coralTypeOf(look);
  if (!type || look.id === undefined) return null;
  const n = Math.max(1, Math.floor(size));
  return n >= ART_SIZE.decor ? coralThumb(type, look.id, n) : fitRows(coralThumb(type, look.id, ART_SIZE.decor), n);
};

const cache = new WeakMap<Drawing, Map<string, string[]>>();

/** A drawing's rows at a size, kept for the next frame. A doorway is one only in a decoration. */
export const drawingRows = (d: Drawing, size: number, doors: boolean): string[] => {
  let sizes = cache.get(d);
  if (!sizes) cache.set(d, (sizes = new Map()));
  const key = `${Math.round(size)}:${doors ? 1 : 0}`;
  let rows = sizes.get(key);
  if (!rows) {
    rows = rasterise(d, size, { doors });
    // A few sizes a drawing: a home that grows with the fish asks for a new one now and then.
    if (sizes.size > 8) sizes.delete(sizes.keys().next().value!);
    sizes.set(key, rows);
  }
  return rows;
};

/** A thing's rows at most `max` cells each way: its drawing rasterised to fit, or its sprite, shrunk where it is bigger. */
export const rowsWithin = (look: Look, max: number, frame = 0): string[] => {
  const coral = coralWithin(look, Math.min(max, ART_SIZE[look.kind] * 2));
  if (coral) return coral;
  if (look.drawing) return drawingRows(look.drawing, Math.min(max, ART_SIZE[look.kind] * 2), look.kind === 'decor');
  return fitRows(frame && look.frame2 ? look.frame2 : look.sprite, max);
};

/**
 * A thing's rows to fill a square `size` pixels across, and the pixels a cell
 * takes: a drawing rasterised to the size, one pixel a cell; a sprite drawn as
 * rows grown by whole pixels up to `maxPx` where it is small (rounded or
 * floored as the place always drew it), and shrunk where it is too big.
 */
export const fitLook = (look: Look, size: number, maxPx = Infinity, round = false, frame = 0): { rows: string[]; px: number } => {
  const n = Math.max(1, Math.floor(size));
  if (look.drawing || coralWithin(look, n)) return { rows: rowsWithin(look, n), px: 1 };
  const rows = fitRows(frame && look.frame2 ? look.frame2 : look.sprite, n);
  const big = Math.max(rows.length, ...rows.map((r) => r.length));
  const grow = round ? Math.round(size / big) : Math.floor(size / big);
  return { rows, px: Math.max(1, Math.min(maxPx, grow)) };
};

/** Draws a thing fitted to a square `size` pixels across, centred on (cx, cy). */
export const drawLook = (r: Raster, look: Look, cx: number, cy: number, size: number, opts: { maxPx?: number; round?: boolean; frame?: number; light?: Pixel; dark?: Pixel } = {}): void => {
  const { rows, px } = fitLook(look, size, opts.maxPx, opts.round, opts.frame);
  const { w, h } = rowsSize(rows);
  drawRows(r, rows, Math.round(cx - (w * px) / 2), Math.round(cy - (h * px) / 2), px, opts.light ?? INK, opts.dark ?? PAPER);
};
