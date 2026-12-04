/**
 * Outlines of rocks and caves, shared by the drawing and by the snails that
 * crawl over them, so a snail always climbs the rock that is drawn.
 */
import { clamp, clamp01, hash2 } from '../util/math';
import type { Pt } from '../render/raster';
import type { Decor, FishState } from '../world/types';
import { lengthFor } from '../world/biology';
import { maxHalfWidth } from '../creature/fishRender';
import { floorAt, leftAt, rightAt, scaleAt, toXAt } from './geom';
import type { TankGeom } from './geom';

export interface Hole {
  x: number;
  y: number;
  rx: number;
  ry: number;
}

export interface RockShape {
  /** Outline: the left foot, the arc over the top from left to right, the right foot. */
  pts: Pt[];
  cx: number;
  base: number;
  W: number;
  H: number;
  /** The opening of a cave, in pixels. */
  hole: Hole | null;
}

const ARC = 9;

/**
 * The left edge of something `size` pixels wide that would start at `x`,
 * moved inside the walls `lo`..`hi` of its layer, so nothing pokes through the
 * side glass; centred between them when it is wider than the room.
 */
const inside = (x: number, size: number, lo: number, hi: number): number => (size >= hi - lo ? (lo + hi - size) / 2 : clamp(x, lo, hi - size));

export const rockShape = (g: TankGeom, d: Decor): RockShape => {
  const k = d.z > 0.5 ? 1 : 0;
  const sc = scaleAt(k);
  const base = floorAt(g, k) + 2;
  const big = g.w > 220 ? 1.15 : 1;
  const cave = d.kind === 'cave';
  // A cave is a broad, tall rock sized to the tank, so its hole fits a fish that has grown into the tank.
  const W = (cave ? 0.3 * Math.min(g.w, g.h) * (0.9 + 0.2 * d.scale) : (16 + 8 * d.scale) * big) * sc;
  const H = W * (cave ? 0.62 + hash2(d.seed, 3) * 0.1 : 0.5 + hash2(d.seed, 3) * 0.25);
  const cx = inside(toXAt(g, d.fx, k) - W / 2, W, leftAt(g, k), rightAt(g, k)) + W / 2;
  const pts: Pt[] = [{ x: cx - W / 2, y: base }];
  for (let i = 0; i < ARC; i++) {
    const a = Math.PI - (i * Math.PI) / (ARC - 1);
    const rad = 1 + (hash2(d.seed, i) - 0.5) * (cave ? 0.2 : 0.35);
    // The bumps raise the top fully but widen the sides less toward the floor, so the outline
    // runs from foot to foot without folding back, both feet stand on the floor, and a snail
    // climbing it never meets an overhang.
    const widen = 1 + (rad - 1) * Math.sin(a) ** 2;
    pts.push({ x: cx + Math.cos(a) * (W / 2) * widen, y: base - Math.sin(a) * H * rad });
  }
  pts.push({ x: cx + W / 2, y: base });
  let hole: Hole | null = null;
  if (cave) {
    hole = {
      x: cx + (hash2(d.seed, 21) - 0.5) * W * 0.18,
      y: base - H * 0.42,
      rx: Math.max(3, W * 0.19),
      ry: Math.max(3, H * 0.3),
    };
  }
  return { pts, cx, base, W, H, hole };
};

/** Height of the rock's top at column x, or null where the rock is not. */
export const rockTopAt = (shape: RockShape, x: number): number | null => outlineTopAt(shape.pts, x);

/** Height at column x of an outline whose points run from left to right, or null outside it. */
export const outlineTopAt = (p: Pt[], x: number): number | null => {
  if (!p.length || x < p[0].x || x > p[p.length - 1].x) return null;
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i];
    const b = p[i + 1];
    const lo = Math.min(a.x, b.x);
    const hi = Math.max(a.x, b.x);
    if (x < lo || x > hi) continue;
    const t = hi - lo < 1e-6 ? 0 : (x - a.x) / (b.x - a.x);
    return a.y + (b.y - a.y) * t;
  }
  return null;
};

export interface WishShape {
  /** Top left of the sprite and the size of one of its cells, in pixels. */
  x0: number;
  y0: number;
  px: number;
  w: number;
  h: number;
  /** The opening of a home, from its 'o' cells, in pixels. */
  hole: Hole | null;
}

/**
 * The smallest opening the fish passes through at the back: its height with
 * its fins, and its depth seen end on. A fish squeezes, so the opening's
 * half-height need only clear the fish's half-height and a pixel.
 */
export const openingNeed = (fish: Pick<FishState, 'growth' | 'stage' | 'form'> | null | undefined): { rx: number; ry: number } => {
  if (!fish) return { rx: 0, ry: 0 };
  const L = lengthFor(fish.growth);
  const fins = 1 + 0.45 * (fish.form?.finScale ?? 1);
  return { ry: maxHalfWidth(L, fish.stage) * scaleAt(1) * fins + 1, rx: scaleAt(1) * 0.075 * L + 1 };
};

/** The block of 'o' cells in a home's sprite, in cells; null when it has none. */
export const openingCells = (rows: string[]): { x0: number; y0: number; w: number; h: number } | null => {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++)
      if (row[x] === 'o') {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  });
  return Number.isFinite(x0) ? { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } : null;
};

/**
 * Where a wished decoration or thing stands, drawn with whole-pixel cells in
 * both layers so its lines stay even; the raised floor and the haze show the
 * back. A home is drawn just big enough for the fish to go in, `need` being
 * the opening the fish needs now, so it grows with the fish within the room
 * the tank has.
 */
export const wishShape = (g: TankGeom, d: Decor, item: { sprite: string[] }, need: { rx: number; ry: number } | null = null): WishShape => {
  const k = d.z > 0.5 ? 1 : 0;
  const rows = item.sprite;
  const h = rows.length;
  const w = rows.reduce((m, row) => Math.max(m, row.length), 0);
  const open = openingCells(rows);
  let px = 2;
  if (open && need) {
    const fit = Math.ceil(Math.max((2 * need.ry) / open.h, (2 * need.rx) / open.w));
    const room = Math.floor(Math.min(((rightAt(g, k) - leftAt(g, k)) * 0.45) / w, ((floorAt(g, k) - g.surfaceY) * 0.6) / h));
    px = clamp(fit, 2, Math.max(2, room));
  }
  const floor = floorAt(g, k) + 1;
  const lift = clamp01(d.lift ?? 0) * Math.max(0, floor - g.surfaceY - h * px - 2);
  // Within the walls of its layer, so a home placed near a side keeps its opening where the fish can reach it.
  const x0 = Math.round(inside(toXAt(g, d.fx, k) - (w * px) / 2, w * px, Math.ceil(leftAt(g, k)), Math.floor(rightAt(g, k))));
  const y0 = Math.round(floor - lift - h * px);
  const hole: Hole | null = open
    ? { x: x0 + (open.x0 + open.w / 2) * px, y: y0 + (open.y0 + open.h / 2) * px, rx: Math.max(2, (open.w * px) / 2), ry: Math.max(2, (open.h * px) / 2) }
    : null;
  return { x0, y0, px, w, h, hole };
};

/**
 * The top of a wished thing standing on the floor, as an outline from left to
 * right for the snails that climb it: the middle of each column's top cell,
 * joined to the next column's and to the floor half a cell beyond each side.
 * A snail climbs the sprite's steps instead of jumping them, and lies on the
 * drawn top along a level run. Where the thing stands against a side wall,
 * with no room for that ramp, its top runs to the wall, so a snail coming
 * down the glass steps onto it rather than crawling down over its face.
 */
export const wishTop = (g: TankGeom, d: Decor, shape: WishShape, rows: string[]): Pt[] => {
  const k = d.z > 0.5 ? 1 : 0;
  const ground = floorAt(g, k);
  const { x0, y0, px, w } = shape;
  if (w < 1) return [];
  const pts: Pt[] = [];
  for (let col = 0; col < w; col++) {
    const row = rows.findIndex((r) => r[col] === '#' || r[col] === 'o');
    pts.push({ x: x0 + (col + 0.5) * px, y: row < 0 ? ground : y0 + row * px });
  }
  const first = pts[0];
  const last = pts[w - 1];
  const lo = leftAt(g, k);
  const hi = rightAt(g, k);
  pts.unshift(lo > first.x - px && lo < first.x ? { x: lo, y: first.y } : { x: first.x - px, y: ground });
  pts.push(hi < last.x + px && hi > last.x ? { x: hi, y: last.y } : { x: last.x + px, y: ground });
  return pts;
};

/** Whether a pixel lies inside a hole's opening. */
export const inHole = (h: Hole, x: number, y: number): boolean => {
  const u = (x + 0.5 - h.x) / h.rx;
  const v = (y + 0.5 - h.y) / h.ry;
  return u * u + v * v <= 1;
};
