/**
 * Coral as the tank shows it around the fish. A coral stands as one piece in
 * its layer, sized and placed by wishShape (see shapes.ts). A staghorn colony,
 * once it has grown big enough, also reaches the front of the tank: one or two
 * sparse stands of its own grow on the sand in front of the hazed mass at the
 * back, each at its own depth, so the fish swims past the coral, through it, and
 * behind its nearer branches. Everything about the stands comes from the
 * coral's seed, so the save holds nothing more than it did.
 *
 * A stand is drawn behind the fish or over it by the rule the message bottle
 * keeps: it wants to be over the fish when the fish swims deeper than it by a
 * margin, and it changes side only while the fish covers none of its drawn
 * pixels, so it never jumps in front of the fish or behind it in plain view.
 * The tests that ask whether the fish meets a coral read its drawn pixels, not
 * its box, which for a coral this big would cover most of the water.
 */
import { CORAL_LAST_STAGE, coralArt, coralRng, inkIn, subSeed } from '../art/coral';
import type { CoralArt } from '../art/coral';
import { INK, PAPER } from '../render/raster';
import type { Raster } from '../render/raster';
import { coralOf, decorStage } from '../world/coral';
import type { Decor, WorldState } from '../world/types';
import { floorAt } from './geom';
import type { TankGeom } from './geom';
import { coralRoom, geomKey, rockShape, wishShape } from './shapes';

/** Part of a coral drawn as one piece: the coral itself (index 0), or a stand in front of its colony. */
export interface CoralSlice {
  /** The decoration and the part, as a key that stays the same while the coral stands. */
  key: string;
  decorId: number;
  index: number;
  /** Depth, 0 the front glass, 1 the back. */
  k: number;
  x0: number;
  y0: number;
  art: CoralArt;
}

/** A staghorn colony grows stands in front of it from this stage on, when it has outgrown the cave. */
export const STAND_STAGE = 3;
/** How much deeper than a stand the fish must swim before the stand is drawn over it, and how much shallower before it is drawn behind. */
export const STAND_MARGIN = 0.06;

/** How many drawn pixels of a slice lie in a box in tank pixels, from (x0, y0) to before (x1, y1). */
export const sliceInk = (sl: Pick<CoralSlice, 'x0' | 'y0' | 'art'>, x0: number, y0: number, x1: number, y1: number): number =>
  inkIn(sl.art, x0 - sl.x0, y0 - sl.y0, x1 - sl.x0, y1 - sl.y0);

/** Whether a slice has a drawn pixel within `pad` of a point. */
export const sliceNear = (sl: Pick<CoralSlice, 'x0' | 'y0' | 'art'>, x: number, y: number, pad: number): boolean =>
  sliceInk(sl, Math.floor(x - pad), Math.floor(y - pad), Math.floor(x + pad) + 1, Math.floor(y + pad) + 1) > 0;

const standsKept = new Map<number, { key: string; stands: CoralSlice[] }>();

/** The colony that has stands: the first staghorn standing at the back grown far enough; only one a tank. */
const colonyOf = (s: Pick<WorldState, 'decor' | 'wishes'>): Decor | null =>
  s.decor.find((d) => d.z > 0.5 && coralOf(s, d)?.type === 'staghorn' && decorStage(d) >= STAND_STAGE) ?? null;

/**
 * The stands in front of the tank's colony, if it has one: one or two, each
 * at a depth from 0.2 to 0.35, on the sand there, a share of the room there
 * and lower than the colony,
 * to one side of the colony's middle or the other, clear of every cave's
 * mouth, and grown, sparse, from stage STAND_STAGE to full as the colony grows.
 */
export const frontStands = (g: TankGeom, s: Pick<WorldState, 'decor' | 'wishes' | 'fish'>): CoralSlice[] => {
  const d = colonyOf(s);
  if (!d) return [];
  const c = coralOf(s, d)!;
  const main = wishShape(g, d, c.item);
  const caves = s.decor.filter((x) => x.kind === 'cave');
  const key = `${geomKey(g)}:${main.x0}:${main.w}:${decorStage(d)}:${c.item.id}:${caves.map((x) => `${x.fx},${x.seed},${x.scale}`).join(';')}`;
  const kept = standsKept.get(d.id);
  if (kept && kept.key === key) return kept.stands;
  const seed = c.item.id;
  const rand = coralRng(subSeed(seed, 9));
  const n = rand() < 0.55 ? 2 : 1;
  const first = rand() < 0.5 ? -1 : 1;
  const holes = caves.map((x) => rockShape(g, x).hole).filter((h) => !!h);
  const stage = Math.round(((decorStage(d) - STAND_STAGE) * CORAL_LAST_STAGE) / (CORAL_LAST_STAGE - STAND_STAGE));
  const cx = main.x0 + main.w / 2;
  const stands: CoralSlice[] = [];
  for (let i = 0; i < n; i++) {
    const k = 0.2 + 0.15 * rand();
    const r = coralRoom(g, k);
    // Narrower than about 30 pixels a stand is a bare stick; wider than about 50 it hides too much of the fish.
    const fw = 0.15 + 0.05 * rand();
    // Lower than its colony, so it reads as a nearer part of it, not a tree of its own.
    const H = Math.round(Math.min(120, (0.42 + 0.14 * rand()) * r.depth, 0.75 * main.h));
    const W = Math.round(Math.min(0.3 * r.room, Math.max(30, 0.4 * H, Math.min(52, fw * r.room))));
    const off = (0.18 + 0.2 * rand()) * main.w;
    const art = coralArt('staghorn', subSeed(seed, 10 + i), W, H, stage, true);
    const y0 = Math.round(floorAt(g, k)) + 1 - art.h;
    // To its own side of the colony, or the other if that is where a cave's mouth is; none if both are.
    const side = n === 2 ? (i === 0 ? first : -first) : first;
    for (const sd of [side, -side]) {
      const x0 = Math.round(Math.max(r.lo, Math.min(r.hi - art.w, cx + sd * off - art.w / 2)));
      if (holes.some((h) => x0 - 2 < h.x + h.rx + 2 && x0 + art.w + 2 > h.x - h.rx - 2)) continue;
      stands.push({ key: `${d.id}:${i + 1}`, decorId: d.id, index: i + 1, k, x0, y0, art });
      break;
    }
  }
  if (standsKept.size > 16) standsKept.clear();
  standsKept.set(d.id, { key, stands });
  return stands;
};

/**
 * Every piece of a coral: the coral itself, where wishShape stands it, and the
 * stands in front of it if it is the tank's colony. Empty for anything else.
 */
export const coralSlices = (g: TankGeom, s: Pick<WorldState, 'decor' | 'wishes' | 'fish'>, d: Decor): CoralSlice[] => {
  const c = coralOf(s, d);
  if (!c) return [];
  const sh = wishShape(g, d, c.item);
  if (!sh.coral) return [];
  const main: CoralSlice = { key: `${d.id}:0`, decorId: d.id, index: 0, k: d.z > 0.5 ? 1 : 0, x0: sh.x0, y0: sh.y0, art: sh.coral };
  return [main, ...frontStands(g, s).filter((sl) => sl.decorId === d.id)];
};

/**
 * Draws a coral with its top left at (x0, y0): its dark rim, then its light
 * and dark pixels. Where `only` is given, only over the pixels drawn there,
 * as a stand is drawn again over the fish that has swum behind it.
 */
export const drawCoralArt = (r: Raster, a: CoralArt, x0: number, y0: number, only?: Raster): void => {
  const put = (x: number, y: number, v: typeof INK | typeof PAPER) => {
    if (x < 0 || y < 0 || x >= r.w || y >= r.h) return;
    if (only && !only.px[y * only.w + x]) return;
    r.px[y * r.w + x] = v;
  };
  const rw = a.w + 2;
  for (let q = 0; q < a.rim.length; q++) {
    const i = a.rim[q];
    put(x0 + (i % rw) - 1, y0 + Math.floor(i / rw) - 1, PAPER);
  }
  for (let y = 0; y < a.h; y++)
    for (let x = 0; x < a.w; x++) {
      const v = a.px[y * a.w + x];
      if (v) put(x0 + x, y0 + y, v === 2 ? INK : PAPER);
    }
};

/** Marks a coral's one-pixel lines in a mask the size of the raster, to keep them whole through the back layer's haze. */
export const markCoralLines = (lines: Uint8Array, w: number, h: number, a: CoralArt, x0: number, y0: number): void => {
  for (let q = 0; q < a.lines.length; q++) {
    const i = a.lines[q];
    const x = x0 + (i % a.w);
    const y = y0 + Math.floor(i / a.w);
    if (x >= 0 && y >= 0 && x < w && y < h) lines[y * w + x] = 1;
  }
};

type Box = { x0: number; y0: number; x1: number; y1: number };

/**
 * Which side of the fish each stand is drawn on, kept from frame to frame as
 * the page keeps the bottle's. A stand wants to be over the fish once the fish
 * swims deeper than it by STAND_MARGIN, and behind it once the fish is
 * shallower by as much; between, it stays as it was. It changes side only
 * while the fish, as drawn, covers none of its drawn pixels.
 */
export class CoralSides {
  private over = new Map<string, boolean>();

  update(stands: CoralSlice[], depth: number, box: Box | null): void {
    const seen = new Set<string>();
    for (const sl of stands) {
      seen.add(sl.key);
      const now = this.over.get(sl.key);
      // A stand that has just grown takes the side the fish's depth gives it.
      if (now === undefined) {
        this.over.set(sl.key, depth > sl.k);
        continue;
      }
      const want = depth > sl.k + STAND_MARGIN ? true : depth < sl.k - STAND_MARGIN ? false : now;
      if (want !== now && !(box && sliceInk(sl, box.x0, box.y0, box.x1, box.y1) > 0)) this.over.set(sl.key, want);
    }
    for (const k of [...this.over.keys()]) if (!seen.has(k)) this.over.delete(k);
  }

  /** Whether a stand is drawn over the fish now. */
  isOver(key: string): boolean {
    return this.over.get(key) ?? false;
  }
}
