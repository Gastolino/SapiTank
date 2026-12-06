/**
 * Drawing a wished thing's sprite: rows of codes, one character a cell.
 * '#' light, '-' dark, ':' a fine checker, '+' a light dot every other pixel,
 * '.' clear, and 'o' a home's doorway, dark. Dark cells are drawn, so a thing
 * has a body that hides what stands behind it. The checker and the dots are
 * counted from the sprite's own corner, so a pattern sits on the thing the
 * same way wherever it stands, as a drawing's own patterns do.
 */
import { INK, PAPER } from './raster';
import type { Pixel, Raster } from './raster';

/** The codes a sprite may hold. */
export const SPRITE_CODES = '#-:+.o';

/** Whether a sprite cell is part of the thing: anything but clear. A snail climbs it; it hides what is behind. */
export const solidCell = (c: string | undefined): boolean => c !== undefined && c !== '.' && c !== ' ';

/** Whether a sprite cell is light: what counts as ink, as the old sprites' '#' did. */
export const lightCell = (c: string | undefined): boolean => c === '#';

/**
 * The pixel a code shows at (i, j), counted in pixels from the sprite's
 * corner, or null where it is clear. `light` and `dark` swap on a pressed
 * button.
 */
export const codePixel = (c: string | undefined, i: number, j: number, light: Pixel = INK, dark: Pixel = PAPER): Pixel | null => {
  switch (c) {
    case '#':
      return light;
    case '-':
    case 'o':
      return dark;
    case ':':
      return (i + j) % 2 === 0 ? light : dark;
    case '+':
      return i % 2 === 0 && j % 2 === 0 ? light : dark;
    default:
      return null;
  }
};

/** Draws rows of codes with their top left at (ox, oy), each cell `px` pixels square. */
export const drawRows = (r: Raster, rows: string[], ox: number, oy: number, px: number, light: Pixel = INK, dark: Pixel = PAPER): void => {
  const h = rows.length;
  const w = rows.reduce((m, row) => Math.max(m, row.length), 0);
  const x0 = Math.round(ox);
  const y0 = Math.round(oy);
  for (let j = 0; j < h * px; j++) {
    const row = rows[Math.floor(j / px)];
    if (!row) continue;
    for (let i = 0; i < w * px; i++) {
      const v = codePixel(row[Math.floor(i / px)], i, j, light, dark);
      if (v !== null) r.seti(x0 + i, y0 + j, v);
    }
  }
};

/**
 * A dark rim one pixel wide round a sprite drawn one pixel a cell: the clear
 * pixels beside its drawn ones, inside and out, go dark, so a fine drawing's
 * light outline stands clear of busy gravel, plants and light behind it.
 */
export const drawHalo = (r: Raster, rows: string[], ox: number, oy: number, dark: Pixel = PAPER): void => {
  const x0 = Math.round(ox);
  const y0 = Math.round(oy);
  const filled = (i: number, j: number) => solidCell(rows[j]?.[i]);
  const { w, h } = rowsSize(rows);
  for (let j = -1; j <= h; j++)
    for (let i = -1; i <= w; i++) {
      if (filled(i, j)) continue;
      if (filled(i + 1, j) || filled(i - 1, j) || filled(i, j + 1) || filled(i, j - 1)) r.seti(x0 + i, y0 + j, dark);
    }
};

/** A sprite's size in cells. */
export const rowsSize = (rows: string[]): { w: number; h: number } => ({ w: rows.reduce((m, row) => Math.max(m, row.length), 0), h: rows.length });

/**
 * A sprite shrunk to fit `max` cells each way, for a sprite drawn bigger than
 * a place has room for: each cell of the small one takes light if any cell
 * it covers is light, so outlines hold, then a doorway; otherwise it is clear
 * where most of what it covers is clear, and else takes the commonest code.
 */
export const fitRows = (rows: string[], max: number): string[] => {
  const { w, h } = rowsSize(rows);
  if (w <= max && h <= max) return rows;
  const k = Math.max(w, h) / max;
  const W = Math.max(1, Math.round(w / k));
  const H = Math.max(1, Math.round(h / k));
  const out: string[] = [];
  for (let y = 0; y < H; y++) {
    let line = '';
    for (let x = 0; x < W; x++) {
      const counts: Record<string, number> = {};
      let n = 0;
      for (let sy = Math.floor(y * k); sy < Math.min(h, Math.ceil((y + 1) * k)); sy++)
        for (let sx = Math.floor(x * k); sx < Math.min(w, Math.ceil((x + 1) * k)); sx++) {
          const c = rows[sy]?.[sx] ?? '.';
          counts[c] = (counts[c] ?? 0) + 1;
          n++;
        }
      const clear = counts['.'] ?? 0;
      if (counts['#']) line += '#';
      else if (counts.o) line += 'o';
      else if (clear * 2 > n) line += '.';
      else line += ['-', ':', '+'].reduce((best, c) => ((counts[c] ?? 0) > (counts[best] ?? 0) ? c : best), '-');
    }
    out.push(line);
  }
  return out;
};
