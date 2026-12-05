import { INK } from './raster';
import type { Pixel, Raster } from './raster';

/** A 3x5 pixel font. Each glyph is five rows of three characters. The site's web font is made from these too. */
export const GLYPHS: Record<string, string> = {
  A: '.#. #.# ### #.# #.#',
  B: '##. #.# ##. #.# ##.',
  C: '.## #.. #.. #.. .##',
  D: '##. #.# #.# #.# ##.',
  E: '### #.. ##. #.. ###',
  F: '### #.. ##. #.. #..',
  G: '.## #.. #.# #.# .##',
  H: '#.# #.# ### #.# #.#',
  I: '### .#. .#. .#. ###',
  J: '..# ..# ..# #.# .#.',
  K: '#.# #.# ##. #.# #.#',
  L: '#.. #.. #.. #.. ###',
  M: '#.# ### ### #.# #.#',
  N: '##. #.# #.# #.# #.#',
  O: '.#. #.# #.# #.# .#.',
  P: '##. #.# ##. #.. #..',
  Q: '.#. #.# #.# ##. .##',
  R: '##. #.# ##. #.# #.#',
  S: '.## #.. .#. ..# ##.',
  T: '### .#. .#. .#. .#.',
  U: '#.# #.# #.# #.# ###',
  V: '#.# #.# #.# #.# .#.',
  W: '#.# #.# ### ### #.#',
  X: '#.# #.# .#. #.# #.#',
  Y: '#.# #.# .#. .#. .#.',
  Z: '### ..# .#. #.. ###',
  '0': '### #.# #.# #.# ###',
  '1': '.#. ##. .#. .#. ###',
  '2': '##. ..# .#. #.. ###',
  '3': '##. ..# .#. ..# ##.',
  '4': '#.# #.# ### ..# ..#',
  '5': '### #.. ##. ..# ##.',
  '6': '.## #.. ### #.# ###',
  '7': '### ..# .#. .#. .#.',
  '8': '### #.# ### #.# ###',
  '9': '### #.# ### ..# ##.',
  '.': '... ... ... ... .#.',
  ',': '... ... ... .#. #..',
  ':': '... .#. ... .#. ...',
  ';': '... .#. ... .#. #..',
  '-': '... ... ### ... ...',
  '+': '... .#. ### .#. ...',
  '/': '..# ..# .#. #.. #..',
  '!': '.#. .#. .#. ... .#.',
  '?': '##. ..# .#. ... .#.',
  '%': '#.# ..# .#. #.. #.#',
  '(': '.#. #.. #.. #.. .#.',
  '[': '##. #.. #.. #.. ##.',
  ']': '.## ..# ..# ..# .##',
  ')': '.#. ..# ..# ..# .#.',
  "'": '.#. .#. ... ... ...',
  '"': '#.# #.# ... ... ...',
  '>': '#.. .#. ..# .#. #..',
  '<': '..# .#. #.. .#. ..#',
  '=': '... ### ... ### ...',
  '*': '... #.# .#. #.# ...',
  '#': '#.# ### #.# ### #.#',
  '_': '... ... ... ... ###',
  '@': '.#. #.# ### #.. .##',
  '&': '.#. #.# .#. #.# .##',
  '\u2022': '... ### ### ### ...',
  ' ': '... ... ... ... ...',
};

const BITS: Record<string, boolean[]> = {};
for (const [ch, rows] of Object.entries(GLYPHS)) BITS[ch] = rows.replace(/ /g, '').split('').map((c) => c === '#');

export const CHAR_W = 4;
export const CHAR_H = 6;

export const textWidth = (s: string): number => (s.length ? s.length * CHAR_W - 1 : 0);

/** Typographic characters a phone keyboard inserts, mapped onto the ones the pixel font has. */
const TYPOGRAPHIC: Record<string, string> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u2013': '-',
  '\u2014': '-',
  '\u2026': '...',
  '\u00D7': 'X',
  '\u00A0': ' ',
};

/** Text the pixel font can draw: typographic marks become plain ones and accents fall away. */
export const pixelSafe = (s: string): string =>
  s
    .replace(/[\u2018\u2019\u201C\u201D\u2013\u2014\u2026\u00D7\u00A0]/g, (c) => TYPOGRAPHIC[c] ?? c)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

export const drawText = (r: Raster, s: string, x: number, y: number, v: Pixel = INK): void => {
  let cx = Math.round(x);
  const cy = Math.round(y);
  for (const raw of pixelSafe(s).toUpperCase()) {
    const bits = BITS[raw] ?? BITS['?'];
    for (let i = 0; i < 15; i++) if (bits[i]) r.seti(cx + (i % 3), cy + Math.floor(i / 3), v);
    cx += CHAR_W;
  }
};

/** Draws text with each pixel of the font `scale` pixels square, for big glyphs such as a question mark. */
export const drawTextScaled = (r: Raster, s: string, x: number, y: number, scale: number, v: Pixel = INK): void => {
  let cx = Math.round(x);
  const cy = Math.round(y);
  for (const raw of pixelSafe(s).toUpperCase()) {
    const bits = BITS[raw] ?? BITS['?'];
    for (let i = 0; i < 15; i++) if (bits[i]) r.fillRect(cx + (i % 3) * scale, cy + Math.floor(i / 3) * scale, scale, scale, v);
    cx += CHAR_W * scale;
  }
};

/** Wraps text into lines that fit a width in pixels. */
export const wrap = (s: string, width: number): string[] => {
  const maxChars = Math.max(1, Math.floor((width + 1) / CHAR_W));
  const words = s.toUpperCase().split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if (!line) line = w;
    else if ((line + ' ' + w).length <= maxChars) line += ' ' + w;
    else {
      lines.push(line);
      line = w;
    }
    while (line.length > maxChars) {
      lines.push(line.slice(0, maxChars));
      line = line.slice(maxChars);
    }
  }
  if (line) lines.push(line);
  return lines;
};

/** Icons drawn on a 9x9 grid. */
const ICONS: Record<string, string[]> = {
  feed: [
    '.#######.',
    '.#.....#.',
    '.#######.',
    '..#...#..',
    '..#####..',
    '.........',
    '.#..#..#.',
    '.........',
    '...#...#.',
  ],
  clean: [
    '....#....',
    '...###...',
    '..##.##..',
    '..#####..',
    '...###...',
    '.........',
    '.##...##.',
    '#..#.#..#',
    '.....#...',
  ],
  play: [
    '.....###.',
    '....#..##',
    '....#...#',
    '.##..###.',
    '#..#.....',
    '#..#..#..',
    '.##..#.#.',
    '......#..',
    '.........',
  ],
  shop: [
    '...###...',
    '..#...#..',
    '.#.##..#.',
    '.#.#...#.',
    '.#.....#.',
    '..#...#..',
    '...###...',
    '.........',
    '.#######.',
  ],
  kit: [
    '...###...',
    '....#....',
    '....#....',
    '....#....',
    '...#.#...',
    '..#...#..',
    '.#.###.#.',
    '.#######.',
    '..#####..',
  ],
  wish: [
    '..#####..',
    '.##...##.',
    '.##...##.',
    '......##.',
    '....###..',
    '...##....',
    '...##....',
    '.........',
    '...##....',
  ],
  pearl: ['.##.', '#.##', '#..#', '.##.'],
  close: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
};

export const iconSize = (name: string): { w: number; h: number } => {
  const rows = ICONS[name];
  return rows ? { w: rows[0].length, h: rows.length } : { w: 0, h: 0 };
};

export const drawIcon = (r: Raster, name: string, x: number, y: number, v: Pixel = INK): void => {
  const rows = ICONS[name];
  if (!rows) return;
  for (let j = 0; j < rows.length; j++)
    for (let i = 0; i < rows[j].length; i++) if (rows[j][i] === '#') r.seti(Math.round(x) + i, Math.round(y) + j, v);
};
