/**
 * A contact sheet of the art library, for looking at while drawing: each
 * entry at the size the tank draws it, shown at 3 screen pixels a tank pixel
 * as on a phone, and enlarged beside it, with its id, in the tank's colours.
 * Usage: npx vite-node scripts/artSheet.ts <out.png> [--scale 8] [--ids nigiri,maki] [--size 14] [--cols 6]
 *   [--file drawings.json]  draws entries from a file instead, a list of {id, kind, art: {h, shapes}}
 *   [--raw]                 leaves out the rasteriser's cleanup, to compare
 *   [--ascii]               also prints each entry's rows, light as a block, dark as a space and clear as a dot
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { LIBRARY } from '../src/art/library';
import type { ArtEntry } from '../src/art/library';
import { ART_SIZE } from '../src/art/look';
import { rasterise } from '../src/art/shapes';
import { drawText, textWidth } from '../src/render/font';
import { INK, PAPER, Raster } from '../src/render/raster';
import { drawRows, rowsSize } from '../src/render/sprite';
import { MOODS } from '../src/render/palette';
import { encodePng } from './png';

const args = process.argv.slice(2);
const out = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? 'art-sheet.png';
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const scale = Number(opt('scale') ?? 8);
const ids = opt('ids')?.split(',');
const forced = opt('size') ? Number(opt('size')) : null;
const cols = Number(opt('cols') ?? 6);
const SMALL = 3;

const file = opt('file');
const source: ArtEntry[] = file ? (JSON.parse(readFileSync(file, 'utf8')) as ArtEntry[]) : LIBRARY;
const entries = source.filter((e) => !ids || ids.includes(e.id));
const tiles = entries.map((e) => {
  const rows = rasterise(e.art, forced ?? ART_SIZE[e.kind], { doors: e.kind === 'decor', raw: args.includes('--raw') });
  return { e, rows, ...rowsSize(rows) };
});
if (args.includes('--ascii'))
  for (const t of tiles) {
    console.log(`${t.e.id} ${t.w}x${t.h}`);
    for (const row of t.rows) console.log(`  ${row.replace(/-/g, ' ').replace(/#/g, '\u2588').replace(/\./g, '\u00b7')}`);
  }
const cellW = Math.max(...tiles.map((t) => t.w * (scale + SMALL) + 12), 90);
const cellH = Math.max(...tiles.map((t) => t.h * scale)) + 20;
const W = cols * cellW + 8;
const H = Math.ceil(tiles.length / cols) * cellH + 8;
const r = new Raster(W, H);
r.clear(PAPER);
tiles.forEach((t, k) => {
  const x = 6 + (k % cols) * cellW;
  const y = 4 + Math.floor(k / cols) * cellH;
  drawText(r, t.e.id.toUpperCase().slice(0, 18), x, y, INK);
  const label = `${t.w}X${t.h}`;
  drawText(r, label, x + cellW - 10 - textWidth(label), y, INK);
  drawRows(r, t.rows, x, y + 10, scale);
  // At three screen pixels a tank pixel, as on a phone.
  drawRows(r, t.rows, x + t.w * scale + 8, y + 10, SMALL);
});
const pal = MOODS.day;
const rgb = new Uint8Array(W * H * 3);
for (let i = 0; i < W * H; i++) {
  const c = r.px[i] === INK ? pal.ink : pal.paper;
  rgb.set(c, i * 3);
}
writeFileSync(out, encodePng(W, H, rgb));
console.log(`wrote ${out}: ${tiles.length} entries, ${W}x${H}`);
