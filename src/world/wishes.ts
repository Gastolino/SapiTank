/**
 * Things the fish wished for. The owner offers something in their own words.
 * A mind (Claude, or a stand-in on a developer's computer) judges what the
 * offer is and how much a fish like this one would care for it, and draws it
 * as a tiny sprite. The world then cleans the drawing, names the thing from
 * the owner's own words, prices it, and decides the yes or no with the fish's
 * private numbers, which never leave the page. Asked the same thing again,
 * the same fish gives the same answer.
 */
import { clamp } from '../util/math';
import { keywordSound, validSound } from '../audio/presets';
import type { WishSound } from '../audio/presets';
import { keywordSmart, validSmart } from '../smart/ids';
import type { SmartId, SmartState } from '../smart/ids';
import { ART_BY_ID } from '../art/library';
import { ART_SIZE, OLD_SPRITE } from '../art/look';
import { artId, carveDoor, carveScreen, fallbackArt, withoutDoors } from '../art/choose';
import { hasDoor, rasterise, validDrawing } from '../art/shapes';
import type { Drawing } from '../art/shapes';
import { hungerOf } from './biology';
import type { WishItem, WishKind, WishRecord, WorldState } from './types';
import { decorLimit, effectiveStress, emit, logCare, lookOf, meetNew, newId, settleWant, wishesOpen } from './world';
import { CORAL_LAST_STAGE, coralBySeed, coralFromWords, coralThumb, isCoralType } from '../art/coral';
import type { CoralType } from '../art/coral';
import { CORAL_STAGE_DAYS, NO_FLOOR, coralAtBack, coralFits, coralStageAt, coralTypeOf, plantCoral } from './coral';
import { validMod } from './mods';
import { validCompanion, validLive } from './companions';
import type { CompanionSpec, LiveKind } from './companions';
import type { ModSpec } from './mods';

export { wishesOpen } from './world';

export const WISH_KINDS: readonly WishKind[] = ['food', 'decor', 'game', 'thing'];
/** The "?" pages hold this many wished things; then the owner forgets one before asking again. */
export const WISH_LIMIT = 24;
const LOG_LIMIT = 60;
const DAY_MS = 86_400_000;

/**
 * The largest sprite a mind may draw as rows for each kind of wish, in cells,
 * where it draws no shapes. Things saved before held at most 5, 7, 14 and 14
 * by 12, and keep their size.
 */
export const SPRITE_MAX: Record<WishKind, { w: number; h: number }> = {
  food: { w: 12, h: 12 },
  game: { w: 12, h: 12 },
  decor: { w: 24, h: 24 },
  thing: { w: 24, h: 20 },
};

export { OLD_SPRITE } from '../art/look';

/** Where each kind of wish appears: on the "?" page of FEED, SHOP or PLAY, or in the "?" tab. */
export const WISH_PAGE: Record<WishKind, string> = { food: 'FEED', decor: 'SHOP', game: 'PLAY', thing: '?' };

/** Where to find a wished thing, in words. */
const whereIs = (kind: WishKind): string => (kind === 'thing' ? 'IN THE "?" TAB' : `ON THE ${WISH_PAGE[kind]} "?" PAGE`);

/** What anyone watching could tell about the fish, in words: no numbers and no name. */
export interface FishFacts {
  stage: string;
  /** Temperament words, such as shy or greedy. */
  temperament: string[];
  /** How it seems now: hungry, on edge, unwell. */
  now: string[];
  /** What it has taken lately, in words. */
  today: string;
}

/** A mind's judgement of an offer, once the world has cleaned it. */
export interface Judgement {
  kind: WishKind;
  /** Whether the fish, as the mind thought it through, takes the thing. */
  take: boolean;
  name: string;
  /** What the thing is, for comparing it with other offers whatever their words; never shown. */
  ident?: string;
  /** The identity is the mind's plain word for the thing, so only the same word is the same thing. */
  based?: boolean;
  sprite: string[];
  frame2?: string[];
  /** The thing in shapes, from the library or drawn by the mind; its sprite is this at the kind's size. */
  drawing?: Drawing;
  /** The library entry the drawing came from. */
  art?: string;
  /** How it sounds, where the mind chose a preset from the list; otherwise code picks one from its name. */
  sound?: WishSound;
  /** The smart kind the mind chose from the registry, or null for none; otherwise code picks one from its name. */
  smart?: SmartId | null;
  /** A coral, of the type the mind chose or the offer's words name; 'any' where they said only coral, so its seed picks. */
  coral?: CoralType | 'any';
  /** What it does besides how it looks, as code accepted it, where mods are on. */
  mod?: ModSpec;
  /** A small animal for the tank, or a food that is alive, as code accepted them. */
  companion?: CompanionSpec;
  live?: LiveKind;
}

export type Judged = { ok: true; j: Judgement } | { ok: false; why: 'unclear' | 'unsafe' };

export interface WishResult {
  answer: 'yes' | 'no' | 'unclear' | 'has' | 'full' | 'closed';
  item?: WishItem;
}

// ------------------------------------------------------------ sprites

/**
 * Raw rows in the sprite codes: '#' light, '-' dark, ':' a checker, '+' dots,
 * '.' clear and, for a decoration, 'o' a doorway (elsewhere an 'o' is light).
 * Any other character is clear. Null when they are not rows at all.
 */
const readRows = (raw: unknown, kind: WishKind): string[] | null => {
  if (!Array.isArray(raw) || !raw.length || raw.length > 64) return null;
  const rows: string[] = [];
  for (const r of raw) {
    if (typeof r !== 'string' || r.length > 64) return null;
    rows.push(r.replace(/[^#Oo0:+-]/g, '.').replace(/[Oo0]/g, kind === 'decor' ? 'o' : '#'));
  }
  return rows;
};

/** Rows padded to one width and trimmed of empty edges; null when nothing is drawn. */
const trimRows = (rows: string[], also: string[] | null = null): { a: string[]; b: string[] | null } | null => {
  const width = Math.max(...rows.map((r) => r.length), ...(also ?? []).map((r) => r.length));
  const pad = (rs: string[]) => rs.map((r) => r.padEnd(width, '.'));
  let a = pad(rows);
  let b = also ? pad(also) : null;
  const full = (y: number) => /[^.]/.test(a[y] ?? '') || (!!b && /[^.]/.test(b[y] ?? ''));
  let top = 0;
  let bottom = Math.max(a.length, b?.length ?? 0);
  while (top < bottom && !full(top)) top++;
  while (bottom > top && !full(bottom - 1)) bottom--;
  if (top >= bottom) return null;
  const clear = (x: number) => a.every((r) => r[x] === '.') && (!b || b.every((r) => r[x] === '.'));
  let left = 0;
  let right = width;
  while (left < right && clear(left)) left++;
  while (right > left && clear(right - 1)) right--;
  const cut = (rs: string[]) =>
    Array.from({ length: bottom - top }, (_, i) => (rs[top + i] ?? '.'.repeat(width)).slice(left, right));
  a = cut(a);
  b = b ? cut(b) : null;
  return { a, b };
};

/**
 * Halves a drawing that came out too big, a 2 by 2 block to a cell: light
 * wins, then an opening, then whichever shade covers most of the block, and
 * the block is clear only where it is mostly clear.
 */
const halve = (rows: string[]): string[] => {
  const out: string[] = [];
  for (let y = 0; y < rows.length; y += 2) {
    let line = '';
    for (let x = 0; x < rows[0].length; x += 2) {
      const block = [rows[y][x], rows[y][x + 1], rows[y + 1]?.[x], rows[y + 1]?.[x + 1]].map((c) => c ?? '.');
      const shade = ['-', ':', '+'].reduce((best, c) => (block.filter((b) => b === c).length > block.filter((b) => b === best).length ? c : best), '-');
      line += block.includes('#') ? '#' : block.includes('o') ? 'o' : block.filter((c) => c === '.').length > 2 || !block.includes(shade) ? '.' : shade;
    }
    out.push(line);
  }
  return out;
};

/**
 * Whether a home's opening is one the fish can use: a single solid rectangle
 * of 'o' at least 3 by 3, roofed with ink and walled with ink on both sides.
 */
export const validOpening = (rows: string[]): boolean => {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  let count = 0;
  rows.forEach((r, y) => {
    for (let x = 0; x < r.length; x++)
      if (r[x] === 'o') {
        count++;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  });
  if (!count) return false;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  if (count !== w * h || w < 3 || h < 3 || y0 < 1 || x0 < 1 || x1 > rows[0].length - 2) return false;
  const ink = (x: number, y: number) => rows[y]?.[x] === '#';
  for (let i = 0; i < w; i++) if (!ink(x0 + i, y0 - 1)) return false;
  for (let j = 0; j < h; j++) if (!ink(x0 - 1, y0 + j) || !ink(x1 + 1, y0 + j)) return false;
  return true;
};

/** Enough light to see, and not a solid block of it: dark, shaded and doorway cells are drawing too, but not light. */
const inkOk = (rows: string[]): boolean => {
  const all = rows.join('');
  const cells = all.length;
  const ink = all.split('#').length - 1;
  const filled = all.replace(/\./g, '').length;
  return ink >= 6 && filled / cells >= 0.12 && ink / cells <= 0.9;
};

/** Fits a drawing (and a second frame, sliced the same way) to its kind's size; null when it cannot be used. */
const fitFrames = (a: string[], b: string[] | null, kind: WishKind): { a: string[]; b: string[] | null } | null => {
  let t = trimRows(a, b);
  if (!t) return null;
  const max = SPRITE_MAX[kind];
  const big = (r: string[]) => r.length > max.h || r[0].length > max.w;
  if (big(t.a)) {
    // A drawing up to twice the size is halved, never cut; anything bigger is not understood.
    if (t.a.length > max.h * 2 || t.a[0].length > max.w * 2) return null;
    t = trimRows(halve(t.a), t.b ? halve(t.b) : null);
    if (!t || big(t.a)) return null;
  }
  if (kind === 'decor' && t.a.some((r) => r.includes('o')) && !validOpening(t.a)) {
    // An opening the fish could not use is drawn as plain open space: the thing keeps its look, but is no home.
    t = trimRows(t.a.map((r) => r.replace(/o/g, '.')));
    if (!t) return null;
  }
  return inkOk(t.a) ? t : null;
};

/** A sprite cleaned for its kind: rows of the sprite codes, with 'o' only for a home; null if it cannot be used. */
export const cleanSprite = (raw: unknown, kind: WishKind): string[] | null => {
  const rows = readRows(raw, kind);
  return rows ? fitFrames(rows, null, kind)?.a ?? null : null;
};

/** A thing's two frames, cleaned together so they keep the same size and line up. */
export const cleanFrames = (raw: unknown, raw2: unknown, kind: WishKind): { sprite: string[]; frame2?: string[] } | null => {
  const a = readRows(raw, kind);
  if (!a) return null;
  const b = kind === 'thing' ? readRows(raw2, kind) : null;
  const sameSize = !!b && b.length === a.length && Math.max(...b.map((r) => r.length)) === Math.max(...a.map((r) => r.length));
  const t = fitFrames(a, sameSize ? b : null, kind);
  if (!t) return null;
  return t.b && inkOk(t.b) && t.b.join('') !== t.a.join('') ? { sprite: t.a, frame2: t.b } : { sprite: t.a };
};

// ------------------------------------------------------------ names

/** A name the pixel font can draw: capitals, digits and spaces, at most sixteen. */
export const cleanName = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const name = raw
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/'/g, '')
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16)
    .trim();
  return name.length >= 2 ? name : null;
};

const FRAMING = [
  /^(?:would|do|does|will|can|could|might|shall)\s+\S+\s+(?:like|want|fancy|love|enjoy|care\s+for)\s+(?:to\s+(?:have|get|try|eat|own|play\s+with)\s+)?/,
  /^(?:how|what)\s+about\s+/,
  /^(?:here\s+is|heres|i\s+(?:have|got|brought|made)(?:\s+you)?)\s+/,
  /^(?:want|fancy|try|have|take)\s+/,
];
/** Words in front of a name that never change what the thing is: articles, and amounts such as LOTS OF. */
const ARTICLE = new Set(['A', 'AN', 'THE', 'SOME', 'THIS', 'THAT', 'THESE', 'THOSE', 'YOUR', 'MY', 'OUR', 'ANOTHER', 'LOTS', 'LOT', 'PLENTY', 'OF']);
/** Numbers, which count the thing in front of a plural (TWO HOT DOGS) and belong to its name in front of a singular (8 BALL, 7 UP). */
const COUNT = new Set(['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN', 'FEW', 'SEVERAL', 'MANY']);
/** Read as "a" in a compared key, so ONE HOT DOG is a hot dog; a shown name keeps it, as in ONE RING. */
const ONE = new Set(['ONE', '1']);
const TAIL = /\s+(?:as|for|to|with|that|which|so|because|please|from|if|when|in|on|at|into)\b.*$/;
const VAGUE = new Set(['SOMETHING', 'ANYTHING', 'THING', 'STUFF', 'IT', 'THIS', 'THAT']);

const plain = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const isCount = (w: string): boolean => COUNT.has(w) || /^\d+$/.test(w);
const isPlural = (w: string): boolean => w.length > 3 && w.endsWith('S') && !/(?:SS|US)$/.test(w);

/**
 * The words of a name without what stands in front of the thing. Articles
 * always go: THE HOT DOG is HOT DOG. A number goes in front of a plural, so TWO
 * HOT DOGS is HOT DOGS, and stays in front of a singular, where it belongs to
 * the name: 8 BALL, 7 UP. A compared key also reads ONE as A. The mind's plain
 * word for a thing loses only its articles, so a number in it is kept.
 */
const bare = (words: string[], mode: 'name' | 'key' | 'base' = 'name'): string[] => {
  const counted = mode !== 'base' && isPlural(words[words.length - 1] ?? '');
  let i = 0;
  while (i < words.length - 1 && (ARTICLE.has(words[i]) || (counted && isCount(words[i])) || (mode === 'key' && ONE.has(words[i])))) i++;
  return words.slice(i);
};

/** Whether an offer has letters or signs the pixel font cannot spell, such as another script or an emoji. */
const foreign = (s: string): boolean => /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]|\p{Extended_Pictographic}/u.test(s);

/**
 * The owner's words for the thing, in capitals, without the question around
 * it, a tail or what stands in front: "how about two hot dogs for you?" is
 * HOT DOGS. Where nothing but a vague word is left, the tail is the thing:
 * SOMETHING TO EAT.
 */
const offerWords = (offer: string): string[] => {
  let t = plain(offer)
    .replace(/\b(?:please|pls|plz)\b/g, ' ')
    .replace(/\s+(?:thanks|thank\s+you)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  for (const f of FRAMING) t = t.replace(f, '');
  const words = bare(t.replace(TAIL, '').toUpperCase().split(' ').filter(Boolean));
  return words.every((w) => VAGUE.has(w) || ARTICLE.has(w) || isCount(w)) ? bare(t.toUpperCase().split(' ').filter(Boolean)) : words;
};

/** The thing an offer names, in the owner's own words: "would you like a hot dog?" names HOT DOG. */
export const offerName = (offer: string): string | null => {
  const name = cleanName(offerWords(offer).slice(0, 3).join(' '));
  if (!name) return null;
  const words = name.split(' ');
  // "Something nice" names nothing: the kind of thing will name it.
  return VAGUE.has(words[0]) || ARTICLE.has(words[0]) || words.every(isCount) ? null : name;
};

/**
 * A word as words are compared, never shown: a plural as its singular, so
 * COOKIES is COOKIE, BERRIES is BERRY, BOXES is BOX and HOUSES is HOUSE. It
 * never takes off more than a plural ending, so KITE and KIT stay apart; a
 * plural it misses costs one question, and Claude's base word settles it.
 */
const stem = (w: string): string => {
  let t = w;
  if (isPlural(t)) t = /(?:X|SS|SH|CH)ES$/.test(t) ? t.slice(0, -2) : t.slice(0, -1);
  return t.length > 3 && t.endsWith('IE') ? `${t.slice(0, -2)}Y` : t;
};

/**
 * A name as names are compared, never shown: nothing in front of the thing,
 * and its last word singular, so PIRATE SKULLS, PIRATESKULL and THE PIRATE
 * SKULL all key alike once spaces are set aside.
 */
const core = (name: string, mode: 'key' | 'base' = 'key'): string => {
  const words = bare(plain(name).toUpperCase().split(' ').filter(Boolean), mode);
  if (words.length) words[words.length - 1] = stem(words[words.length - 1]);
  return words.join(' ').slice(0, 40);
};

/**
 * Words the font cannot spell, such as another script or an emoji, keep a key
 * of their own: themselves, normalised, without the articles and the please
 * around them, so "a 寿司 please" keys as 寿司.
 */
const rawKey = (s: string): string => {
  const words = s
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[\s\p{P}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter((w) => w && !/^(?:PLEASE|PLS|PLZ)$/.test(w));
  return words.length ? bare(words, 'key').join(' ').slice(0, 40) : '';
};

/** Whether two keys name the same thing, spaces aside, so HOTDOG is HOT DOG. */
const sameKey = (a: string, b: string): boolean => !!a && a.replace(/ /g, '') === b.replace(/ /g, '');

/** Whether a no to one thing covers another of its kind: the same thing, or the same thing with words in front, as BIG HOT DOG after HOT DOG. */
const covers = (no: string, k: string): boolean => {
  const words = k.split(' ');
  for (let i = 0; i < words.length; i++) if (sameKey(no, words.slice(i).join(' '))) return true;
  return false;
};

/** What a judged or wished thing is, for comparing it with other offers. */
const identOf = (j: { name: string; ident?: string }): string => j.ident || core(j.name);

/** The key two offers share when they ask for the same thing, in the owner's words. */
export const offerKey = (offer: string): string => (foreign(offer) ? rawKey(offer) : core(offerWords(offer).join(' ')) || rawKey(offer));

const FALLBACK: Record<WishKind, string> = { food: 'TREAT', decor: 'ORNAMENT', game: 'TOY', thing: 'THING' };

/** A name that only says what kind of thing it is, given where the owner's words named nothing. */
const generic = (w: { name: string; kind: WishKind }): boolean => w.name === FALLBACK[w.kind] || (w.kind === 'decor' && w.name === 'HOME');

/**
 * The name a wished thing goes by. A mind may pick the words, but only words
 * the owner used, so nothing it writes of its own reaches the screen.
 */
/** Whether a word the mind wrote is one the owner wrote, or its singular: DOG for DOGS, BERRY for BERRIES; never another word, such as HATE for HAT. */
const ownersWord = (w: string, o: string): boolean =>
  w === o || o === `${w}S` || (o === `${w}ES` && /(?:X|SS|SH|CH)$/.test(w)) || (o.endsWith('IES') && w === `${o.slice(0, -3)}Y`);

export const nameFor = (offer: string, proposed: unknown, kind: WishKind, home = false): string => {
  const offered = plain(offer).toUpperCase().split(' ').filter(Boolean);
  const p = cleanName(proposed);
  if (p) {
    // THE HOT DOG is named HOT DOG, so no message reads THE THE HOT DOG.
    const words = bare(p.split(' '));
    if (words.length <= 3 && words.every((w) => offered.some((o) => ownersWord(w, o))) && !VAGUE.has(words[0]) && !ARTICLE.has(words[0])) return words.join(' ');
  }
  return offerName(offer) ?? (home ? 'HOME' : FALLBACK[kind]);
};

// ------------------------------------------------------------ judging and deciding

/**
 * Cuts a doorway into rows drawn without one, for a home: a block of 'o' at
 * the foot, in the middle, a third as wide as the thing and two fifths as
 * tall, at least 3 by 3, roofed and walled with light. Null when the thing is
 * too small for one.
 */
export const carveDoorRows = (rows: string[]): string[] | null => {
  const h = rows.length;
  const w = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const dw = Math.max(3, Math.round(w * 0.34));
  const dh = Math.max(3, Math.round(h * 0.42));
  if (dw + 2 > w - 2 || dh + 1 > h - 1) return null;
  const x0 = Math.floor((w - dw) / 2);
  const y0 = h - dh;
  const out = rows.map((r) => r.padEnd(w, '.').split(''));
  for (let y = y0 - 1; y < h; y++)
    for (let x = x0 - 1; x <= x0 + dw; x++) out[y][x] = y >= y0 && x >= x0 && x < x0 + dw ? 'o' : '#';
  const carved = out.map((r) => r.join(''));
  return validOpening(carved) ? carved : null;
};

/** What a wished thing looks like: its sprite at its kind's size, and its drawing where it has one. */
interface Picture {
  sprite: string[];
  frame2?: string[];
  drawing?: Drawing;
  art?: string;
}

/**
 * A drawing fitted to its kind: a doorway cut for a home that has none, and
 * the doorway drawn dark where the fish could not use it at the kind's size,
 * so the thing keeps its look but is no home.
 */
const fitDrawing = (d: Drawing, kind: WishKind, home: boolean): { drawing: Drawing; sprite: string[] } => {
  const doors = kind === 'decor';
  let drawing = doors && home ? carveDoor(d, ART_SIZE.decor) : d;
  let sprite = rasterise(drawing, ART_SIZE[kind], { doors });
  if (doors && hasDoor(drawing) && !validOpening(sprite)) {
    drawing = withoutDoors(drawing);
    sprite = rasterise(drawing, ART_SIZE[kind], { doors });
  }
  return { drawing, sprite };
};

/**
 * What the thing looks like, from the mind's answer: the library entry it
 * named by id, used as it is; else the shapes it drew, as code accepts them;
 * else the rows it drew, cleaned as rows always were; and as a last resort a
 * library entry of the same kind, the one the offer's words name or a plain
 * one, so a thing the fish took always has a look.
 */
const pictureFor = (o: Record<string, unknown>, kind: WishKind, offer: string): Picture => {
  const home = kind === 'decor' && o.home === true;
  const id = artId(o.art);
  if (id) return { ...fitDrawing(ART_BY_ID.get(id)!.art, kind, home), art: id };
  const drawn = validDrawing(o.shapes, o.h, o.move);
  if (drawn) return fitDrawing(drawn, kind, home);
  const frames = cleanFrames(o.sprite, o.frame2, kind);
  if (frames) {
    const sprite = home && !frames.sprite.some((r) => r.includes('o')) ? (carveDoorRows(frames.sprite) ?? frames.sprite) : frames.sprite;
    return { sprite, ...(frames.frame2 && sprite === frames.sprite ? { frame2: frames.frame2 } : {}) };
  }
  const e = fallbackArt(offer, kind);
  return { ...fitDrawing(e.art, kind, home), art: e.id };
};

/**
 * Whether a decoration is a coral, and of what type: the type the mind chose
 * from the list, kept only as code checks it; none where it said none; and
 * where it gave no answer code reads, the type the offer's words name, or any
 * type where they say only coral or the mind drew the library's coral.
 */
export const coralAnswer = (raw: unknown, offer: string, art?: string): CoralType | 'any' | null => {
  const said = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (isCoralType(said)) return said;
  if (said === 'none') return null;
  return coralFromWords(offer) ?? (art === 'coral' ? 'any' : null);
};

/** Reads a mind's judgement of an offer; anything malformed counts as not understood. */
export const judge = (raw: unknown, offer: string): Judged => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, why: 'unclear' };
  const o = raw as Record<string, unknown>;
  if (o.understood !== true) return { ok: false, why: 'unclear' };
  if (o.safe !== true) return { ok: false, why: o.safe === false ? 'unsafe' : 'unclear' };
  const kind = WISH_KINDS.find((k) => k === o.kind);
  if (!kind) return { ok: false, why: 'unclear' };
  // The fish's own answer, thought through by the mind; without one there is nothing to go by.
  if (typeof o.take !== 'boolean') return { ok: false, why: 'unclear' };
  const take = o.take;
  const pic = pictureFor(o, kind, offer);
  const home = kind === 'decor' && pic.sprite.some((r) => r.includes('o'));
  const name = nameFor(offer, o.name, kind, home);
  // The mind's plain word for the thing tells offers of it apart from their wording: "a hotdog",
  // "two big hot dogs" and "a frankfurter" are all a HOT DOG. It is compared, never shown. Without
  // one, the name stands for the thing, or the owner's own words where the name fell back to the
  // kind of thing, so that "something sweet" and "a treat" stay two things; words the font cannot
  // spell stand for themselves.
  const base = cleanName(o.base);
  const baseWords = base ? bare(base.split(' '), 'base') : [];
  const based = baseWords.length > 0 && !VAGUE.has(baseWords[0]) && !ARTICLE.has(baseWords[0]);
  const fellBack = offerName(offer) === null && name === (home ? 'HOME' : FALLBACK[kind]);
  const own = foreign(offer) ? rawKey(offer) : core(fellBack ? offerWords(offer).join(' ') : name);
  const ident = (based ? core(base!, 'base') : own) || rawKey(offer) || core(name);
  // The sound and the smart kind are kept only as code checks them: a preset or a kind from the lists.
  const sound = validSound(o.sound);
  const smart = validSmart(o.smart, kind);
  const coral = kind === 'decor' ? coralAnswer(o.coral, offer, pic.art) : null;
  // A coral grows by its own rules; anything else may do what the mind described, as code accepts it.
  const mod = coral ? null : validMod(o.mod, kind);
  const companion = coral ? null : validCompanion(o.companion, kind);
  const live = validLive(o.live, kind);
  // A TV or a picture frame drawn without a screen gets one cut into its body, so it has somewhere to show a picture.
  const screen = soundAndSmart({ name, ident, kind }, { ...(sound ? { sound } : {}), ...(smart !== undefined ? { smart } : {}) }).smart?.kind;
  if (pic.drawing && (screen === 'screen' || screen === 'frame')) {
    const cut = carveScreen(pic.drawing, ART_SIZE[kind]);
    if (cut !== pic.drawing) {
      pic.drawing = cut;
      pic.sprite = rasterise(cut, ART_SIZE[kind], { doors: kind === 'decor' });
    }
  }
  return {
    ok: true,
    j: {
      kind,
      take,
      name,
      ident,
      ...(based ? { based: true } : {}),
      sprite: pic.sprite,
      ...(pic.frame2 ? { frame2: pic.frame2 } : {}),
      ...(pic.drawing ? { drawing: pic.drawing } : {}),
      ...(pic.art ? { art: pic.art } : {}),
      ...(sound ? { sound } : {}),
      ...(smart !== undefined ? { smart } : {}),
      ...(coral ? { coral } : {}),
      ...(mod ? { mod } : {}),
      ...(companion ? { companion } : {}),
      ...(live ? { live } : {}),
    },
  };
};

/**
 * A wished thing's sound and smart kind: what the mind chose where code accepted it, and otherwise
 * what code reads from its name and what it is. A radio makes its own sound, so it takes no preset.
 * Things saved before these existed get them the same way, with no new question to Claude.
 */
export const soundAndSmart = (
  w: { name: string; ident?: string; kind: WishKind },
  chosen: { sound?: WishSound; smart?: SmartId | null } = {},
): { sound: WishSound; smart: SmartState | null } => {
  const words = `${w.name} ${w.ident ?? ''}`;
  const kind = chosen.smart !== undefined ? chosen.smart : keywordSmart(words, w.kind);
  const sound = kind === 'radio' ? { preset: 'none' as const } : (chosen.sound ?? keywordSound(words, w.kind));
  return { sound, smart: kind ? { kind } : null };
};

/**
 * Pearls for a wished decoration or thing, by how much is drawn; food and
 * games are free. A sprite finer than the old ones counts its light as it
 * would have been at their size, so a thing costs about what it did.
 */
export const priceFor = (kind: WishKind, sprite: string[], frame2?: string[]): number => {
  if (kind === 'food' || kind === 'game') return 0;
  const big = Math.max(sprite.length, ...sprite.map((r) => r.length));
  const ink = (sprite.join('').split('#').length - 1) * (big > OLD_SPRITE ? (OLD_SPRITE / big) ** 2 : 1);
  const home = sprite.some((r) => r.includes('o'));
  return clamp(Math.round(3 + ink / 8 + (home ? 4 : 0) + (frame2 ? 3 : 0)), 3, 24);
};

const hash01 = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};

/** A stand-in for a compared key where the whole state is shown, so a word the mind gave never reaches the screen. */
export const maskKey = (k: string): string => `#${Math.floor(hash01(k) * 0xffffff).toString(16).padStart(6, '0')}`;

// ------------------------------------------------------------ the record

const fishCalled = (s: WorldState): string => (s.fish?.name ? s.fish.name.toUpperCase() : 'THE FISH');

const tidy = (offer: string): string => offer.replace(/\s+/g, ' ').trim().slice(0, 80);

const logWish = (
  s: WorldState,
  asked: string,
  source: WishRecord['source'],
  answer: WishRecord['answer'],
  item: WishItem | null,
  kind?: WishKind,
  named?: string,
): void => {
  s.wishLog.push({
    t: s.simTime,
    asked,
    accepted: answer === 'yes',
    wishId: item?.id ?? null,
    source,
    answer,
    ...(kind ? { kind } : {}),
    ...(named ? { named } : {}),
  });
  if (s.wishLog.length > LOG_LIMIT) s.wishLog.splice(0, s.wishLog.length - LOG_LIMIT);
  logCare(s, 'wish', undefined, `${answer === 'yes' ? 'YES' : answer === 'unclear' ? 'UNCLEAR' : 'NO'}: ${asked.toUpperCase().slice(0, 40)}`);
};

const turnAway = (s: WorldState, asked: string, source: WishRecord['source'], answer: 'no' | 'unclear', kind?: WishKind, named?: string): WishResult => {
  const who = fishCalled(s);
  emit(s, 'info', answer === 'unclear' ? `${who} DID NOT UNDERSTAND.` : `${who} TURNED AWAY FROM THE ${offerName(asked) ?? 'OFFER'}.`);
  logWish(s, asked, source, answer, null, kind, named);
  return { answer };
};

/**
 * Whether the fish turned down this thing, as judged, within the last day,
 * however the owner worded it: the same thing of the same kind, or, where the
 * mind gave no plain word for it, the same name with words in front, as BIG
 * HOT DOG after HOT DOG.
 */
const turnedDown = (s: WorldState, j: Judgement, k: string): boolean => {
  for (let i = s.wishLog.length - 1; i >= 0; i--) {
    const e = s.wishLog[i];
    if (s.simTime - e.t > DAY_MS) break;
    if (e.kind === j.kind && e.named && (j.based ? sameKey(e.named, k) : covers(e.named, k))) return e.answer === 'no';
  }
  return false;
};

/**
 * What the fish already said to this offer: it has the thing, or it turned the
 * same offer down within the last day. Such an answer needs no new question.
 */
export const knownAnswer = (s: WorldState, offer: string): WishResult | null => {
  const k = offerKey(offer);
  if (!k) return null;
  // A thing named only by its kind, such as a TREAT, is had only as the thing it is.
  const has = s.wishes.find((w) => sameKey(identOf(w), k) || (!generic(w) && sameKey(core(w.name), k)));
  if (has) return { answer: 'has', item: has };
  for (let i = s.wishLog.length - 1; i >= 0; i--) {
    const e = s.wishLog[i];
    if (s.simTime - e.t > DAY_MS) break;
    // Before a question only the whole thing counts: a no to a DOG, or a declined BOMB, says nothing yet about a HOT DOG or a BATH BOMB.
    if (e.answer === 'unclear' || !(sameKey(offerKey(e.asked), k) || (e.named && sameKey(e.named, k)))) continue;
    if (e.accepted) return null;
    return { answer: 'no' };
  }
  return null;
};

/** Answers an offer the fish has answered before, the same way, and says so. */
export const answerAgain = (s: WorldState, offer: string, known: WishResult, source: WishRecord['source']): WishResult => {
  if (known.answer === 'has' && known.item) {
    emit(s, 'info', `${fishCalled(s)} ALREADY HAS THE ${known.item.name}: IT IS ${whereIs(known.item.kind)}.`);
    return known;
  }
  return turnAway(s, tidy(offer), source, 'no');
};

/**
 * Records the mind's judgement of an offer and the fish's answer. On a yes the
 * thing is kept and appears on its "?" page; the fish shows its answer with
 * its body, and the world's message says where to find the thing.
 */
export const recordWish = (s: WorldState, offer: string, raw: unknown, source: WishRecord['source']): WishResult => {
  const asked = tidy(offer);
  // The world cleans every judgement itself, whoever made it, and only a fish that can wish answers.
  if (!wishesOpen(s)) {
    logCare(s, 'wish', undefined, `NO FISH TO ANSWER: ${asked.toUpperCase().slice(0, 40)}`);
    return { answer: 'closed' };
  }
  const judged = judge(raw, asked);
  if (!judged.ok) return turnAway(s, asked, source, judged.why === 'unsafe' ? 'no' : 'unclear');
  const j = judged.j;
  const k = identOf(j);
  // Two things named only by their kind, such as two TREATs, are the same only if they are the same thing.
  const same = s.wishes.find((w) => w.kind === j.kind && (sameKey(identOf(w), k) || (!generic(w) && !generic(j) && sameKey(core(w.name), core(j.name)))));
  if (same) return answerAgain(s, asked, { answer: 'has', item: same }, source);
  if (s.wishes.length >= WISH_LIMIT) {
    emit(s, 'info', 'THE "?" PAGES ARE FULL. FORGET SOMETHING ON THEM FIRST.');
    return { answer: 'full' };
  }
  // A want of a coral is met only by a coral.
  const wanted = s.want?.kind === j.kind && (s.want.what !== 'coral' || !!j.coral);
  // The fish decides as the mind thought it through; a thing it turned down today stays turned down,
  // whatever words offer it again and whatever the mind thinks the second time.
  if (turnedDown(s, j, k) || !j.take) return turnAway(s, asked, source, 'no', j.kind, k);
  const id = newId(s);
  // A coral is grown by the tank from its id; it keeps its type, and its sprite is the coral small.
  const coral = j.coral ? (j.coral === 'any' ? coralBySeed(id) : j.coral) : null;
  const look = coral
    ? { sprite: coralSprite(coral, id), coral: { v: 1 as const, type: coral } }
    : { sprite: j.sprite, ...(j.frame2 ? { frame2: j.frame2 } : {}), ...(j.drawing ? { drawing: j.drawing } : {}), ...(j.art ? { art: j.art } : {}) };
  const item: WishItem = {
    id,
    kind: j.kind,
    name: j.name,
    ident: k,
    ...look,
    price: priceFor(j.kind, look.sprite, coral ? undefined : j.frame2),
    asked,
    t: s.simTime,
    source,
    ...(wanted ? { wanted: true } : {}),
    ...(j.mod && !coral ? { mod: j.mod } : {}),
    ...(j.companion && !coral ? { companion: j.companion } : {}),
    ...(j.live ? { live: j.live } : {}),
    ...soundAndSmart({ name: j.name, ident: k, kind: j.kind }, j),
  };
  s.wishes.push(item);
  if (wanted) s.want = null;
  // Each new thing it takes to wakes its curiosity a little.
  meetNew(s);
  emit(s, 'info', `${fishCalled(s)} WANTS IT: THE ${item.name} IS ${whereIs(item.kind)}.`);
  logWish(s, asked, source, 'yes', item, j.kind, k);
  return { answer: 'yes', item };
};

/** The mind could not judge the offer: Claude declined it, so the fish turns away; or the answer came back unreadable. */
export const recordNoJudgement = (s: WorldState, offer: string, source: WishRecord['source'], declined: boolean): WishResult => {
  if (!wishesOpen(s)) return { answer: 'closed' };
  return turnAway(s, tidy(offer), source, declined ? 'no' : 'unclear');
};

/** Takes a wished thing off its "?" page for good, unless it stands in the tank. */
export const forgetWish = (s: WorldState, id: number): { ok: boolean; text: string } => {
  const item = s.wishes.find((w) => w.id === id);
  if (!item) return { ok: false, text: 'THAT IS ALREADY GONE.' };
  if (s.decor.some((d) => d.wishId === id)) return { ok: false, text: `TAKE THE ${item.name} OUT OF THE TANK FIRST.` };
  s.stored = s.stored.filter((i) => i.wishId !== id);
  s.wishes = s.wishes.filter((w) => w !== item);
  logCare(s, 'wish', undefined, `FORGOT ${item.name}`);
  return { ok: true, text: `THE ${item.name} IS GONE FROM THE "?" PAGE.` };
};

/** Notes that a wished thing was used, so the pages and the food strip keep it near the front. */
export const touchWish = (s: WorldState, id: number): void => {
  const item = s.wishes.find((w) => w.id === id);
  if (item) item.lastUsed = s.simTime;
};

/** Why the owner cannot ask yet, in the owner's terms. */
export const wishesClosedReason = (s: WorldState): string => {
  const fish = s.fish;
  if (!fish?.alive) return s.egg ? 'WHEN THE EGG HATCHES AND THE FISH GROWS, IT WILL WANT THINGS.' : 'THERE IS NO FISH TO ASK.';
  const name = fish.name ? fish.name.toUpperCase() : 'YOUR FISH';
  return `ONE DAY ${name} WILL WANT THINGS. SPEND TIME WITH IT AND PLAY, AND THE ? WILL OPEN.`;
};

/** What the mind may know about the fish: what anyone watching could tell, in words. */
export const wishFacts = (s: WorldState): FishFacts => {
  const fish = s.fish!;
  const t = fish.traits;
  const temperament = [
    t.boldness < 0.35 ? 'shy' : t.boldness > 0.65 ? 'bold' : null,
    t.curiosity > 0.65 ? 'curious' : null,
    t.playfulness > 0.65 ? 'playful' : null,
    t.greed > 0.65 ? 'greedy' : null,
    t.activity < 0.35 ? 'calm' : t.activity > 0.65 ? 'lively' : null,
  ].filter((w): w is string => !!w);
  const now = [hungerOf(fish, s.ledger) > 0.6 ? 'hungry' : null, fish.health < 0.6 ? 'unwell' : effectiveStress(fish) > 0.5 ? 'on edge' : null].filter(
    (w): w is string => !!w,
  );
  const takenToday = s.wishLog.filter((e) => e.accepted && s.simTime - e.t < DAY_MS).length;
  const today = takenToday >= 3 ? 'it has already taken several new things today' : takenToday > 0 ? 'it took something new earlier today' : 'it has taken nothing new today';
  return { stage: fish.stage, temperament, now, today };
};

/** Puts a wished decoration or thing in the tank for its price; a wished thing exists once, bought once. */
export const buyWish = (s: WorldState, wishId: number, fx: number, z: number, lift = 0, look: { size?: number; angle?: number } = {}): { ok: boolean; text: string } => {
  const item = s.wishes.find((w) => w.id === wishId);
  if (!item || (item.kind !== 'decor' && item.kind !== 'thing')) return { ok: false, text: 'THAT CANNOT GO IN THE TANK.' };
  if (s.decor.some((d) => d.wishId === wishId)) return { ok: false, text: `THE ${item.name} IS ALREADY IN THE TANK.` };
  if (s.stored.some((i) => i.wishId === wishId)) return { ok: false, text: `THE ${item.name} WAITS IN THE SHOP. PLACE IT FROM THERE, FREE.` };
  if (s.pearls < item.price) return { ok: false, text: `YOU NEED ${item.price} PEARLS.` };
  if (s.decor.length >= decorLimit(s)) return { ok: false, text: 'THE TANK HAS NO ROOM FOR MORE.' };
  // Things hang on the back glass; a home with an opening stands at the back, where the fish
  // goes in, and so does a tall coral; other decorations stand on the floor of the layer chosen.
  const thing = item.kind === 'thing';
  const home = item.sprite.some((row) => row.includes('o'));
  const back = thing || home || coralAtBack(item) || z > 0.5;
  const coral = coralTypeOf(item);
  if (coral && !coralFits(s, coral, back ? 1 : 0)) return { ok: false, text: NO_FLOOR };
  s.pearls -= item.price;
  s.ledger.pearlsSpent += item.price;
  if (coral) plantCoral(s, item);
  s.decor.push({
    id: newId(s),
    kind: 'wish',
    fx: clamp(fx, 0.08, 0.92),
    seed: item.id,
    // A coral's decoration carries how far it has grown.
    scale: coral ? coralStageAt(item, s.simTime) / CORAL_LAST_STAGE : 1,
    z: back ? 1 : 0,
    wishId,
    ...(thing ? { lift: clamp(lift, 0.15, 0.8) } : {}),
    ...(coral ? {} : lookOf(look)),
  });
  s.ledger.lastDecorAt = s.simTime;
  touchWish(s, wishId);
  settleWant(s);
  meetNew(s);
  logCare(s, 'buy', item.price, item.name);
  // A thing hangs on the back glass, which the owner tapped; a decoration may stand at the back without being asked to.
  return { ok: true, text: `PLACED THE ${item.name}${back && !thing ? ' AT THE BACK' : ''}.` };
};

/** What an empty offer offers when the fish wants something by itself. */
export const WANT_OFFER: Record<WishKind, string> = { food: 'a treat', decor: 'a home', game: 'a toy', thing: 'something new to look at' };

/** What an empty offer offers when the fish wants a coral. */
export const CORAL_OFFER = 'a coral';

/**
 * The words an empty offer stands for when the fish wants this kind of thing,
 * or null when they would get nowhere, so the owner types something new: the
 * fish already has what they name, whatever it was called, or turned them
 * down within the day.
 */
export const wantOffer = (s: WorldState, kind: WishKind): string | null => {
  if (kind === 'decor' && s.want?.what === 'coral') {
    // A coral the fish has is one to place, not to offer again.
    return s.wishes.some((w) => coralTypeOf(w)) || knownAnswer(s, CORAL_OFFER) ? null : CORAL_OFFER;
  }
  const words = WANT_OFFER[kind];
  const name = core(nameFor(words, null, kind, kind === 'decor'));
  const has = s.wishes.some((w) => w.kind === kind && ((!generic(w) && sameKey(core(w.name), name)) || tidy(w.asked).toLowerCase() === words));
  return has || knownAnswer(s, words) ? null : words;
};

/** A coral's sprite: the coral small, at the size of any wished decoration, for the "?" pages and builds that know no coral. */
export const coralSprite = (type: CoralType, id: number): string[] => coralThumb(type, id, ART_SIZE.decor);

/**
 * For checks and pictures: puts a coral of a type in the tank at once, as if
 * the fish had taken it and the owner placed it, planted `stage` stages ago, so
 * it shows that stage now. Free, and past the floor's room. Returns its decoration's id.
 */
export const devCoral = (s: WorldState, type: CoralType, stage = CORAL_LAST_STAGE, fx = 0.62, z = 1): number => {
  const id = newId(s);
  const st = clamp(Math.round(stage), 0, CORAL_LAST_STAGE);
  const name = `${type === 'seapen' ? 'SEA PEN' : type.toUpperCase()} CORAL`;
  const item: WishItem = {
    id,
    kind: 'decor',
    name,
    ident: name,
    sprite: coralSprite(type, id),
    coral: { v: 1, type, planted: s.simTime - st * CORAL_STAGE_DAYS * DAY_MS },
    price: 0,
    asked: `a ${type} coral`,
    t: s.simTime,
    source: 'dev',
    sound: { preset: 'none' },
    smart: null,
  };
  s.wishes.push(item);
  const back = coralAtBack(item) || z > 0.5;
  const d = { id: newId(s), kind: 'wish' as const, fx: clamp(fx, 0.08, 0.92), seed: id, scale: st / CORAL_LAST_STAGE, z: back ? 1 : 0, wishId: id };
  s.decor.push(d);
  return d.id;
};

/**
 * Whether the game can use a mind's answer to an offer as it came. An answer the mind said it
 * understood but that fails the checks (a drawing out of bounds, a missing part) cannot be used,
 * and a quick question is asked once more a gear up. A plain no, or an offer found unsafe, stands.
 */
export const wishUsable = (raw: unknown, offer: string): boolean => {
  const j = judge(raw, offer);
  if (j.ok || j.why === 'unsafe') return true;
  return !(raw && typeof raw === 'object' && (raw as Record<string, unknown>).understood === true);
};
