/**
 * Outlines of rocks and caves, shared by the drawing and by the snails that
 * crawl over them, so a snail always climbs the rock that is drawn.
 */
import { clamp, clamp01, hash2 } from '../util/math';
import type { Pt } from '../render/raster';
import type { Decor, FishState, WishCoral, WishKind } from '../world/types';
import { ART_SIZE, OLD_SPRITE, drawingRows } from '../art/look';
import { coralArt, coralSize } from '../art/coral';
import type { CoralArt, CoralType } from '../art/coral';
import { coralTypeOf, decorStage } from '../world/coral';
import type { Drawing } from '../art/shapes';
import { rowsSize, solidCell } from '../render/sprite';
import { lengthFor } from '../world/biology';
import { maxHalfWidth } from '../creature/fishRender';
import { floorAt, leftAt, rightAt, scaleAt, surfaceAt, toXAt } from './geom';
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
  const W = (cave ? 0.3 * Math.min(g.w, g.h) * (0.9 + 0.2 * d.scale) : (16 + 8 * d.scale) * big) * sc * sizeOf(d);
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
  const angle = d.angle ?? 0;
  if (Math.abs(angle) > 1e-3) {
    // Turned about the middle of its foot and sunk into the gravel until its higher foot meets the
    // floor, as a tilted rock sits half buried; what lies under the floor is cut away.
    const c = Math.cos(angle);
    const sn = Math.sin(angle);
    const turn = (p: Pt): Pt => ({ x: cx + (p.x - cx) * c - (p.y - base) * sn, y: base + (p.x - cx) * sn + (p.y - base) * c });
    const turned = pts.map(turn);
    const drop = base - Math.min(turned[0].y, turned[turned.length - 1].y);
    for (const p of turned) p.y += drop;
    if (hole) {
      const h = turn(hole);
      hole = { ...hole, x: h.x, y: h.y + drop };
    }
    return { pts: cutBelow(turned, base), cx, base, W, H, hole };
  }
  return { pts, cx, base, W, H, hole };
};

/**
 * An outline cut along the floor: the part above row `floor` kept, the edges that cross it ended
 * on it, and the cut run along the floor, so the outline still goes from foot to foot.
 */
const cutBelow = (pts: Pt[], floor: number): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (a.y <= floor) out.push(a);
    if (!b) break;
    if ((a.y <= floor) !== (b.y <= floor)) {
      const t = (floor - a.y) / (b.y - a.y);
      out.push({ x: a.x + (b.x - a.x) * t, y: floor });
    }
  }
  return out.length >= 3 ? out : pts;
};

/** The size the owner gave a decoration, as a factor; 1 when never changed. */
export const sizeOf = (d: { size?: number }): number => (d.size && Number.isFinite(d.size) ? clamp(d.size, SIZE_MIN, SIZE_MAX) : 1);
/** The smallest and largest size the owner may give a decoration; a thing with an opening the fish uses keeps at least its own size. */
export const SIZE_MIN = 0.5;
export const SIZE_MAX = 2.5;

/**
 * Rows of sprite codes turned by `angle` radians about their middle, cell by cell, and trimmed to
 * what they hold, so a turned thing stands on its lowest cell. Kept by the rows and the angle,
 * since the rows of a wished thing are asked for many times a frame.
 */
const turnedKept = new WeakMap<string[], Map<string, string[]>>();
export const turnRows = (rows: string[], angle: number, bury = false): string[] => {
  const key = `${angle.toFixed(4)}:${bury ? 1 : 0}`;
  let kept = turnedKept.get(rows);
  if (!kept) turnedKept.set(rows, (kept = new Map()));
  const hit = kept.get(key);
  if (hit) return hit;
  const h = rows.length;
  const w = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const c = Math.cos(angle);
  const sn = Math.sin(angle);
  const cx = w / 2;
  const cy = h / 2;
  // The turned grid's bounds, from the four corners.
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]]) {
    xs.push(cx + (x - cx) * c - (y - cy) * sn);
    ys.push(cy + (x - cx) * sn + (y - cy) * c);
  }
  const x0 = Math.floor(Math.min(...xs));
  const y0 = Math.floor(Math.min(...ys));
  const x1 = Math.ceil(Math.max(...xs));
  const y1 = Math.ceil(Math.max(...ys));
  const out: string[] = [];
  for (let y = y0; y < y1; y++) {
    let line = '';
    for (let x = x0; x < x1; x++) {
      // Each new cell takes the old cell under its middle, turned back.
      const px = x + 0.5 - cx;
      const py = y + 0.5 - cy;
      // A hair added, so a cell that falls exactly on a boundary, as at a right angle, is read the same each time.
      const ox = Math.floor(cx + px * c + py * sn + 1e-6);
      const oy = Math.floor(cy - px * sn + py * c + 1e-6);
      line += rows[oy]?.[ox] ?? '.';
    }
    out.push(line);
  }
  // Trimmed to its solid cells, so the thing centres on what it holds. Standing on a floor, it is
  // sunk until the higher end of its old foot meets the floor, and what is below is buried; hung,
  // it keeps all of itself.
  const solid = (ch: string | undefined) => ch !== undefined && ch !== '.' && ch !== ' ';
  if (bury) {
    const footY = (x: number) => cy + (x - cx) * sn + (h - cy) * c;
    const cut = Math.max(1, Math.min(out.length, Math.round(Math.min(footY(0), footY(w)) - y0)));
    out.length = cut;
  }
  let top = 0;
  let bottom = out.length - 1;
  while (top < bottom && ![...out[top]].some(solid)) top++;
  while (bottom > top && ![...out[bottom]].some(solid)) bottom--;
  const band = out.slice(top, bottom + 1);
  let left = 0;
  let right = (band[0]?.length ?? 1) - 1;
  while (left < right && !band.some((r) => solid(r[left]))) left++;
  while (right > left && !band.some((r) => solid(r[right]))) right--;
  const made = band.map((r) => r.slice(left, right + 1));
  // A spinning thing comes round through about fifty turnings; they are kept, so it is drawn from them.
  if (kept.size > 64) kept.delete(kept.keys().next().value!);
  kept.set(key, made);
  return made;
};

/** Height of the rock's top at column x, or null where the rock is not. */
export const rockTopAt = (shape: RockShape, x: number): number | null => outlineTopAt(shape.pts, x);

/**
 * Height at column x of the top of an outline, or null outside it: the highest of its edges over
 * that column, so an outline turned by the owner, which may run back on itself, gives its top.
 */
export const outlineTopAt = (p: Pt[], x: number): number | null => {
  if (!p.length) return null;
  let top: number | null = null;
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i];
    const b = p[i + 1];
    const lo = Math.min(a.x, b.x);
    const hi = Math.max(a.x, b.x);
    if (x < lo || x > hi) continue;
    const t = hi - lo < 1e-6 ? 0 : (x - a.x) / (b.x - a.x);
    const y = hi - lo < 1e-6 ? Math.min(a.y, b.y) : a.y + (b.y - a.y) * t;
    if (top === null || y < top) top = y;
  }
  return top;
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
  /** The rows drawn there, `px` pixels a cell: the sprite, or the drawing at the size it stands at. */
  rows: string[];
  /** For a coral, the coral as grown at that size and stage, with its mask and outline (see art/coral.ts). */
  coral?: CoralArt;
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

/** How many pixels a cell of a sprite drawn as rows takes: two at the old sizes, one for a finer sprite. */
export const spritePx = (rows: string[]): number => (Math.max(rows.length, ...rows.map((r) => r.length)) > OLD_SPRITE ? 1 : 2);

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
 * the tank has. A thing drawn in shapes is rasterised afresh at the size it
 * stands at, one cell a pixel, so a home that grows stays crisp; a thing drawn
 * as rows only takes two pixels a cell at the old sizes, and one when finer.
 * A moving drawing is drawn in pose `step`; every pose has the same box, so
 * the thing stands in the same place whatever its pose.
 */
export const wishShape = (
  g: TankGeom,
  d: Decor,
  item: { sprite: string[]; drawing?: Drawing; kind?: WishKind; id?: number; coral?: WishCoral },
  need: { rx: number; ry: number } | null = null,
  step = 0,
): WishShape => {
  const grown = coralShape(g, d, item);
  if (grown) return grown;
  const k = d.z > 0.5 ? 1 : 0;
  // Room for a home: under half the layer's width, and under three fifths of the water's depth.
  const room = (w: number, h: number) => Math.min(((rightAt(g, k) - leftAt(g, k)) * 0.45) / w, ((floorAt(g, k) - g.surfaceY) * 0.6) / h);
  let rows = item.sprite;
  let px = spritePx(rows);
  if (item.drawing) {
    const kind = item.kind ?? 'decor';
    const doors = kind === 'decor';
    const base = Math.max(4, Math.round(ART_SIZE[kind] * sizeOf(d)));
    rows = drawingRows(item.drawing, base, doors, step);
    px = 1;
    const open = openingCells(rows);
    if (open && need) {
      const size0 = rowsSize(rows);
      const most = Math.max(1, room(size0.w, size0.h));
      const scale = clamp(Math.max((2 * need.ry) / open.h, (2 * need.rx) / open.w), 1, most);
      // The doorway grows with the drawing, near enough: a pixel more at a time until the fish fits or the room runs out.
      for (let size = Math.ceil(base * scale), i = 0; scale > 1 && i < 12; size++, i++) {
        rows = drawingRows(item.drawing, size, doors, step);
        const o = openingCells(rows);
        if (!o || (o.h >= 2 * need.ry && o.w >= 2 * need.rx) || size + 1 > base * most) break;
      }
    }
  } else {
    px = Math.max(1, Math.round(px * sizeOf(d)));
    const open = openingCells(rows);
    if (open && need) {
      const { w, h } = rowsSize(rows);
      const fit = Math.ceil(Math.max((2 * need.ry) / open.h, (2 * need.rx) / open.w));
      px = clamp(fit, px, Math.max(px, Math.floor(room(w, h))));
    }
  }
  // Turned by the owner: the cells turned about the middle, and the thing stands on its lowest one.
  if (Math.abs(d.angle ?? 0) > 1e-3) rows = turnRows(rows, d.angle ?? 0, item.kind !== 'thing');
  const { w, h } = rowsSize(rows);
  const open = openingCells(rows);
  const floor = floorAt(g, k) + 1;
  const lift = clamp01(d.lift ?? 0) * Math.max(0, floor - g.surfaceY - h * px - 2);
  // Within the walls of its layer, so a home placed near a side keeps its opening where the fish can reach it.
  const x0 = Math.round(inside(toXAt(g, d.fx, k) - (w * px) / 2, w * px, Math.ceil(leftAt(g, k)), Math.floor(rightAt(g, k))));
  const y0 = Math.round(floor - lift - h * px);
  const hole: Hole | null = open
    ? { x: x0 + (open.x0 + open.w / 2) * px, y: y0 + (open.y0 + open.h / 2) * px, rx: Math.max(2, (open.w * px) / 2), ry: Math.max(2, (open.h * px) / 2) }
    : null;
  return { x0, y0, px, w, h, hole, rows };
};

/**
 * How near a side glass something may stand before a snail can no longer get
 * down between them: about a snail's length. Nearer than this, a snail coming
 * down the glass steps onto its top instead.
 */
export const SNAIL_ROOM = 6;

/** How far a coral keeps from each side glass: a snail's room and a little more, so snails come down the glass past it. */
export const CORAL_GLASS = SNAIL_ROOM + 2;

/**
 * The room a coral has at depth k: the layer's width between the glass, less
 * CORAL_GLASS at each side, and the water's depth from the floor to the
 * surface seen there. A coral's size is a share of these, so a bigger tank
 * grows a bigger coral, as it brings a bigger cave.
 */
export const coralRoom = (g: TankGeom, k: number): { room: number; depth: number; lo: number; hi: number } => {
  const lo = Math.ceil(leftAt(g, k)) + CORAL_GLASS;
  const hi = Math.floor(rightAt(g, k)) - CORAL_GLASS;
  return { room: hi - lo, depth: floorAt(g, k) - surfaceAt(g, k), lo, hi };
};

/** A coral grown for depth k at its stage: its size from the room there, its look from its type and seed. */
export const coralPiece = (g: TankGeom, k: number, type: CoralType, seed: number, stage: number): CoralArt => {
  const r = coralRoom(g, k);
  const { W, H } = coralSize(type, seed, r.room, r.depth);
  return coralArt(type, seed, W, H, stage);
};

/** Where each coral stands as last worked out, by decoration, so the tank does not work it out again every frame. */
const coralShapes = new Map<number, { key: string; shape: WishShape }>();

/** A geometry as a key, for what is kept by geometry. */
export const geomKey = (g: TankGeom): string => `${g.w}x${g.h}:${g.surfaceY}:${g.gravelY}:${g.left}:${g.right}:${g.rise}:${g.inset}`;

/**
 * Where a wished coral stands, or null for anything else: grown at its stage
 * to a share of its layer, standing on the floor there, kept a snail's room
 * and more from each side glass.
 */
const coralShape = (g: TankGeom, d: Decor, item: { id?: number; coral?: WishCoral }): WishShape | null => {
  const type = coralTypeOf(item);
  if (!type) return null;
  const k = d.z > 0.5 ? 1 : 0;
  const seed = item.id ?? d.seed;
  const stage = decorStage(d);
  const key = `${geomKey(g)}:${k}:${d.fx}:${type}:${seed}:${stage}`;
  const kept = coralShapes.get(d.id);
  if (kept && kept.key === key) return kept.shape;
  const art = coralPiece(g, k, type, seed, stage);
  const r = coralRoom(g, k);
  const x0 = Math.round(inside(toXAt(g, d.fx, k) - art.w / 2, art.w, r.lo, r.hi));
  const y0 = Math.round(floorAt(g, k) + 1 - art.h);
  const shape: WishShape = { x0, y0, px: 1, w: art.w, h: art.h, hole: null, rows: art.rows, coral: art };
  if (coralShapes.size > 64) coralShapes.clear();
  coralShapes.set(d.id, { key, shape });
  return shape;
};

/**
 * The top of a wished thing standing on the floor, as an outline from left to
 * right for the snails that climb it. A snail keeps to what is drawn: it
 * stands on top of a column's ink, and it climbs up or down only a face that
 * is drawn all the way. Where a column hangs over open water (a battlement
 * over a recessed wall, cheeks wider than the jaw, a cap on a stem) it stays
 * on what lies below and climbs where the drawing reaches down to it. It
 * climbs a tall step close against the face, over the face's own cell, so it
 * never rises through the water beside it, a low step from the middle of one
 * cell to the middle of the next, and it lies level along a run of tops.
 * Where the thing stands too near a side glass for a snail to get
 * down between them, its top runs to the glass, so a snail coming down the
 * glass steps onto it rather than crawling down over its face.
 */
export const wishTop = (g: TankGeom, d: Decor, shape: WishShape, rows: string[] = shape.rows): Pt[] => {
  // Kept by the rows drawn and where they stand: snails read it many times a frame, and a coral's is big.
  const key = `${geomKey(g)}:${d.z > 0.5 ? 1 : 0}:${shape.x0}:${shape.y0}:${shape.px}:${shape.w}:${shape.h}`;
  let kept = topsKept.get(rows);
  if (!kept) topsKept.set(rows, (kept = new Map()));
  const top = kept.get(key);
  if (top) return top;
  const made = topOf(g, d, shape, rows);
  if (kept.size > 7) kept.delete(kept.keys().next().value!);
  kept.set(key, made);
  return made;
};

/** Tops worked out, by the rows they were read from. */
const topsKept = new WeakMap<string[], Map<string, Pt[]>>();

const topOf = (g: TankGeom, d: Decor, shape: WishShape, rows: string[]): Pt[] => {
  const k = d.z > 0.5 ? 1 : 0;
  const ground = floorAt(g, k);
  const { x0, y0, px, w, h } = shape;
  if (w < 1 || h < 1) return [];
  const x1 = x0 + w * px;
  const lo = leftAt(g, k);
  const hi = rightAt(g, k);
  const glassL = x0 - lo < SNAIL_ROOM;
  const glassR = hi - x1 < SNAIL_ROOM;
  const ink = (c: number, r: number): boolean => r >= 0 && r < h && solidCell(rows[r][c]);
  // The row a snail stands on in each column: the top of its ink, or h for the floor.
  const level: number[] = [];
  for (let c = 0; c < w; c++) {
    let r = 0;
    while (r < h && !ink(c, r)) r++;
    level.push(r);
  }
  // Beside the thing lies the floor, or the glass, which a snail can leave at any height.
  const beside = (c: number): number | null => (c < 0 ? (glassL ? null : h) : c >= w ? (glassR ? null : h) : level[c]);
  const drawn = (c: number, from: number, to: number): boolean => {
    for (let r = from; r < to; r++) if (!ink(c, r)) return false;
    return true;
  };
  // A column whose face over a step is not drawn all the way is stood on lower down,
  // on the next ink below what it hangs from, or on the floor; until every step is drawn.
  for (let changed = true; changed; ) {
    changed = false;
    for (let b = 0; b <= w; b++) {
      const a = beside(b - 1);
      const c = beside(b);
      if (a === null || c === null || a === c) continue;
      const high = a > c ? b : b - 1;
      if (drawn(high, Math.min(a, c), Math.max(a, c))) continue;
      let r = level[high];
      while (r < h && ink(high, r)) r++;
      while (r < h && !ink(high, r)) r++;
      level[high] = r;
      changed = true;
    }
  }
  // A spike narrower than a snail, such as an anchor's shank or a statue's neck, is crossed at the
  // height of what lies beside it rather than climbed to a point, so the snail passes behind it.
  for (let changed = true; changed; ) {
    changed = false;
    for (let a = 0; a < w; ) {
      let b = a;
      while (b + 1 < w && level[b + 1] === level[a]) b++;
      const left = beside(a - 1);
      const right = beside(b + 1);
      if ((b - a + 1) * px < SNAIL_ROOM && left !== null && right !== null && level[a] < left && level[a] < right) {
        const to = Math.min(left, right);
        for (let c = a; c <= b; c++) level[c] = to;
        changed = true;
      }
      a = b + 1;
    }
  }
  // Runs of columns stood on at one height, with the floor beyond a side that is clear of the glass.
  const runs: { level: number; a: number; b: number }[] = [];
  if (!glassL) runs.push({ level: h, a: -Infinity, b: x0 });
  for (let c = 0; c < w; c++) {
    const last = runs[runs.length - 1];
    const b = c === w - 1 && glassR ? Math.max(hi, x1) : x0 + (c + 1) * px;
    if (last && last.level === level[c]) last.b = b;
    else runs.push({ level: level[c], a: c === 0 && glassL ? Math.min(lo, x0) : x0 + c * px, b });
  }
  if (!glassR) {
    const last = runs[runs.length - 1];
    if (last.level === h) last.b = Infinity;
    else runs.push({ level: h, a: x1, b: Infinity });
  }
  // A step is climbed over one cell's width, as much of it over the higher face's own cell as keeps
  // the foot within a pixel of the drawing: a low step from the middle of one cell to the middle of
  // the next, a tall one from a pixel out. A run too narrow for the climbs at both its ends shares
  // itself between them.
  const inA = runs.map(() => 0);
  const inB = runs.map(() => 0);
  for (let i = 0; i + 1 < runs.length; i++) {
    const rise = Math.abs(runs[i + 1].level - runs[i].level);
    const out = Math.min(px / 2, (1 + rise) / rise);
    const up = runs[i + 1].level < runs[i].level;
    inB[i] = up ? out : px - out;
    inA[i + 1] = up ? px - out : out;
  }
  const pts: Pt[] = [];
  const add = (x: number, y: number): void => {
    const last = pts[pts.length - 1];
    if (Number.isFinite(x) && !(last && last.x === x && last.y === y)) pts.push({ x, y });
  };
  runs.forEach((run, i) => {
    const room = run.b - run.a;
    const f = inA[i] + inB[i] > room ? room / (inA[i] + inB[i]) : 1;
    const y = run.level >= h ? ground : y0 + run.level * px;
    add(run.a + inA[i] * f, y);
    add(run.b - inB[i] * f, y);
  });
  return pts;
};

/** Whether a pixel lies inside a hole's opening. */
export const inHole = (h: Hole, x: number, y: number): boolean => {
  const u = (x + 0.5 - h.x) / h.rx;
  const v = (y + 0.5 - h.y) / h.ry;
  return u * u + v * v <= 1;
};
