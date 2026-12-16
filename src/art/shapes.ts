/**
 * Drawing by shapes. A wished thing can be drawn as a short, ordered list of
 * shapes in a box 100 wide and `h` tall: ellipses, rectangles, polygons, lines
 * and dots, each with a fill. Code turns a drawing into the tank's sprite
 * codes at whatever size a place needs, so the same drawing is crisp as food
 * falling through the water, as a home grown to the fish's size, and as a mini
 * on the HUD.
 *
 * The look is the tank's 1-bit style, as in old phone icons and 1-bit
 * tilesets: every filled shape gets a one-pixel light outline on its own
 * mask, so overlapping parts read as separate pieces; dark fills give a thing
 * a solid body; details are cut into a light shape with dark lines and dots;
 * and textures are regular patterns aligned to the drawing (a diagonal hatch,
 * a fine checker, dots, horizontal lines), used only where an area is big
 * enough and framed by a dark gap inside the outline. After painting, a
 * cleanup pass keeps outlines single and closed, takes the doubled corner
 * pixels out of curves, and removes stray pixels.
 *
 * Sprite codes: '#' light, '-' dark, '.' clear, 'o' a home's doorway (drawn
 * dark; the fish swims through it). A `door` fill makes 'o' cells, and a
 * `clear` fill makes '.' cells inside the outline: the screen of a smart TV or
 * the picture of a frame, which the picture pipeline finds as the largest
 * enclosed clear area.
 */

/** How a shape is filled. Lines and dots take only light, dark or clear. */
export const FILLS = ['light', 'dark', 'hatch', 'checker', 'dots', 'lines', 'door', 'clear'] as const;
export type Fill = (typeof FILLS)[number];

/** Other names a mind may use for a fill, read as the fill they mean. */
const FILL_ALIASES: Record<string, Fill> = { half: 'checker', speck: 'dots', solid: 'light', black: 'dark', white: 'light', hole: 'door', screen: 'clear' };

export interface Shape {
  /** Ellipse: centre, radii and an optional turn in degrees. */
  e?: number[];
  /** Rectangle: left, top, width, height. */
  r?: number[];
  /** Polygon: its corners. */
  p?: number[][];
  /** Polyline: a line through its points, one pixel wide; with a width, a thick stroke filled as a shape is. */
  l?: number[][];
  /** A polyline's width, which makes it a stroke with a fill and an outline, as a worm or a branch. */
  w?: number;
  /** Dot: one pixel. */
  d?: number[];
  f?: Fill;
  /** A filled shape's one-pixel light outline, on by default. */
  edge?: boolean;
  /** Part of what moves, where the drawing has a move: a windmill's sails, a pendulum, a bobbing float. */
  m?: boolean;
}

/** How a drawing's moving part moves: spun round, swung to and fro, or bobbed up and down. */
export const MOVES = ['spin', 'sway', 'bob'] as const;
export type MoveKind = (typeof MOVES)[number];

/** A drawing's movement: its kind, the point it turns about, and how fast, 1 being the usual pace. */
export interface Move {
  kind: MoveKind;
  /** The point the part turns about, in the drawing's box; for a bob, unused. */
  at: number[];
  speed: number;
}

/** A drawing: shapes in a box 100 wide and `h` tall, painted in order. */
export interface Drawing {
  h: number;
  shapes: Shape[];
  /** The movement of the shapes marked `m`; a drawing without one stands still. */
  move?: Move;
}

/** Bounds a drawing keeps to, so a saved or answered drawing stays small and cheap to draw. */
export const DRAWING_LIMITS = { shapes: 40, points: 200, polyPoints: 24, minH: 20, maxH: 100, lo: -20, hi: 220 } as const;

// ------------------------------------------------------------ reading a drawing

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const coord = (v: unknown): number | null => {
  const n = num(v);
  return n === null || n < DRAWING_LIMITS.lo || n > DRAWING_LIMITS.hi ? null : n;
};

const readPoint = (v: unknown): number[] | null => {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const x = coord(v[0]);
  const y = coord(v[1]);
  return x === null || y === null ? null : [x, y];
};

const readPoints = (v: unknown, min: number): number[][] | null => {
  if (!Array.isArray(v) || v.length < min || v.length > DRAWING_LIMITS.polyPoints) return null;
  const out: number[][] = [];
  for (const p of v) {
    const q = readPoint(p);
    if (!q) return null;
    out.push(q);
  }
  return out;
};

const readFill = (v: unknown): Fill | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim().toLowerCase();
  return (FILLS as readonly string[]).includes(t) ? (t as Fill) : (FILL_ALIASES[t] ?? null);
};

/** One shape as code accepts it, or null: exactly one kind of shape, numbers in range, a known fill. */
const readShape = (raw: unknown): { shape: Shape; points: number } | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const kinds = (['e', 'r', 'p', 'l', 'd'] as const).filter((k) => o[k] !== undefined);
  if (kinds.length !== 1) return null;
  const kind = kinds[0];
  let fill: Fill | undefined;
  if (o.f !== undefined) {
    const f = readFill(o.f);
    if (!f) return null;
    fill = f;
  }
  const shape: Shape = {};
  let points = 1;
  if (kind === 'e') {
    const v = o.e;
    if (!Array.isArray(v) || v.length < 4 || v.length > 5) return null;
    const [cx, cy] = [coord(v[0]), coord(v[1])];
    const [rx, ry] = [num(v[2]), num(v[3])];
    const a = v.length > 4 ? num(v[4]) : 0;
    if (cx === null || cy === null || rx === null || ry === null || a === null || rx <= 0 || ry <= 0 || rx > 120 || ry > 120 || Math.abs(a) > 360) return null;
    shape.e = a ? [cx, cy, rx, ry, a] : [cx, cy, rx, ry];
    points = 2;
  } else if (kind === 'r') {
    const v = o.r;
    if (!Array.isArray(v) || v.length !== 4) return null;
    const [x, y] = [coord(v[0]), coord(v[1])];
    const [w, h] = [num(v[2]), num(v[3])];
    if (x === null || y === null || w === null || h === null || w <= 0 || h <= 0 || w > 240 || h > 240) return null;
    shape.r = [x, y, w, h];
    points = 2;
  } else if (kind === 'p') {
    const pts = readPoints(o.p, 3);
    if (!pts) return null;
    shape.p = pts;
    points = pts.length;
  } else if (kind === 'l') {
    const pts = readPoints(o.l, 2);
    if (!pts) return null;
    shape.l = pts;
    points = pts.length;
    if (o.w !== undefined) {
      const w = num(o.w);
      if (w === null || w <= 0 || w > 40) return null;
      shape.w = w;
    }
  } else {
    const pt = readPoint(o.d);
    if (!pt) return null;
    shape.d = pt;
  }
  const line = (kind === 'l' && !shape.w) || kind === 'd';
  if (fill !== undefined) {
    // A line or a dot is light, dark or clear; any other fill on one is not understood.
    if (line && fill !== 'light' && fill !== 'dark' && fill !== 'clear') return null;
    shape.f = fill;
  }
  if (!line && o.edge === false) shape.edge = false;
  if (o.m === true) shape.m = true;
  return { shape, points };
};

/** A movement as code accepts it, or null: a known kind, a point in range, a speed from a quarter to three times the usual. */
const readMove = (raw: unknown, boxH: number): Move | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const kind = typeof o.kind === 'string' ? o.kind.trim().toLowerCase() : '';
  if (!(MOVES as readonly string[]).includes(kind)) return null;
  const at = o.at === undefined ? [50, Math.round(boxH / 2)] : readPoint(o.at);
  if (!at) return null;
  const speed = o.speed === undefined ? 1 : num(o.speed);
  if (speed === null || speed < 0.25 || speed > 3) return null;
  return { kind: kind as MoveKind, at, speed };
};

/**
 * A drawing as code accepts it, or null: at most 40 shapes and 200 points in
 * all, every number finite and in range, every fill known. `h` is the box's
 * height (20 to 100, 100 when absent); shapes may be a list on its own.
 */
export const validDrawing = (raw: unknown, h?: unknown, move?: unknown): Drawing | null => {
  let list: unknown = raw;
  let height: unknown = h;
  let moving: unknown = move;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>;
    list = o.shapes;
    height = o.h;
    moving = o.move;
  }
  if (!Array.isArray(list) || !list.length || list.length > DRAWING_LIMITS.shapes) return null;
  let boxH = 100;
  if (height !== undefined && height !== null) {
    const n = num(height);
    if (n === null || n < DRAWING_LIMITS.minH || n > DRAWING_LIMITS.maxH) return null;
    boxH = Math.round(n);
  }
  const shapes: Shape[] = [];
  let points = 0;
  for (const s of list) {
    const read = readShape(s);
    if (!read) return null;
    points += read.points;
    if (points > DRAWING_LIMITS.points) return null;
    shapes.push(read.shape);
  }
  // A drawing of nothing but lines and dots, or of nothing but holes, is not a thing.
  if (!shapes.some((s) => (s.e || s.r || s.p || (s.l && s.w)) && s.f !== 'clear' && s.f !== 'door')) return null;
  // A movement counts only with a part to move and a part that stays; a mark without a movement is dropped.
  const mv = moving === undefined || moving === null ? null : readMove(moving, boxH);
  const marked = shapes.filter((s) => s.m).length;
  if (mv && marked > 0 && marked < shapes.length) return { h: boxH, shapes, move: mv };
  return { h: boxH, shapes: shapes.map(({ m: _m, ...rest }) => rest) };
};

// ------------------------------------------------------------ moving a drawing

/** How many poses a movement is drawn in, over one turn, swing or bob. */
export const MOVE_STEPS: Record<MoveKind, number> = { spin: 16, sway: 12, bob: 12 };

/** Seconds a turn, swing or bob takes at the usual pace. */
const MOVE_PERIOD: Record<MoveKind, number> = { spin: 3, sway: 2.4, bob: 2.4 };

/** Degrees a swaying part swings each way, and box units a bobbing part rises and falls. */
const SWAY_DEG = 18;
const BOB_UNITS = 5;

/** The pose a moving drawing shows at `t` seconds; 0 for a drawing that stands still. */
export const moveStep = (d: Drawing, t: number): number => {
  if (!d.move) return 0;
  const n = MOVE_STEPS[d.move.kind];
  const k = Math.floor((t * d.move.speed * n) / MOVE_PERIOD[d.move.kind]);
  return ((k % n) + n) % n;
};

const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * The drawing in one pose of its movement: the marked shapes turned about the
 * movement's point, or raised and lowered for a bob. A turned rectangle
 * becomes the polygon of its corners. Pose 0 is the drawing as drawn.
 */
export const posed = (d: Drawing, step: number): Drawing => {
  const mv = d.move;
  if (!mv || step === 0) return d;
  const phase = step / MOVE_STEPS[mv.kind];
  const wave = Math.sin(2 * Math.PI * phase);
  const deg = mv.kind === 'spin' ? phase * 360 : mv.kind === 'sway' ? SWAY_DEG * wave : 0;
  const dy = mv.kind === 'bob' ? -BOB_UNITS * wave : 0;
  const a = (deg * Math.PI) / 180;
  const [cx, cy] = mv.at;
  const pt = ([x, y]: number[]): number[] => {
    const u = x - cx;
    const v = y - cy;
    return [r1(cx + u * Math.cos(a) - v * Math.sin(a)), r1(cy + u * Math.sin(a) + v * Math.cos(a) + dy)];
  };
  const shapes = d.shapes.map((sh): Shape => {
    if (!sh.m) return sh;
    const out: Shape = { ...sh };
    if (sh.e) {
      const [x, y] = pt([sh.e[0], sh.e[1]]);
      const turn = (sh.e[4] ?? 0) + deg;
      out.e = turn ? [x, y, sh.e[2], sh.e[3], r1(turn)] : [x, y, sh.e[2], sh.e[3]];
    } else if (sh.r) {
      const [x, y, w, h] = sh.r;
      if (deg) {
        delete out.r;
        out.p = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(pt);
      } else out.r = [x, r1(y + dy), w, h];
    } else if (sh.p) out.p = sh.p.map(pt);
    else if (sh.l) out.l = sh.l.map(pt);
    else if (sh.d) out.d = pt(sh.d);
    return out;
  });
  return { ...d, shapes };
};

// ------------------------------------------------------------ rasterising

/** Cell values while painting. */
const CLEAR = 0;
const DARK = 1;
const LIGHT = 2;
const DOOR = 3;
type Cell = 0 | 1 | 2 | 3;

const CODE = ['.', '-', '#', 'o'];

/** Whether a pattern lights the pixel (x, y), counted from the pattern area's own corner. */
const PATTERN: Record<'hatch' | 'checker' | 'dots' | 'lines', (x: number, y: number) => boolean> = {
  hatch: (x, y) => (x + y) % 3 === 0,
  checker: (x, y) => (x + y) % 2 === 0,
  dots: (x, y) => x % 2 === 0 && y % 2 === 0,
  lines: (_x, y) => y % 2 === 0,
};

/** The fewest pixels a pattern needs to read as one: a 4 by 4 area. */
const PATTERN_MIN = 16;

/**
 * A box coordinate to a pixel, mirrored exactly: a point on a pixel's edge
 * goes to the pixel nearer the middle, so a drawing symmetrical about x = 50
 * rasterises symmetrically.
 */
const toPixel = (v: number, scale: number, n: number): number => {
  const c = Math.round(v * scale * 1e6) / 1e6;
  const i = Number.isInteger(c) && c > n / 2 ? c - 1 : Math.floor(c);
  return Math.max(0, Math.min(n - 1, i));
};

/** How far (x, y) lies from the segment from a to b. */
const segmentDist = (x: number, y: number, a: number[], b: number[]): number => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len)) : 0;
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
};

const insidePoly = (pts: number[][], x: number, y: number): boolean => {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [x1, y1] = pts[j];
    const [x2, y2] = pts[i];
    if (y1 > y !== y2 > y && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) c = !c;
  }
  return c;
};

/** The pixels of a line from one pixel to another, eight-connected and one pixel wide. */
const bresenham = (x0: number, y0: number, x1: number, y1: number, out: number[][]): void => {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    const last = out[out.length - 1];
    if (!last || last[0] !== x || last[1] !== y) out.push([x, y]);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
};

/**
 * The pixels of a segment, the same for a segment and its mirror image, so a
 * symmetrical drawing's lines come out symmetrical: a segment in the right
 * half is drawn as its mirror in the left half and turned back, and each is
 * drawn from its top end, then turned to run the way the line runs.
 */
const segment = (x0: number, y0: number, x1: number, y1: number, W: number, out: number[][]): void => {
  const flip = x0 + x1 > W - 1;
  const fx = (x: number) => (flip ? W - 1 - x : x);
  const swap = y1 < y0 || (y1 === y0 && fx(x1) < fx(x0));
  const part: number[][] = [];
  if (swap) bresenham(fx(x1), y1, fx(x0), y0, part);
  else bresenham(fx(x0), y0, fx(x1), y1, part);
  if (swap) part.reverse();
  for (const [x, y] of part) {
    const last = out[out.length - 1];
    const px = fx(x);
    if (!last || last[0] !== px || last[1] !== y) out.push([px, y]);
  }
};

/** A line's pixels without doubled corners: where it steps diagonally round an L, the L's corner goes. */
const pixelPerfect = (path: number[][]): number[][] => {
  const out: number[][] = [];
  for (let i = 0; i < path.length; i++) {
    const a = out[out.length - 1];
    const b = path[i];
    const c = path[i + 1];
    if (a && c && Math.abs(a[0] - c[0]) === 1 && Math.abs(a[1] - c[1]) === 1 && (b[0] === a[0] || b[1] === a[1])) continue;
    out.push(b);
  }
  return out;
};

export interface RasterOptions {
  /** Whether a door fill makes a doorway; elsewhere than a home it is drawn dark. */
  doors?: boolean;
  /** Trim clear rows and columns from the edges. On by default. */
  trim?: boolean;
  /** Leave out the cleanup, to see what painting alone gives. */
  raw?: boolean;
}

/** The width and height in cells of a drawing rasterised at `size`, its longer side. */
export const rasterSize = (d: Drawing, size: number): { w: number; h: number } => {
  const n = Math.max(1, Math.round(size));
  return d.h >= 100 ? { w: n, h: n } : { w: n, h: Math.max(1, Math.round((n * d.h) / 100)) };
};

/**
 * A drawing as rows of sprite codes, `size` cells along its longer side. The
 * same drawing at the same size always gives the same rows.
 */
export const rasterise = (d: Drawing, size: number, opts: RasterOptions = {}): string[] => {
  const { w: W, h: H } = rasterSize(d, size);
  const sx = W / 100;
  const sy = H / d.h;
  const g = new Uint8Array(W * H) as unknown as Cell[];
  // For each pixel: whether a shape's outline set it, what that shape has beneath its outline,
  // and whether a line or a dot set it, which the cleanup leaves alone.
  const edge = new Uint8Array(W * H);
  const under = new Uint8Array(W * H) as unknown as Cell[];
  const drawn = new Uint8Array(W * H);
  // Which shape set each pixel, by its place in the list, so a later outline gives way to an earlier one.
  const owner = new Int16Array(W * H).fill(-1);
  const idx = (x: number, y: number) => y * W + x;
  const doors = opts.doors !== false;

  for (const [n, sh] of d.shapes.entries()) {
    const stroke = !!(sh.l && sh.w);
    const f: Fill = sh.f ?? (sh.l || sh.d ? 'light' : 'dark');
    if ((sh.l && !stroke) || sh.d) {
      const v: Cell = f === 'dark' ? DARK : f === 'clear' ? CLEAR : LIGHT;
      const pts = sh.l ?? [sh.d!, sh.d!];
      const path: number[][] = [];
      for (let i = 0; i + 1 < pts.length; i++)
        segment(toPixel(pts[i][0], sx, W), toPixel(pts[i][1], sy, H), toPixel(pts[i + 1][0], sx, W), toPixel(pts[i + 1][1], sy, H), W, path);
      for (const [x, y] of pixelPerfect(path)) {
        const i = idx(x, y);
        g[i] = v;
        edge[i] = 0;
        drawn[i] = 1;
        owner[i] = n;
      }
      continue;
    }
    // The shape's mask, by pixel centres.
    const mask = new Uint8Array(W * H);
    let count = 0;
    let cx = 0;
    let cy = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        // A pixel's middle, a hair nearer the middle of the box, so one that falls on an edge falls the same way as its mirror image.
        const X = (x + 0.5) / sx + ((x + 0.5) / sx < 50 ? 1e-6 : (x + 0.5) / sx > 50 ? -1e-6 : 0);
        const Y = (y + 0.5) / sy;
        let inside = false;
        if (sh.e) {
          const [ex, ey, rx, ry] = sh.e;
          const a = ((sh.e[4] ?? 0) * Math.PI) / 180;
          const dx = X - ex;
          const dy = Y - ey;
          const u = dx * Math.cos(a) + dy * Math.sin(a);
          const v = -dx * Math.sin(a) + dy * Math.cos(a);
          inside = (u / rx) ** 2 + (v / ry) ** 2 <= 1;
        } else if (sh.r) {
          const [rx, ry, rw, rh] = sh.r;
          inside = X >= rx && X <= rx + rw && Y >= ry && Y <= ry + rh;
        } else if (sh.p) inside = insidePoly(sh.p, X, Y);
        else if (sh.l) {
          const half = sh.w! / 2;
          for (let k = 0; k + 1 < sh.l.length && !inside; k++) inside = segmentDist(X, Y, sh.l[k], sh.l[k + 1]) <= half;
        }
        if (inside) {
          mask[idx(x, y)] = 1;
          count++;
        }
      }
    if (stroke) {
      // A stroke thinner than a pixel still runs unbroken, along the line's own pixels.
      const path: number[][] = [];
      const pts = sh.l!;
      for (let k = 0; k + 1 < pts.length; k++)
        segment(toPixel(pts[k][0], sx, W), toPixel(pts[k][1], sy, H), toPixel(pts[k + 1][0], sx, W), toPixel(pts[k + 1][1], sy, H), W, path);
      for (const [x, y] of path) {
        if (!mask[idx(x, y)]) count++;
        mask[idx(x, y)] = 1;
      }
    }
    if (!count) {
      // A shape smaller than a pixel still shows, as the pixel at its middle: an eye stays an eye.
      if (sh.e) [cx, cy] = [sh.e[0], sh.e[1]];
      else if (sh.r) [cx, cy] = [sh.r[0] + sh.r[2] / 2, sh.r[1] + sh.r[3] / 2];
      else if (sh.p) [cx, cy] = [sh.p.reduce((s, p) => s + p[0], 0) / sh.p.length, sh.p.reduce((s, p) => s + p[1], 0) / sh.p.length];
      mask[idx(toPixel(cx, sx, W), toPixel(cy, sy, H))] = 1;
    }
    if (count) removeNubs(mask, W, H);
    const m = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && mask[idx(x, y)] === 1;
    const withEdge = sh.edge !== false;
    const ring = (x: number, y: number) => withEdge && (!m(x + 1, y) || !m(x - 1, y) || !m(x, y + 1) || !m(x, y - 1));
    const inner: Cell = f === 'light' ? LIGHT : f === 'door' ? (doors ? DOOR : DARK) : f === 'clear' ? CLEAR : DARK;
    // A pattern keeps a dark gap inside its outline, and fills only an area big enough to read as one.
    const pattern = f === 'hatch' || f === 'checker' || f === 'dots' || f === 'lines' ? PATTERN[f] : null;
    const gap = (x: number, y: number) => {
      if (!withEdge) return false;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if ((i || j) && ring(x + i, y + j) && m(x + i, y + j)) return true;
      return false;
    };
    let lit: ((x: number, y: number) => boolean) | null = null;
    if (pattern) {
      let n = 0;
      let px0 = W;
      let py0 = H;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          if (m(x, y) && !ring(x, y) && !gap(x, y)) {
            n++;
            px0 = Math.min(px0, x);
            py0 = Math.min(py0, y);
          }
      if (n >= PATTERN_MIN) lit = (x, y) => !gap(x, y) && pattern(x - px0, y - py0);
    }
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (!m(x, y)) continue;
        const i = idx(x, y);
        const isRing = ring(x, y);
        g[i] = isRing ? LIGHT : lit ? (lit(x, y) ? LIGHT : DARK) : inner;
        edge[i] = isRing ? 1 : 0;
        under[i] = inner;
        drawn[i] = 0;
        owner[i] = n;
      }
  }

  if (!opts.raw) cleanup(g, edge, under, drawn, owner, W, H);
  let rows: string[] = [];
  for (let y = 0; y < H; y++) {
    let row = '';
    for (let x = 0; x < W; x++) row += CODE[g[idx(x, y)]];
    rows.push(row);
  }
  if (opts.trim !== false) rows = trimClear(rows);
  return rows;
};

/**
 * Takes the nubs off a shape's mask: where a curve's top, bottom or side
 * barely reaches a row or column, sampling leaves a run of one or two pixels
 * standing on a run at least two longer each side, a pimple on the curve. The
 * run goes, so the curve's flat stays flat. A spike that narrows row by row,
 * as a tip or a spire does, is no nub and stays.
 */
const removeNubs = (mask: Uint8Array, W: number, H: number): void => {
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && mask[y * W + x] === 1;
  const nubs: number[] = [];
  // Rows: a short run with nothing beyond it, on a run covering it two pixels wider each side.
  for (let y = 0; y < H; y++)
    for (const out of [-1, 1]) {
      for (let x = 0; x < W; ) {
        if (!at(x, y)) {
          x++;
          continue;
        }
        let b = x;
        while (at(b + 1, y)) b++;
        let clear = true;
        for (let i = x - 1; i <= b + 1; i++) if (at(i, y + out)) clear = false;
        let covered = true;
        for (let i = x - 2; i <= b + 2; i++) if (!at(i, y - out)) covered = false;
        if (b - x + 1 <= 2 && clear && covered) for (let i = x; i <= b; i++) nubs.push(y * W + i);
        x = b + 1;
      }
    }
  // Columns, the same turned on its side.
  for (let x = 0; x < W; x++)
    for (const out of [-1, 1]) {
      for (let y = 0; y < H; ) {
        if (!at(x, y)) {
          y++;
          continue;
        }
        let b = y;
        while (at(x, b + 1)) b++;
        let clear = true;
        for (let j = y - 1; j <= b + 1; j++) if (at(x + out, j)) clear = false;
        let covered = true;
        for (let j = y - 2; j <= b + 2; j++) if (!at(x - out, j)) covered = false;
        if (b - y + 1 <= 2 && clear && covered) for (let j = y; j <= b; j++) nubs.push(j * W + x);
        y = b + 1;
      }
    }
  for (const i of nubs) mask[i] = 0;
};

/** Rows without clear rows and columns round them; one clear cell when nothing is drawn. */
export const trimClear = (rows: string[]): string[] => {
  const filled = (s: string) => /[^.]/.test(s);
  let top = 0;
  let bottom = rows.length;
  while (top < bottom && !filled(rows[top])) top++;
  while (bottom > top && !filled(rows[bottom - 1])) bottom--;
  if (top >= bottom) return ['.'];
  const w = Math.max(...rows.map((r) => r.length));
  const col = (x: number) => rows.slice(top, bottom).some((r) => (r[x] ?? '.') !== '.');
  let left = 0;
  let right = w;
  while (left < right && !col(left)) left++;
  while (right > left && !col(right - 1)) right--;
  return rows.slice(top, bottom).map((r) => r.padEnd(w, '.').slice(left, right));
};

// ------------------------------------------------------------ cleanup

const N4 = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
/** The eight neighbours in order round the pixel, for counting connected runs. */
const RING8 = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

/**
 * Keeps the outlines crisp: a light pixel goes where taking it away leaves
 * every light line as connected as before and it only doubles a line (two
 * outlines side by side) or a corner (an L of three pixels on a curve, where
 * the line could step diagonally); stray pixels go; and the silhouette's own
 * edge stays light all round, so the outline is closed. Lines and dots the
 * drawing asked for are never moved.
 */
const cleanup = (g: Cell[], edge: Uint8Array, under: Cell[], drawn: Uint8Array, owner: Int16Array, W: number, H: number): void => {
  const at = (x: number, y: number): Cell => (x >= 0 && y >= 0 && x < W && y < H ? g[y * W + x] : CLEAR);
  const light = (x: number, y: number) => at(x, y) === LIGHT;
  // A light pixel that is part of a line: an outline, or a line or dot the drawing asked for; not a fill or a pattern.
  const lineLight = (x: number, y: number) => light(x, y) && (edge[y * W + x] === 1 || drawn[y * W + x] === 1);

  // Exterior: the clear cells reachable from the border, outside the silhouette.
  const exterior = new Uint8Array(W * H);
  const findExterior = () => {
    exterior.fill(0);
    const stack: number[] = [];
    for (let x = 0; x < W; x++) for (const y of [0, H - 1]) if (g[y * W + x] === CLEAR) stack.push(y * W + x);
    for (let y = 0; y < H; y++) for (const x of [0, W - 1]) if (g[y * W + x] === CLEAR) stack.push(y * W + x);
    while (stack.length) {
      const i = stack.pop()!;
      if (exterior[i]) continue;
      exterior[i] = 1;
      const x = i % W;
      const y = (i / W) | 0;
      for (const [dx, dy] of N4) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < W && ny < H && g[ny * W + nx] === CLEAR && !exterior[ny * W + nx]) stack.push(ny * W + nx);
      }
    }
  };
  const outside = (x: number, y: number) => x < 0 || y < 0 || x >= W || y >= H || exterior[y * W + x] === 1;

  /** Whether taking the light pixel away keeps its light neighbours in one connected run, and it is not an end. */
  const simple = (x: number, y: number): boolean => {
    const on = RING8.filter(([dx, dy]) => light(x + dx, y + dy));
    if (on.length < 2) return false;
    // The light neighbours, eight-connected among themselves without the pixel: one group, or the pixel joins two.
    const group = on.map((_, k) => k);
    const root = (k: number): number => (group[k] === k ? k : (group[k] = root(group[k])));
    for (let a = 0; a < on.length; a++)
      for (let b = a + 1; b < on.length; b++)
        if (Math.abs(on[a][0] - on[b][0]) <= 1 && Math.abs(on[a][1] - on[b][1]) <= 1) group[root(a)] = root(b);
    return on.every((_, k) => root(k) === root(0));
  };

  const removeTo = (x: number, y: number): void => {
    const i = y * W + x;
    // A pixel on the outside of the silhouette goes clear; one inside shows what its shape has beneath.
    const out = N4.some(([dx, dy]) => outside(x + dx, y + dy));
    const inside = N4.some(([dx, dy]) => !outside(x + dx, y + dy) && !light(x + dx, y + dy));
    g[i] = out && !inside ? CLEAR : under[i] === LIGHT ? DARK : under[i];
    edge[i] = 0;
  };

  findExterior();
  /**
   * A pass of a rule over the whole raster, the same however the drawing is
   * turned: every pixel the rule picks is found first, then each is changed
   * unless another it picked touches it, and again while anything changes. So
   * a symmetrical drawing stays symmetrical, and two picks never undo a line
   * between them.
   */
  const pass = (pick: (x: number, y: number, i: number) => boolean, change: (x: number, y: number, i: number) => void): void => {
    for (let round = 0; round < 4; round++) {
      const picked = new Uint8Array(W * H);
      const list: number[] = [];
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          if (pick(x, y, y * W + x)) {
            picked[y * W + x] = 1;
            list.push(y * W + x);
          }
      let changed = false;
      for (const i of list) {
        const x = i % W;
        const y = (i / W) | 0;
        if (RING8.some(([dx, dy]) => x + dx >= 0 && y + dy >= 0 && x + dx < W && y + dy < H && picked[(y + dy) * W + x + dx])) continue;
        change(x, y, i);
        changed = true;
      }
      if (!changed) break;
    }
  };
  // Doubled outlines: where one shape's outline runs along an earlier shape's, side by side, the later one gives way.
  pass(
    (x, y, i) => {
      if (g[i] !== LIGHT || !edge[i] || drawn[i] || under[i] === LIGHT || under[i] === DOOR || under[i] === CLEAR) return false;
      for (const [dx, dy] of N4) {
        const j = (y + dy) * W + x + dx;
        // Exactly two thick across this direction, the other one a line drawn before this one.
        if (!lineLight(x + dx, y + dy) || !(drawn[j] || owner[j] < owner[i])) continue;
        if (light(x - dx, y - dy) || light(x + 2 * dx, y + 2 * dy)) continue;
        if (outside(x - dx, y - dy) || outside(x + 2 * dx, y + 2 * dy)) continue;
        if (simple(x, y)) return true;
      }
      return false;
    },
    (_x, _y, i) => {
      g[i] = under[i];
      edge[i] = 0;
    },
  );
  // Doubled corners: an L of three light pixels where a curve steps, unless it is a real corner,
  // with straight runs on both sides of it.
  pass(
    (x, y, i) => {
      // A doorway's or a screen's outline is left as it is: the fish swims through the one, a picture shows in the other.
      if (g[i] !== LIGHT || !edge[i] || drawn[i] || under[i] === DOOR || under[i] === CLEAR) return false;
      for (let k = 0; k < 4; k++) {
        const [ux, uy] = N4[k];
        const [vx, vy] = N4[(k + 1) % 4];
        if (!lineLight(x + ux, y + uy) || !lineLight(x + vx, y + vy) || light(x + ux + vx, y + uy + vy)) continue;
        // The L's arms: a real corner runs on straight both ways.
        const longU = light(x + 2 * ux, y + 2 * uy) && !light(x + 2 * ux + vx, y + 2 * uy + vy);
        const longV = light(x + 2 * vx, y + 2 * vy) && !light(x + ux + 2 * vx, y + uy + 2 * vy);
        if (longU && longV) continue;
        // The pixel must sit on a line, not in a light mass.
        if (light(x - ux, y - uy) || light(x - vx, y - vy)) continue;
        if (simple(x, y)) return true;
      }
      return false;
    },
    (x, y) => removeTo(x, y),
  );
  // Strays: a lone light pixel of an outline, or a lone filled pixel outside everything.
  findExterior();
  const lone = (x: number, y: number): { filled: number; lit: number } => {
    let filled = 0;
    let lit = 0;
    for (const [dx, dy] of RING8) {
      const c = at(x + dx, y + dy);
      if (c !== CLEAR) filled++;
      if (c === LIGHT) lit++;
    }
    return { filled, lit };
  };
  pass(
    (x, y, i) => {
      if (drawn[i] || g[i] === CLEAR) return false;
      const n = lone(x, y);
      return !n.filled || (g[i] === LIGHT && !!edge[i] && !n.lit);
    },
    (x, y, i) => {
      g[i] = !lone(x, y).filled ? CLEAR : under[i] === LIGHT ? DARK : under[i];
    },
  );
  // The silhouette's edge is light all round: a dark pixel touching the outside lights up.
  findExterior();
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (g[i] === DARK && N4.some(([dx, dy]) => outside(x + dx, y + dy))) g[i] = LIGHT;
    }
};

// ------------------------------------------------------------ what a drawing holds

/** Whether a drawing has a doorway shape. */
export const hasDoor = (d: Drawing): boolean => d.shapes.some((s) => s.f === 'door' && (s.r || s.e || s.p || s.w));

/** Whether a drawing has a clear area cut into it, such as a screen. */
export const hasClear = (d: Drawing): boolean => d.shapes.some((s) => s.f === 'clear' && (s.r || s.e || s.p || s.w));

/** The box a drawing's sprite fills, in the drawing's own units: where its drawn cells lie at a size. */
export const drawnBox = (d: Drawing, size = 48): { x: number; y: number; w: number; h: number } | null => {
  const rows = rasterise(d, size, { trim: false });
  const { w: W, h: H } = rasterSize(d, size);
  let x0 = W;
  let x1 = -1;
  let y0 = H;
  let y1 = -1;
  rows.forEach((r, y) => {
    for (let x = 0; x < r.length; x++)
      if (r[x] !== '.') {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  });
  if (x1 < 0) return null;
  const ux = 100 / W;
  const uy = d.h / H;
  return { x: x0 * ux, y: y0 * uy, w: (x1 - x0 + 1) * ux, h: (y1 - y0 + 1) * uy };
};
