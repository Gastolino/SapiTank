/**
 * Makes the site's web font from the game's own 3x5 glyphs, so the pages are
 * lettered exactly like the tank's menus. Each lit pixel of a glyph becomes a
 * square 100 units wide; the em is six pixels, the cell the game uses.
 */
import opentype from 'opentype.js';
import { GLYPHS } from '../src/render/font';

const PX = 100;

/** Typographic marks and lower case drawn with the glyphs the game has. */
const ALIASES: Record<string, string> = {
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
  '–': '-',
  '—': '-',
  '●': '•',
  ' ': ' ',
};

const pathOf = (rows: string): opentype.Path => {
  const bits = rows.replace(/ /g, '');
  const p = new opentype.Path();
  for (let i = 0; i < 15; i++) {
    if (bits[i] !== '#') continue;
    const x = (i % 3) * PX;
    const top = (5 - Math.floor(i / 3)) * PX;
    p.moveTo(x, top);
    p.lineTo(x, top - PX);
    p.lineTo(x + PX, top - PX);
    p.lineTo(x + PX, top);
    p.close();
  }
  return p;
};

export const pixelFont = (): ArrayBuffer => {
  const glyphs = [new opentype.Glyph({ name: '.notdef', unicode: 0, advanceWidth: 4 * PX, path: pathOf(GLYPHS['?']) })];
  const add = (ch: string, rows: string) =>
    glyphs.push(new opentype.Glyph({ name: `uni${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`, unicode: ch.codePointAt(0)!, advanceWidth: 4 * PX, path: pathOf(rows) }));
  for (const [ch, rows] of Object.entries(GLYPHS)) {
    add(ch, rows);
    if (/[A-Z]/.test(ch)) add(ch.toLowerCase(), rows);
  }
  for (const [ch, to] of Object.entries(ALIASES)) if (GLYPHS[to]) add(ch, GLYPHS[to]);
  const font = new opentype.Font({ familyName: 'Aquarimo Pixel', styleName: 'Regular', unitsPerEm: 6 * PX, ascender: 5 * PX, descender: -PX, glyphs });
  return font.toArrayBuffer();
};
