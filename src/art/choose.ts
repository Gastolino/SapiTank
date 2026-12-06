/**
 * Choosing and fitting drawings for wished things: reading a library id a
 * mind gave, finding the library entries nearest to an offer's words (as
 * examples of the style, or as a last resort when a mind drew nothing usable),
 * and fitting a drawing to what the thing must do: a doorway for a home, a
 * clear screen for a TV or a picture frame.
 */
import type { WishKind } from '../world/types';
import { ART_BY_ID, LIBRARY } from './library';
import type { ArtEntry } from './library';
import { drawnBox, hasClear, hasDoor, rasterSize, rasterise } from './shapes';
import type { Drawing, Shape } from './shapes';

/** A library id as code accepts it, or null: one of the library's own ids, whatever its case. */
export const artId = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const id = raw.trim().toLowerCase();
  return ART_BY_ID.has(id) ? id : null;
};

/** Words as they are compared: lower case, letters and digits only, a plural as its singular. */
export const plainWords = (s: string): string[] =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w));

/** How well an entry's words match an offer's: a whole phrase of them, longest best; 0 for none. */
export const matchScore = (e: ArtEntry, words: string[]): number => {
  let best = 0;
  for (const phrase of e.words) {
    const p = plainWords(phrase);
    if (!p.length) continue;
    for (let i = 0; i + p.length <= words.length; i++)
      if (p.every((w, k) => words[i + k] === w)) {
        best = Math.max(best, 10 + p.length);
        break;
      }
  }
  return best;
};

/** The library entry an offer names by its words, the longest match first, or null. */
export const artNamed = (offer: string): ArtEntry | null => {
  const words = plainWords(offer);
  let best: ArtEntry | null = null;
  let score = 0;
  for (const e of LIBRARY) {
    const s = matchScore(e, words);
    if (s > score) {
      best = e;
      score = s;
    }
  }
  return best;
};

/** Examples of the style when nothing in the offer's words is in the library, by the page it was asked from. */
const STYLE_SET: Record<WishKind | 'any', string[]> = {
  food: ['nigiri', 'strawberry', 'cricket', 'castle'],
  game: ['duck', 'ball', 'bell', 'crab'],
  decor: ['castle', 'chest', 'crab', 'nigiri'],
  thing: ['tv', 'clock', 'shrimp', 'nigiri'],
  any: ['castle', 'crab', 'nigiri', 'tv'],
};

/**
 * Three or four library drawings to show a mind as examples of the style:
 * those whose words the offer uses, nearest first, then a fixed set for the
 * kind of thing the page suggests, so a new drawing matches the house style.
 */
export const examplesFor = (offer: string, page: WishKind | null, n = 4): ArtEntry[] => {
  const words = plainWords(offer);
  const scored = LIBRARY.map((e) => ({ e, s: matchScore(e, words) + (page && e.kind === page ? 1 : 0) }))
    .filter((x) => x.s >= 10)
    .sort((a, b) => b.s - a.s);
  const out: ArtEntry[] = scored.slice(0, 2).map((x) => x.e);
  for (const id of STYLE_SET[page ?? 'any']) {
    if (out.length >= n) break;
    const e = ART_BY_ID.get(id);
    if (e && !out.includes(e)) out.push(e);
  }
  return out;
};

/** What a thing of a kind is drawn as when a mind drew nothing usable: the library entry its words name, or a plain one of its kind. */
const PLAIN: Record<WishKind, string> = { food: 'pellet', game: 'ball', decor: 'shell', thing: 'sign' };

export const fallbackArt = (offer: string, kind: WishKind): ArtEntry => {
  const words = plainWords(offer);
  const named = LIBRARY.filter((e) => e.kind === kind)
    .map((e) => ({ e, s: matchScore(e, words) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)[0];
  return named?.e ?? ART_BY_ID.get(PLAIN[kind])!;
};

// ------------------------------------------------------------ fitting a drawing

const round1 = (v: number) => Math.round(v * 10) / 10;

/** The drawing with every doorway drawn dark, for a thing that is no home. */
export const withoutDoors = (d: Drawing): Drawing => (hasDoor(d) ? { h: d.h, shapes: d.shapes.map((s) => (s.f === 'door' ? { ...s, f: 'dark' } : s)) } : d);

/**
 * The drawing with a doorway cut at its foot, in the middle, for a home a
 * mind drew without one: a rectangle a third as wide as the thing and two
 * fifths as tall, at least five cells each way at the kind's size, so the
 * opening inside its outline is at least three, as a home's must be.
 */
export const carveDoor = (d: Drawing, size: number): Drawing => {
  if (hasDoor(d)) return d;
  const box = drawnBox(d);
  if (!box) return d;
  const { w: W, h: H } = rasterSize(d, size);
  const cellW = 100 / W;
  const cellH = d.h / H;
  const w = Math.max(box.w * 0.34, 5.2 * cellW);
  const h = Math.max(box.h * 0.42, 5.2 * cellH);
  if (w > box.w - 2 * cellW || h > box.h - cellH) return d;
  const door: Shape = { r: [round1(box.x + (box.w - w) / 2), round1(box.y + box.h - h), round1(w), round1(h)], f: 'door' };
  return { h: d.h, shapes: [...d.shapes, door] };
};

/**
 * The largest rectangle of drawn cells in rows, by the tallest-bar method: a
 * thing's body, where a screen or a picture can go.
 */
const largestFilled = (rows: string[]): { x: number; y: number; w: number; h: number } | null => {
  const w = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const heights = new Array(w).fill(0);
  let best: { x: number; y: number; w: number; h: number } | null = null;
  let area = 0;
  rows.forEach((row, y) => {
    for (let x = 0; x < w; x++) heights[x] = (row[x] ?? '.') !== '.' ? heights[x] + 1 : 0;
    const stack: number[] = [];
    for (let x = 0; x <= w; x++) {
      const hx = x < w ? heights[x] : 0;
      while (stack.length && heights[stack[stack.length - 1]] >= hx) {
        const top = stack.pop()!;
        const left = stack.length ? stack[stack.length - 1] + 1 : 0;
        const a = heights[top] * (x - left);
        if (a > area) {
          area = a;
          best = { x: left, y: y - heights[top] + 1, w: x - left, h: heights[top] };
        }
      }
      stack.push(x);
    }
  });
  return best;
};

/**
 * The drawing with a clear screen cut into the biggest part of its body, for
 * a TV or a picture frame a mind drew without one, so the picture pipeline
 * finds a screen: the body's largest rectangle, set in two cells so the
 * outline and a dark rim stay round it.
 */
export const carveScreen = (d: Drawing, size: number): Drawing => {
  if (hasClear(d)) return d;
  const rows = rasterise(d, size, { trim: false });
  const { w: W, h: H } = rasterSize(d, size);
  const r = largestFilled(rows);
  if (!r || r.w < 7 || r.h < 7) return d;
  const cellW = 100 / W;
  const cellH = d.h / H;
  const screen: Shape = { r: [round1((r.x + 2) * cellW), round1((r.y + 2) * cellH), round1((r.w - 4) * cellW), round1((r.h - 4) * cellH)], f: 'clear' };
  return { h: d.h, shapes: [...d.shapes, screen] };
};
