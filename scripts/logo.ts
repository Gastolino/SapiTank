/**
 * Draws the Aquarimo logo as the tank draws everything, in code and in its
 * two colours: a fish placed pixel by pixel in the art library's style (a
 * one-pixel light outline, details in a single pixel's width, no stray
 * pixels), and the name in the game's 3x5 pixel font at two pixels a glyph
 * pixel, as the landing page's title is lettered. Three lockups come out: the fish beside
 * the name, the fish above the name, and the fish alone.
 *
 * Usage: npx vite-node scripts/logo.ts [--svg site/public] [--png out-dir] [--scale 8] [--ascii]
 *   --svg writes logo.svg, logo-stacked.svg and mark.svg, in the tank's colours on a clear ground
 *   --png writes the same three as PNGs on the tank's paper, `scale` screen pixels a logo pixel
 *   --ascii prints each lockup's rows, light as a block, dark as a space and clear as a dot
 *   --appicon writes the iPhone app's icon to the given file: the fish alone, 1024 pixels square, opaque
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { drawTextScaled, textWidth } from '../src/render/font';
import { INK, PAPER, Raster } from '../src/render/raster';
import { drawRows, rowsSize } from '../src/render/sprite';
import { encodePng } from './png';

const args = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

/** The site's two colours, as site.css names them. */
export const PAPER_RGB = '#15101e';
export const INK_RGB = '#dbe9cf';

export const FISH_W = 32;
export const FISH_H = 18;

/**
 * The fish, swimming right, every pixel placed by hand on a 32 by 18 grid, as
 * the library draws its creatures: a one-pixel light outline round a dark
 * body, with the eye, the gill arc, the pectoral fin, a dotted lateral line
 * and the mouth in light on the body. '#' is light, '-' dark and '.' clear.
 */
export const FISH_ROWS: string[] = [
  '................................',
  '..............##................',
  '.............#--##..............',
  '............#-----##............',
  '.##.........##########..........',
  '.#-#......##----------##........',
  '.#--#...##----------#---##......',
  '..#--#.#-----------#------#.....',
  '...#--#--#-#-#-#-#-#---##--#....',
  '....#-#------------#---##--#....',
  '...#--#----------###-------#....',
  '..#--#.#-------##--#----###.....',
  '.#--#...##----------#---##......',
  '.#-#......##----------##........',
  '.##.........##########..........',
  '.............#---##.............',
  '..............#-#...............',
  '...............#................',
];

/** The fish as rows of sprite codes, with nothing clear trimmed, so the lockups can place it. */
export const fishRows = (): string[] => FISH_ROWS;

export const NAME = 'AQUARIMO';
export const NAME_SCALE = 2;

const nameW = textWidth(NAME) * NAME_SCALE;
const nameH = 5 * NAME_SCALE;

/** A raster as rows of sprite codes: '#' ink, '-' paper, '.' clear. */
const rowsOf = (r: Raster): string[] => {
  const rows: string[] = [];
  for (let y = 0; y < r.h; y++) {
    let row = '';
    for (let x = 0; x < r.w; x++) {
      const v = r.px[y * r.w + x];
      row += v === INK ? '#' : v === PAPER ? '-' : '.';
    }
    rows.push(row);
  }
  return rows;
};

/** The fish beside the name, the name centred on the fish's height. */
export const wideLogo = (): string[] => {
  const fish = fishRows();
  const gap = 6;
  const r = new Raster(FISH_W + gap + nameW, FISH_H);
  drawRows(r, fish, 0, 0, 1);
  drawTextScaled(r, NAME, FISH_W + gap, Math.floor((FISH_H - nameH) / 2), NAME_SCALE);
  return rowsOf(r);
};

/** The fish above the name, both centred. */
export const stackedLogo = (): string[] => {
  const fish = fishRows();
  const gap = 4;
  const w = Math.max(FISH_W, nameW);
  const r = new Raster(w, FISH_H + gap + nameH);
  drawRows(r, fish, Math.floor((w - FISH_W) / 2), 0, 1);
  drawTextScaled(r, NAME, Math.floor((w - nameW) / 2), FISH_H + gap, NAME_SCALE);
  return rowsOf(r);
};

/** The fish alone, centred in a square by what it draws, for an icon. */
export const markLogo = (): string[] => {
  const fish = fishRows();
  const cols = fish[0].split('').map((_, x) => fish.some((row) => row[x] !== '.'));
  const left = cols.indexOf(true);
  const right = cols.lastIndexOf(true);
  const n = FISH_W;
  const r = new Raster(n, n);
  drawRows(r, fish, Math.floor((n - (right - left + 1)) / 2) - left, Math.floor((n - FISH_H) / 2), 1);
  return rowsOf(r);
};

/** Rows as an SVG: one path for the light pixels and one for the dark, runs of a row joined, the clear ones left clear. */
export const rowsToSvg = (rows: string[], ground: string | null = null): string => {
  const { w, h } = rowsSize(rows);
  const path = (code: string): string => {
    let d = '';
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (rows[y][x] !== code) continue;
        let run = 1;
        while (rows[y][x + run] === code) run++;
        d += `M${x} ${y}h${run}v1h-${run}z`;
        x += run - 1;
      }
    return d;
  };
  const dark = path('-');
  const light = path('#');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" shape-rendering="crispEdges">` +
    (ground ? `<rect width="${w}" height="${h}" fill="${ground}"/>` : '') +
    (dark ? `<path fill="${PAPER_RGB}" d="${dark}"/>` : '') +
    `<path fill="${INK_RGB}" d="${light}"/></svg>\n`
  );
};

/** Rows as a PNG on the tank's paper, `scale` screen pixels a logo pixel, with a margin of `pad` logo pixels. */
export const rowsToPng = (rows: string[], scale: number, pad = 4): Buffer => {
  const { w, h } = rowsSize(rows);
  const W = (w + pad * 2) * scale;
  const H = (h + pad * 2) * scale;
  const rgb = new Uint8Array(W * H * 3);
  const paper = [0x15, 0x10, 0x1e];
  const ink = [0xdb, 0xe9, 0xcf];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const c = rows[Math.floor(y / scale) - pad]?.[Math.floor(x / scale) - pad];
      const v = c === '#' ? ink : paper;
      rgb.set(v, (y * W + x) * 3);
    }
  return encodePng(W, H, rgb);
};

const lockups: [string, string[]][] = [
  ['logo', wideLogo()],
  ['logo-stacked', stackedLogo()],
  ['mark', markLogo()],
];

if (args.includes('--ascii'))
  for (const [name, rows] of lockups) {
    const { w, h } = rowsSize(rows);
    console.log(`${name} ${w}x${h}`);
    for (const row of rows) console.log(`  ${row.replace(/-/g, ' ').replace(/#/g, '█').replace(/\./g, '·')}`);
  }

const svgDir = opt('svg');
if (svgDir) {
  mkdirSync(svgDir, { recursive: true });
  for (const [name, rows] of lockups) writeFileSync(join(svgDir, `${name}.svg`), rowsToSvg(rows));
}

const pngDir = opt('png');
if (pngDir) {
  mkdirSync(pngDir, { recursive: true });
  const scale = Number(opt('scale') ?? 8);
  for (const [name, rows] of lockups) writeFileSync(join(pngDir, `${name}.png`), rowsToPng(rows, scale));
}

/**
 * The iPhone app's icon: the fish alone on the tank's paper, 1024 pixels square
 * and opaque, as the App Store requires, at the largest whole scale that leaves
 * three logo pixels of margin; iOS rounds the corners itself.
 */
export const appIconPng = (): Buffer => {
  const rows = markLogo();
  const { w } = rowsSize(rows);
  const SIZE = 1024;
  const scale = Math.floor(SIZE / (w + 6));
  const off = Math.floor((SIZE - w * scale) / 2);
  const rgb = new Uint8Array(SIZE * SIZE * 3);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const c = rows[Math.floor((y - off) / scale)]?.[Math.floor((x - off) / scale)];
      rgb.set(c === '#' && y >= off && x >= off ? [0xdb, 0xe9, 0xcf] : [0x15, 0x10, 0x1e], (y * SIZE + x) * 3);
    }
  return encodePng(SIZE, SIZE, rgb);
};

const iconFile = opt('appicon');
if (iconFile) writeFileSync(iconFile, appIconPng());
