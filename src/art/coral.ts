/**
 * Coral grown by code from a seed, the way rocks are: nothing but the type and
 * the seed is kept, and the coral is grown afresh at the pixel size it is
 * drawn, so its lines stay one pixel wide at every size. Seven types, each
 * from the prototype the owner chose (scripts/review-tmp/coral, December
 * 2026): staghorn, elkhorn and the sea fan grow as branches by space
 * colonisation; the brain coral is Gray-Scott reaction and diffusion inside a
 * dome; the table, the bubble coral and the sea pen are built of parts.
 *
 * Everything is a pure function of its arguments. The random numbers come
 * from the coral's own generator, seeded by the coral's seed, never from
 * Math.random or the world's stream. A bitmap holds 0 clear, 1 dark and 2
 * light, as the tank's raster does; its bottom row stands on the floor.
 *
 * A coral grows in stages over the days after it is planted, from about the
 * size of any other wished decoration to its full size. The branching types
 * grow the whole colony once, at its full size, and show the branches in the
 * order they grew, so every stage is the start of the next and the coral the
 * owner sees on its first day is the one it becomes. The others are drawn
 * whole at each stage's size.
 */

export type CoralType = 'staghorn' | 'brain' | 'table' | 'elkhorn' | 'bubble' | 'fan' | 'seapen';

/** The types of coral the tank grows, in the order the question to the mind lists them. */
export const CORAL_TYPES: readonly CoralType[] = ['staghorn', 'brain', 'table', 'elkhorn', 'bubble', 'fan', 'seapen'];

export const isCoralType = (v: unknown): v is CoralType => typeof v === 'string' && (CORAL_TYPES as readonly string[]).includes(v);

/** The last growth stage: a coral is drawn at stages 0 to this, 0 the day it is planted. */
export const CORAL_LAST_STAGE = 7;

/** About the size, in pixels along its longer side, a coral has on its first day: that of any wished decoration. */
export const CORAL_START_PX = 28;

export interface CoralBitmap {
  w: number;
  h: number;
  /** 0 clear, 1 dark, 2 light, row by row; the bottom row is the floor. */
  px: Uint8Array;
}

export const CORAL_CLEAR = 0;
export const CORAL_DARK = 1;
export const CORAL_LIGHT = 2;
const DARK = CORAL_DARK;
const LIGHT = CORAL_LIGHT;

// ------------------------------------------------------------ random

const splitmix = (a: number) => () => {
  a |= 0;
  a = (a + 0x9e3779b9) | 0;
  let t = a ^ (a >>> 16);
  t = Math.imul(t, 0x21f0aaad);
  t ^= t >>> 15;
  t = Math.imul(t, 0x735a2d97);
  return (t ^ (t >>> 15)) >>> 0;
};

/** The coral's own random numbers: sfc32, seeded by splitmix32, in [0, 1). */
export const coralRng = (seed: number): (() => number) => {
  const s = splitmix(seed);
  let a = s(),
    b = s(),
    c = s(),
    d = s();
  const r = () => {
    a |= 0;
    b |= 0;
    c |= 0;
    d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i++) r();
  return r;
};

/** A seed for one part of a coral, such as a stand in front of its colony, from the coral's seed. */
export const subSeed = (seed: number, part: number): number => {
  let h = Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(part | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
};

// ------------------------------------------------------------ bitmap helpers

const bitmap = (w: number, h: number): CoralBitmap => ({ w, h, px: new Uint8Array(w * h) });
const set = (b: CoralBitmap, x: number, y: number, v: number) => {
  x = Math.floor(x);
  y = Math.floor(y);
  if (x >= 0 && y >= 0 && x < b.w && y < b.h) b.px[y * b.w + x] = v;
};
const get = (b: CoralBitmap, x: number, y: number) => (x >= 0 && y >= 0 && x < b.w && y < b.h ? b.px[y * b.w + x] : 0);
const disc = (b: CoralBitmap, cx: number, cy: number, r: number, v = LIGHT) => {
  const x0 = Math.floor(cx - r - 1),
    x1 = Math.ceil(cx + r + 1);
  const y0 = Math.floor(cy - r - 1),
    y1 = Math.ceil(cy + r + 1);
  const r2 = r * r;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx,
        dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r2) set(b, x, y, v);
    }
};
const capsule = (b: CoralBitmap, ax: number, ay: number, ar: number, bx: number, by: number, br: number, v = LIGHT) => {
  const len = Math.hypot(bx - ax, by - ay);
  const n = Math.max(1, Math.ceil(len / 0.5));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    disc(b, ax + (bx - ax) * t, ay + (by - ay) * t, Math.max(0.5, ar + (br - ar) * t), v);
  }
};
/** A one-pixel line with no doubled corners. */
const line = (b: CoralBitmap, x0: number, y0: number, x1: number, y1: number, v = LIGHT) => {
  x0 = Math.floor(x0);
  y0 = Math.floor(y0);
  x1 = Math.floor(x1);
  y1 = Math.floor(y1);
  const dx = Math.abs(x1 - x0),
    dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1,
    sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    set(b, x0, y0, v);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
};
/** Removes light pixels with no light neighbour, even at a corner. */
const tidy = (b: CoralBitmap) => {
  const src = b.px.slice();
  const w = b.w,
    h = b.h;
  const lit = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && src[y * w + x] === LIGHT;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (src[y * w + x] !== LIGHT) continue;
      if (lit(x + 1, y) || lit(x - 1, y) || lit(x, y + 1) || lit(x, y - 1)) continue;
      if (lit(x + 1, y + 1) || lit(x - 1, y - 1) || lit(x + 1, y - 1) || lit(x - 1, y + 1)) continue;
      b.px[y * w + x] = 0;
    }
};

/**
 * Props up whatever would float: a piece of the coral that reaches neither the
 * floor row nor anything that does, such as a stem whose foot falls just past
 * its rock, gets a light stalk from its lowest pixel down to what lies below.
 */
const ground = (b: CoralBitmap): CoralBitmap => {
  const { w, h, px } = b;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let i = 0; i < px.length; i++) {
    if (!px[i] || seen[i]) continue;
    let floor = false;
    let low = i;
    stack.push(i);
    seen[i] = 1;
    const piece: number[] = [];
    while (stack.length) {
      const j = stack.pop()!;
      piece.push(j);
      const x = j % w,
        y = (j - x) / w;
      if (y === h - 1) floor = true;
      if (y > Math.floor(low / w)) low = j;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx,
            yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const k = yy * w + xx;
          if (px[k] && !seen[k]) {
            seen[k] = 1;
            stack.push(k);
          }
        }
    }
    if (floor) continue;
    const x = low % w;
    for (let y = Math.floor(low / w) + 1; y < h && !px[y * w + x]; y++) px[y * w + x] = LIGHT;
  }
  return b;
};

/**
 * Trims a coral to its ink: empty columns, and empty rows, so its lowest drawn
 * row is the floor it stands on. (The prototype kept the floor row even where
 * a bubble coral's lowest vesicles fell a pixel short of it; here it stands.)
 */
export const trimCoral = (b: CoralBitmap): CoralBitmap => trimTo(b);
const trimTo = (b: CoralBitmap): CoralBitmap => {
  let x0 = b.w,
    x1 = -1,
    y0 = b.h,
    y1 = -1;
  for (let y = 0; y < b.h; y++)
    for (let x = 0; x < b.w; x++)
      if (b.px[y * b.w + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
  if (x1 < 0) return b;
  const o = bitmap(x1 - x0 + 1, y1 - y0 + 1);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) o.px[(y - y0) * o.w + x - x0] = b.px[y * b.w + x];
  return o;
};

// ------------------------------------------------------------ space colonisation

interface Node {
  x: number;
  y: number;
  parent: number;
  born: number;
}
interface Grown {
  nodes: Node[];
  iters: number;
}
interface Colony {
  w: number;
  h: number;
  roots: { x: number; y: number }[];
  inside: (x: number, y: number) => boolean;
  nAttr: number;
  D: number;
  di: number;
  dk: number;
  up: number;
  maxIter: number;
  jitter?: number;
}

/**
 * Grows branches toward points scattered inside an envelope, as trees and
 * coral fill the space they have (Runions, Lane and Prusinkiewicz, 2007). Each
 * node keeps the iteration it was born in, so a stage of growth is the nodes
 * born by then.
 */
const colonise = (rand: () => number, o: Colony): Grown => {
  const attrs: { x: number; y: number; alive: boolean }[] = [];
  let guard = 0;
  while (attrs.length < o.nAttr && guard++ < o.nAttr * 60) {
    const x = rand() * o.w,
      y = rand() * o.h;
    if (o.inside(x, y)) attrs.push({ x, y, alive: true });
  }
  const nodes: Node[] = [];
  const cell = Math.max(o.di, 4);
  const gw = Math.ceil(o.w / cell) + 1;
  const grid = new Map<number, number[]>();
  const key = (x: number, y: number) => Math.floor(y / cell) * gw + Math.floor(x / cell);
  const add = (n: Node) => {
    nodes.push(n);
    const k = key(n.x, n.y);
    let a = grid.get(k);
    if (!a) grid.set(k, (a = []));
    a.push(nodes.length - 1);
    return nodes.length - 1;
  };
  let nearI = -1;
  let nearD = 0;
  /** The nearest node within r of (x, y), left in nearI and nearD; false when there is none. */
  const near = (x: number, y: number, r: number): boolean => {
    let best = -1,
      bd = r * r;
    const cx = Math.floor(x / cell),
      cy = Math.floor(y / cell);
    const span = Math.ceil(r / cell);
    for (let j = cy - span; j <= cy + span; j++)
      for (let i = cx - span; i <= cx + span; i++) {
        const a = grid.get(j * gw + i);
        if (!a) continue;
        for (let q = 0; q < a.length; q++) {
          const n = a[q];
          const dx = nodes[n].x - x,
            dy = nodes[n].y - y;
          const d = dx * dx + dy * dy;
          if (d < bd) {
            bd = d;
            best = n;
          }
        }
      }
    nearI = best;
    nearD = best < 0 ? 0 : Math.sqrt(bd);
    return best >= 0;
  };
  // The trunk climbs from each root until the cloud is in reach.
  for (const r of o.roots) {
    let p = add({ x: r.x, y: r.y, parent: -1, born: 0 });
    let steps = 0;
    while (steps++ < 200) {
      const n = nodes[p];
      if (attrs.some((a) => Math.hypot(a.x - n.x, a.y - n.y) < o.di)) break;
      p = add({ x: n.x + (rand() - 0.5) * (o.jitter ?? 0.6), y: n.y - o.D, parent: p, born: 0 });
    }
  }
  let iter = 0,
    idle = 0;
  for (; iter < o.maxIter && idle < 3; iter++) {
    const pull = new Map<number, { x: number; y: number; n: number }>();
    for (const a of attrs) {
      if (!a.alive) continue;
      if (!near(a.x, a.y, o.di)) continue;
      if (nearD < o.dk) {
        a.alive = false;
        continue;
      }
      const n = nodes[nearI];
      const v = pull.get(nearI) ?? { x: 0, y: 0, n: 0 };
      v.x += (a.x - n.x) / nearD;
      v.y += (a.y - n.y) / nearD;
      v.n++;
      pull.set(nearI, v);
    }
    let grew = 0;
    for (const [i, v] of pull) {
      const n = nodes[i];
      let dx = v.x / v.n,
        dy = v.y / v.n - o.up;
      dx += (rand() - 0.5) * 0.25;
      dy += (rand() - 0.5) * 0.25;
      const l = Math.hypot(dx, dy) || 1;
      const x = n.x + (dx / l) * o.D,
        y = n.y + (dy / l) * o.D;
      if (x < 1 || y < 1 || x > o.w - 2 || y > o.h - 1) continue;
      if (near(x, y, o.D * 0.6)) continue;
      add({ x, y, parent: i, born: iter + 1 });
      grew++;
    }
    idle = grew ? 0 : idle + 1;
    if (!attrs.some((a) => a.alive)) break;
  }
  return { nodes, iters: iter };
};

/** Leaf counts under each node, among nodes born by `until`. */
const tipsOf = (nodes: Node[], until: number): Float32Array => {
  const t = new Float32Array(nodes.length);
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (nodes[i].born > until) continue;
    if (t[i] === 0) t[i] = 1;
    const p = nodes[i].parent;
    if (p >= 0) t[p] += t[i];
  }
  return t;
};

/**
 * How much of a grown colony a stage shows: the iteration its nodes must be
 * born by. Stage 0 shows the branches up to `first` pixels above the root row
 * `rootY` (or all of them, where the colony is smaller), and the stages between
 * add the rest of the iterations evenly, so the last shows the whole colony.
 * A stage of 1 or more as a fraction, as the prototype took it, is the share of
 * the iterations.
 */
export interface Growth {
  stage: number;
  first: number;
}
const untilFor = (g: Grown, growth: Growth | number, rootY: number): number => {
  if (typeof growth === 'number') return Math.round(g.iters * growth);
  if (growth.stage >= CORAL_LAST_STAGE) return g.iters;
  // The height reached by the nodes born by each iteration.
  const reach = new Float32Array(g.iters + 1);
  for (const n of g.nodes) {
    const b = Math.min(g.iters, n.born);
    reach[b] = Math.max(reach[b], rootY - n.y);
  }
  for (let i = 1; i <= g.iters; i++) reach[i] = Math.max(reach[i], reach[i - 1]);
  let first = 0;
  while (first < g.iters && reach[first] < growth.first) first++;
  return Math.round(first + ((g.iters - first) * Math.max(0, growth.stage)) / CORAL_LAST_STAGE);
};

// ------------------------------------------------------------ staghorn

/** Staghorn: a thicket of near-cylindrical branches with blunt tips, corallites cut along them. */
const staghorn = (seed: number, W: number, H: number, growth: Growth | number, sparse = false): CoralBitmap => {
  const rand = coralRng(seed);
  const b = bitmap(W, H);
  const lobes = 2 + Math.floor(rand() * 3);
  const L: { x: number; y: number; rx: number; ry: number }[] = [];
  for (let i = 0; i < lobes; i++) {
    const f = 0.2 + (0.6 * i) / (lobes - 1) + (rand() - 0.5) * 0.1;
    L.push({ x: W * f, y: H * (0.95 - rand() * 0.15), rx: W * (0.24 + rand() * 0.1), ry: H * (0.7 + rand() * 0.25) });
  }
  const inside = (x: number, y: number) => y < H - 4 && L.some((l) => ((x - l.x) / l.rx) ** 2 + ((y - l.y) / l.ry) ** 2 < 1);
  const nRoots = sparse ? 1 + Math.floor(rand() * 2) : Math.max(2, Math.round(W / 22 + rand() * 2));
  const roots = Array.from({ length: nRoots }, (_, i) => ({ x: W * (0.3 + (0.4 * (i + 0.5)) / nRoots + (rand() - 0.5) * 0.06), y: H - 1 }));
  const g = colonise(rand, {
    w: W,
    h: H,
    roots,
    inside,
    nAttr: Math.round((W * H) / (sparse ? 45 : 30)),
    D: 3,
    di: sparse ? Math.max(24, W / 2.5) : Math.max(12, W / 6),
    dk: sparse ? 7.5 : 7,
    up: 0.35,
    maxIter: 400,
    jitter: 1.6,
  });
  const until = untilFor(g, growth, H - 1);
  const tips = tipsOf(g.nodes, until);
  const rMax = sparse ? 1.9 : 2.2 + Math.min(1.5, W / 80);
  const rad = (i: number) => Math.min(rMax, 1.5 * Math.pow(Math.max(1, tips[i]), 0.2));
  const live = g.nodes.map((n) => n.born <= until);
  for (let i = 0; i < g.nodes.length; i++) {
    const n = g.nodes[i];
    if (!live[i] || n.parent < 0) continue;
    const p = g.nodes[n.parent];
    capsule(b, p.x, p.y, rad(n.parent), n.x, n.y, rad(i));
  }
  // Blunt tips, each with its tube of a corallite; small corallites cut along the thick branches.
  const kids = new Int32Array(g.nodes.length);
  for (let i = 0; i < g.nodes.length; i++) if (live[i] && g.nodes[i].parent >= 0) kids[g.nodes[i].parent]++;
  for (let i = 0; i < g.nodes.length; i++) {
    if (!live[i]) continue;
    const n = g.nodes[i];
    const r = rad(i);
    if (kids[i] === 0 && n.parent >= 0) {
      const p = g.nodes[n.parent];
      const dx = n.x - p.x,
        dy = n.y - p.y;
      const l = Math.hypot(dx, dy) || 1;
      if (r >= 1.2) set(b, n.x + (dx / l) * 0.4, n.y + (dy / l) * 0.4, DARK);
      continue;
    }
    if (r >= 2.2 && n.parent >= 0 && i % 2 === 0) {
      const p = g.nodes[n.parent];
      const dx = n.x - p.x,
        dy = n.y - p.y;
      const l = Math.hypot(dx, dy) || 1;
      const side = i % 4 === 0 ? 1 : -1;
      set(b, n.x + (-dy / l) * side * (r - 1.1), n.y + (dx / l) * side * (r - 1.1), DARK);
    }
  }
  tidy(b);
  return b;
};

// ------------------------------------------------------------ sea fan

/** Sea fan: a lattice of fine branches grown into each other on a short stem, its outermost tips joined into a rim. */
const fan = (seed: number, W: number, H: number, growth: Growth | number): CoralBitmap => {
  const rand = coralRng(seed);
  const b = bitmap(W, H);
  const cx = W * (0.46 + rand() * 0.08);
  const stem = Math.max(3, H * (0.08 + rand() * 0.05));
  const k1 = rand() * 6.28,
    k2 = rand() * 6.28;
  const lean = (rand() - 0.5) * 0.3;
  const base = H - 1 - stem;
  const inside = (x: number, y: number) => {
    const dx = (x - cx) / (W * 0.5),
      dy = (base - y) / (H - stem);
    if (dy < 0.06) return false;
    const th = Math.atan2(dx, dy) - lean;
    if (Math.abs(th) > 1.35) return false;
    const m = 0.93 + 0.05 * Math.sin(th * 3 + k1) + 0.03 * Math.sin(th * 8 + k2);
    return dx * dx + dy * dy < m * m;
  };
  const g = colonise(rand, { w: W, h: H, roots: [{ x: cx, y: H - 1 }], inside, nAttr: Math.round((W * H) / 7), D: 2, di: Math.max(8, W / 10), dk: 4.5, up: 0.05, maxIter: 600, jitter: 0.2 });
  const until = untilFor(g, growth, H - 1);
  const tips = tipsOf(g.nodes, until);
  const nodes = g.nodes;
  const N = nodes.length;
  const live = nodes.map((n) => n.born <= until);
  for (let i = 0; i < N; i++) {
    const n = nodes[i];
    if (!live[i] || n.parent < 0) continue;
    const p = nodes[n.parent];
    const t = tips[i];
    if (t > 30) capsule(b, p.x, p.y, Math.min(1.6, 0.55 + t / 90), n.x, n.y, Math.min(1.6, 0.55 + t / 90));
    else line(b, p.x, p.y, n.x, n.y);
  }
  // The branches of a fan grow into each other: short links across neighbouring branches, spaced apart, make the mesh.
  const related = (i: number, j: number) => {
    for (let k = 0, a = i; k < 10 && a >= 0; k++, a = nodes[a].parent) if (a === j) return true;
    for (let k = 0, a = j; k < 10 && a >= 0; k++, a = nodes[a].parent) if (a === i) return true;
    return false;
  };
  // Shuffled once for the whole colony, so a younger fan's links are the older one's, where its branches have grown.
  const all = nodes.map((_, i) => i).filter((i) => nodes[i].born > 2);
  for (let k = all.length - 1; k > 0; k--) {
    const j = Math.floor(rand() * (k + 1));
    [all[k], all[j]] = [all[j], all[k]];
  }
  const order = all.filter((i) => live[i]);
  // The nodes in cells of 7 pixels, to find each one's neighbours; looked at in index order, as a scan of them all would.
  const CELL = 7;
  const gw = Math.ceil(W / CELL) + 2;
  const cells = new Map<number, number[]>();
  for (let j = 0; j < N; j++) {
    if (!live[j]) continue;
    const k = (Math.floor(nodes[j].y / CELL) + 1) * gw + Math.floor(nodes[j].x / CELL) + 1;
    let a = cells.get(k);
    if (!a) cells.set(k, (a = []));
    a.push(j);
  }
  const used: { x: number; y: number }[] = [];
  const cand: number[] = [];
  for (const i of order) {
    const n = nodes[i];
    const a = n.parent;
    if (a < 0) continue;
    const dirx = n.x - nodes[a].x,
      diry = n.y - nodes[a].y;
    let best = -1,
      bd = 6.5;
    cand.length = 0;
    const ci = Math.floor(n.x / CELL) + 1,
      cj = Math.floor(n.y / CELL) + 1;
    for (let jj = cj - 1; jj <= cj + 1; jj++)
      for (let ii = ci - 1; ii <= ci + 1; ii++) {
        const c = cells.get(jj * gw + ii);
        if (c) for (const j of c) cand.push(j);
      }
    cand.sort((p, q) => p - q);
    for (const j of cand) {
      if (j === i) continue;
      const dx = nodes[j].x - n.x,
        dy = nodes[j].y - n.y;
      const d = Math.hypot(dx, dy);
      if (d >= bd || d < 2.5) continue;
      if (related(i, j)) continue;
      // Across the branch, not along it.
      const cos = Math.abs(dx * dirx + dy * diry) / (d * (Math.hypot(dirx, diry) || 1));
      if (cos > 0.6) continue;
      best = j;
      bd = d;
    }
    if (best < 0) continue;
    const mx = (n.x + nodes[best].x) / 2,
      my = (n.y + nodes[best].y) / 2;
    if (used.some((u) => Math.hypot(u.x - mx, u.y - my) < 3.6)) continue;
    used.push({ x: mx, y: my });
    line(b, n.x, n.y, nodes[best].x, nodes[best].y);
  }
  // The rim: the outermost tips, taken round the fan, join into its edge.
  const tipsAt = order
    .filter((i) => tips[i] === 1)
    .map((i) => ({ i, a: Math.atan2(nodes[i].x - cx, base - nodes[i].y), d: Math.hypot(nodes[i].x - cx, (base - nodes[i].y) * (W / (H - stem))) }))
    .sort((p, q) => p.a - q.a);
  const rim: typeof tipsAt = [];
  const bins = Math.max(8, Math.round(W / 4));
  for (let k = 0; k < bins; k++) {
    const lo = -1.4 + (2.8 * k) / bins,
      hi = -1.4 + (2.8 * (k + 1)) / bins;
    const inBin = tipsAt.filter((t) => t.a >= lo && t.a < hi);
    if (inBin.length) rim.push(inBin.reduce((m, t) => (t.d > m.d ? t : m)));
  }
  for (let k = 1; k < rim.length; k++) {
    const p = nodes[rim[k - 1].i],
      q = nodes[rim[k].i];
    if (Math.hypot(p.x - q.x, p.y - q.y) < 11) line(b, p.x, p.y, q.x, q.y);
  }
  // A holdfast where the stem meets the floor.
  capsule(b, cx - 2.5, H - 1.2, 1.2, cx + 2.5, H - 1.2, 1.2);
  return b;
};

// ------------------------------------------------------------ brain

/**
 * One step of Gray-Scott reaction and diffusion over runs of cells in a padded
 * grid `pw` wide, from (a, b) into (a2, b2), with the prototype's nine-point
 * Laplacian (0.2 at the sides, 0.05 at the corners) summed in its order, so the
 * numbers come out the same to the last bit.
 */
const grayScott = (a: Float32Array, b: Float32Array, a2: Float32Array, b2: Float32Array, spans: Int32Array, pw: number, DA: number, DB: number, f: number, kf: number): void => {
  for (let s = 0; s < spans.length; s += 2) {
    const end = spans[s + 1];
    for (let i = spans[s]; i < end; i++) {
      const ai = a[i];
      const bi = b[i];
      const la = 0.2 * (a[i + 1] + a[i - 1] + a[i + pw] + a[i - pw]) + 0.05 * (a[i + pw + 1] + a[i - pw - 1] + a[i - pw + 1] + a[i + pw - 1]) - ai;
      const lb = 0.2 * (b[i + 1] + b[i - 1] + b[i + pw] + b[i - pw]) + 0.05 * (b[i + pw + 1] + b[i - pw - 1] + b[i - pw + 1] + b[i + pw - 1]) - bi;
      const r = ai * bi * bi;
      a2[i] = ai + DA * la - r + f * (1 - ai);
      b2[i] = bi + DB * lb + r - kf * bi;
    }
  }
};

/**
 * Brain coral: a dome, one lobe or two, filled with the meanders of
 * Gray-Scott reaction and diffusion (DA 0.25, DB 0.125, feed 0.055, kill
 * 0.062) from a seeded noisy start, the cells outside the dome held at rest,
 * which leaves a light rim inside its edge. A small dome takes a finer maze,
 * so it still shows several grooves across. The arithmetic is the
 * prototype's, step for step, so the maze is the one the owner chose; only the
 * loops are made fast: the grid is padded with cells at rest, each cell's
 * neighbours are fixed offsets, and only the dome's own cells are stepped.
 */
/** A brain coral's maze part way grown: the buffers of its reaction and diffusion, resumed a slice at a time. */
export interface BrainJob {
  w: number;
  h: number;
  mask: Uint8Array;
  pw: number;
  a: Float32Array;
  bb: Float32Array;
  a2: Float32Array;
  b2: Float32Array;
  spans: Int32Array;
  DA: number;
  DB: number;
  f: number;
  k: number;
  /** The steps the maze takes, and the steps taken so far. */
  iters: number;
  it: number;
}

/** Lays out a brain's dome and its noisy start, ready to step. */
const brainStart = (seed: number, W: number, H: number): BrainJob => {
  const rand = coralRng(seed);
  const w = Math.max(8, Math.round(W));
  const h = Math.max(5, Math.round(H));
  const lobes = rand() < 0.45 ? 2 : 1;
  const sk = (rand() - 0.5) * 0.3;
  const ph = rand() * 6.28;
  const top = (x: number) => {
    let best = 0;
    for (let l = 0; l < lobes; l++) {
      const c = lobes === 1 ? 0.5 + sk * 0.3 : 0.3 + 0.4 * l + sk * 0.2;
      const s = lobes === 1 ? 0.5 : 0.36;
      const t = (x / w - c) / s;
      if (Math.abs(t) >= 1) continue;
      const hh = (lobes === 1 ? 1 : l === 0 ? 0.85 : 1) * h * Math.pow(1 - Math.pow(Math.abs(t), 2.4), 0.5);
      best = Math.max(best, hh * (1 + 0.04 * Math.sin(x * 0.25 + ph)));
    }
    return best;
  };
  const mask = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    const t = top(x + 0.5);
    for (let y = 0; y < h; y++) if (h - y <= t) mask[y * w + x] = 1;
  }
  // The grid padded by a cell all round; a cell outside the dome stays at rest, A 1 and B 0, in both buffers.
  const pw = w + 2;
  const size = pw * (h + 2);
  const a = new Float32Array(size).fill(1);
  const bb = new Float32Array(size);
  const a2 = new Float32Array(size).fill(1);
  const b2 = new Float32Array(size);
  // The dome's cells as runs along each row, in the padded grid; the random start in the prototype's order.
  const runs: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      const p = (y + 1) * pw + x + 1;
      if (runs.length && runs[runs.length - 1] === p) runs[runs.length - 1] = p + 1;
      else runs.push(p, p + 1);
      if (rand() < 0.08) bb[p] = 1;
    }
  const DA = h < 30 ? 0.15 : 0.25;
  return { w, h, mask, pw, a, bb, a2, b2, spans: Int32Array.from(runs), DA, DB: DA / 2, f: 0.055, k: 0.062, iters: h < 30 ? 6000 : 2200, it: 0 };
};

/**
 * Steps a brain's maze on for up to `budgetMs` (the clock is read every 50
 * steps), or to the end with no budget; true once it is done. Sliced or not,
 * the steps are the same, so the maze comes out the same.
 */
export const brainStep = (j: BrainJob, budgetMs = Infinity): boolean => {
  const deadline = budgetMs === Infinity ? Infinity : performance.now() + budgetMs;
  while (j.it < j.iters) {
    grayScott(j.a, j.bb, j.a2, j.b2, j.spans, j.pw, j.DA, j.DB, j.f, j.k + j.f);
    const ta = j.a;
    j.a = j.a2;
    j.a2 = ta;
    const tb = j.bb;
    j.bb = j.b2;
    j.b2 = tb;
    j.it++;
    if (j.it % 50 === 0 && performance.now() >= deadline) break;
  }
  return j.it >= j.iters;
};

/** The dome as it stands now: its rim light, and the maze so far cut in dark. Its outline is the same at every step. */
export const brainPicture = (j: BrainJob): CoralBitmap => {
  const { w, h, mask, pw, bb } = j;
  const b = bitmap(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      const edge = !mask[i - 1] || !mask[i + 1] || y === 0 || !mask[i - w] || x === 0 || x === w - 1;
      b.px[i] = edge || bb[(y + 1) * pw + x + 1] < 0.2 ? LIGHT : DARK;
    }
  tidy(b);
  return b;
};

/**
 * Brain coral: a dome, one lobe or two, filled with the meanders of
 * Gray-Scott reaction and diffusion (DA 0.25, DB 0.125, feed 0.055, kill
 * 0.062) from a seeded noisy start, the cells outside the dome held at rest,
 * which leaves a light rim inside its edge. A small dome takes a finer maze,
 * so it still shows several grooves across. The arithmetic is the
 * prototype's, step for step, so the maze is the one the owner chose; only the
 * loops are made fast: the grid is padded with cells at rest, each cell's
 * neighbours are fixed offsets, and only the dome's own cells are stepped.
 */
const brain = (seed: number, W: number, H: number): CoralBitmap => {
  const j = brainStart(seed, W, H);
  brainStep(j);
  return brainPicture(j);
};

/** The size a brain is grown at for a stage: a young dome is never drawn lower than BRAIN_MIN_H, unless it is lower than that full grown, so its maze stays readable. */
const brainBox = (W: number, H: number, st: number): { w: number; h: number } => {
  const h = Math.max(Math.min(H, BRAIN_MIN_H), H * stageScale(W, H, st));
  return { w: (W * h) / H, h };
};

// ------------------------------------------------------------ table

/** Table coral: a broad plate, or a plate and a smaller one below it, on a stalk, struts under it and a comb of branchlets on top. */
const table = (seed: number, W: number, H: number): CoralBitmap => {
  const rand = coralRng(seed);
  const w = Math.max(10, Math.round(W));
  const h = Math.max(8, Math.round(H));
  const b = bitmap(w, h);
  const plates: { cx: number; y: number; half: number; t: number; tilt: number; sx: number }[] = [];
  const foot = h - 1;
  const sx0 = w * (0.45 + rand() * 0.1);
  const main = { cx: sx0 + (rand() - 0.5) * w * 0.1, y: Math.round(h * (0.08 + rand() * 0.06)), half: w * 0.49, t: Math.max(2, Math.round(h * 0.08)), tilt: (rand() - 0.5) * 0.06, sx: sx0 };
  if (rand() < 0.6 && w > 40) {
    const side = rand() < 0.5 ? -1 : 1;
    const half = w * (0.2 + rand() * 0.06);
    plates.push({ cx: sx0 + side * w * 0.26, y: Math.round(h * (0.45 + rand() * 0.15)), half, t: Math.max(2, main.t - 1), tilt: (rand() - 0.5) * 0.1, sx: sx0 + side * w * 0.12 });
  }
  plates.push(main);
  const sw = Math.max(1, w * 0.022);
  // The stalk: thick at the foot, where it spreads over the rock, and narrowing up to the plate.
  capsule(b, sx0 - sw * 2.5, foot, 1.2, sx0 + sw * 2.5, foot, 1.2);
  for (const p of plates) {
    const top = p.y + p.t + Math.max(3, Math.round(h * 0.12));
    capsule(b, sx0, foot, sw * 1.6, p.sx, top, sw);
    // Struts fan out from the top of the stalk to the plate's underside, an upturned cone of branches.
    const n = Math.max(4, Math.round(p.half / 4));
    for (let i = 0; i <= n; i++) {
      const u = -1 + (2 * i) / n;
      const ex = p.cx + u * p.half * 0.85;
      const ey = p.y + p.t - Math.round(Math.abs(u) ** 3 * 2.5) - Math.round(u * p.tilt * p.half);
      line(b, p.sx + u * sw, top, ex, ey);
    }
  }
  for (const p of plates) {
    const x0 = Math.floor(p.cx - p.half),
      x1 = Math.ceil(p.cx + p.half);
    for (let x = x0; x <= x1; x++) {
      const u = (x - p.cx) / p.half;
      if (Math.abs(u) > 1) continue;
      const lift = Math.round(Math.abs(u) ** 3 * 2.5) + Math.round(u * p.tilt * p.half);
      const thick = Math.max(1, Math.round(p.t * (1 - Math.abs(u) ** 4 * 0.6)));
      const yTop = p.y - lift;
      for (let y = yTop - 4; y < yTop; y++) if (get(b, x, y) === LIGHT) set(b, x, y, 0);
      for (let y = yTop; y < yTop + thick; y++) set(b, x, y, LIGHT);
      // Corallites along the plate's rim, cut in dark.
      if (thick >= 3 && x % 2 === 0) set(b, x, yTop + thick - 2, DARK);
      // A comb of upturned branchlets along the top.
      if ((x - x0) % 2 === 0 && Math.abs(u) < 0.97) {
        const bh = 1 + Math.floor(rand() * 3);
        for (let y = yTop - bh; y < yTop; y++) set(b, x, y, LIGHT);
      }
    }
  }
  tidy(b);
  return b;
};

// ------------------------------------------------------------ on a rock

/**
 * Light from above: the lowest two pixels of any part four pixels thick or
 * more turn to a checker, so a thick branch or a plate shows its underside.
 */
const shadeUnder = (b: CoralBitmap) => {
  const src = b.px.slice();
  const at = (x: number, y: number) => (y >= b.h ? LIGHT : x >= 0 && y >= 0 && x < b.w ? src[y * b.w + x] : 0);
  for (let y = 0; y < b.h; y++)
    for (let x = 0; x < b.w; x++) {
      if (at(x, y) !== LIGHT) continue;
      const bottom = at(x, y + 1) !== LIGHT ? 0 : at(x, y + 2) !== LIGHT ? 1 : -1;
      if (bottom < 0) continue;
      if (at(x, y - 1) === LIGHT && at(x, y - 2) === LIGHT && at(x, y - 3 + bottom) === LIGHT && at(x - 1, y) === LIGHT && at(x + 1, y) === LIGHT && (x + y) % 2 === 0) b.px[y * b.w + x] = DARK;
    }
};
/** A low rock under a coral, filled with the cave's checker and rimmed in light. */
const rock = (b: CoralBitmap, rand: () => number, cx: number, half: number, rh: number) => {
  const ph = rand() * 6.28;
  const top = (x: number) => {
    const u = (x - cx) / half;
    if (Math.abs(u) >= 1) return 0;
    return rh * Math.pow(1 - u * u, 0.45) * (1 + 0.18 * Math.sin(x * 0.45 + ph));
  };
  for (let x = Math.floor(cx - half); x <= Math.ceil(cx + half); x++) {
    const t = top(x + 0.5);
    for (let y = b.h - 1; y >= 0 && b.h - y <= t; y--) {
      const edge = b.h - (y - 1) > t || top(x - 0.5) < b.h - y || top(x + 1.5) < b.h - y;
      set(b, x, y, edge ? LIGHT : (x + y) % 2 === 0 ? LIGHT : DARK);
    }
  }
};
/**
 * Draws a coral grown in a smaller box on top of a rock, the rock first. The
 * rock is `rockW` of the coral's width at full size; `rockGrow` narrows it for
 * a young coral, which has not yet spread over all of its stone. The box the
 * coral grows in is the same at every stage, so it grows the same branches.
 */
const onRock = (seed: number, W: number, H: number, growIn: (W: number, H: number) => CoralBitmap, rockW: number, rockGrow = 1, foot?: number): CoralBitmap => {
  const rand = coralRng(seed ^ 0x5bd1e995);
  const rh = Math.max(3, Math.round(H * 0.1));
  const c = growIn(W, H - rh + 3);
  const b = bitmap(W, H);
  const cx = W / 2 + (rand() - 0.5) * W * 0.06;
  // A narrowed stone stays under the coral's foot, where it has one off the middle.
  rock(b, rand, foot === undefined || rockGrow >= 1 ? cx : foot + (cx - foot) * rockGrow, rockGrow >= 1 ? (W * rockW) / 2 : (W * rockW * rockGrow) / 2, rh);
  for (let y = 0; y < c.h; y++)
    for (let x = 0; x < c.w; x++) {
      const v = c.px[y * c.w + x];
      if (v) set(b, x, y, v);
    }
  return b;
};

// ------------------------------------------------------------ elkhorn, bubble, sea pen

/** Elkhorn: a few thick, flattened branches spreading low and wide, ending in broad paddles, speckled with corallites. */
const elkhorn = (seed: number, W: number, H: number, growth: Growth | number, rockGrow = 1): CoralBitmap =>
  onRock(
    seed,
    W,
    H,
    (W, H) => {
      const rand = coralRng(seed);
      const b = bitmap(W, H);
      const cx = W * (0.4 + rand() * 0.2);
      const inside = (x: number, y: number) => {
        const dx = (x - cx) / (W * 0.5),
          dy = (H - 1 - y) / H;
        return dy > 0.2 && dx * dx + dy * dy < 1;
      };
      const g = colonise(rand, { w: W, h: H, roots: [{ x: cx, y: H - 1 }], inside, nAttr: Math.round((W * H) / 40), D: 4, di: Math.max(18, W / 4), dk: 10, up: 0.3, maxIter: 300, jitter: 0.5 });
      const until = untilFor(g, growth, H - 1);
      const tips = tipsOf(g.nodes, until);
      const rad = (i: number) => Math.min(Math.max(3, W / 22), 2.2 * Math.pow(Math.max(1, tips[i]), 0.3));
      const kids = new Int32Array(g.nodes.length);
      for (const n of g.nodes) if (n.parent >= 0 && n.born <= until) kids[n.parent]++;
      for (let i = 0; i < g.nodes.length; i++) {
        const n = g.nodes[i];
        if (n.born > until || n.parent < 0) continue;
        const p = g.nodes[n.parent];
        capsule(b, p.x, p.y, rad(n.parent), n.x, n.y, rad(i));
        // Each branch ends in a broad, flattened paddle.
        if (!kids[i]) disc(b, n.x + (n.x - p.x) * 0.3, n.y + (n.y - p.y) * 0.3, rad(i) * 1.45);
      }
      // Corallites, a scatter of dark dots on the thick of each branch.
      const src = b.px.slice();
      const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && src[y * W + x] === LIGHT;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          if (solid(x, y) && solid(x - 2, y) && solid(x + 2, y) && solid(x, y - 2) && solid(x, y + 2) && (x * 7 + y * 13) % 9 === 0) set(b, x, y, DARK);
      shadeUnder(b);
      tidy(b);
      return b;
    },
    0.35,
    rockGrow,
    // Its trunk, where the stone stays while it is young: the first number its own generator gives.
    W * (0.4 + coralRng(seed)() * 0.2),
  );

/**
 * Bubble coral: a mound of round vesicles, each rimmed in light with a glint,
 * the nearer ones drawn over the farther. A young one shows the vesicles
 * nearest the middle of its foot, within `reach` of the whole mound (1 all).
 */
const bubble = (seed: number, W: number, H: number, reach = 1): CoralBitmap => {
  const rand = coralRng(seed);
  const w = Math.max(8, Math.round(W));
  const h = Math.max(6, Math.round(H));
  const b = bitmap(w, h);
  const rMax = Math.max(2.2, Math.min(6.5, h / 5));
  const circles: { x: number; y: number; r: number }[] = [];
  for (let k = 0; k < 2000 && circles.length < 200; k++) {
    const r = rMax * (0.55 + rand() * 0.45);
    const x = r + rand() * (w - 2 * r),
      y = r + rand() * (h - 2 * r);
    const dx = (x - w / 2) / (w / 2 - r * 0.6),
      dy = (h - y) / (h - r * 0.4);
    if (dx * dx + dy * dy > 1) continue;
    if (circles.some((c) => Math.hypot(c.x - x, c.y - y) < (c.r + r) * 0.8)) continue;
    circles.push({ x, y, r });
  }
  circles.sort((a, c) => a.y - c.y);
  // How far out from the middle of the foot a vesicle sits, as a share of the mound; the nearest always shows.
  const out = (c: { x: number; y: number }) => Math.max(Math.abs(c.x - w / 2) / (w / 2), (h - c.y) / h);
  const nearest = circles.reduce((m, c) => Math.min(m, out(c)), Infinity);
  for (const c of circles) {
    if (reach < 1 && out(c) > Math.max(reach, nearest)) continue;
    disc(b, c.x, c.y, c.r, LIGHT);
    disc(b, c.x, c.y, c.r - 1, DARK);
    disc(b, c.x - c.r * 0.38, c.y - c.r * 0.38, Math.max(0.75, c.r * 0.26), LIGHT);
  }
  tidy(b);
  return b;
};

/** Sea pen: a feather standing in the sand, a bare stalk below and paired leaves combed up along its spine. */
const seapen = (seed: number, W: number, H: number): CoralBitmap => {
  const rand = coralRng(seed);
  const h = Math.max(10, Math.round(H));
  const b = bitmap(W, h);
  const cx = W / 2;
  const bend = (rand() - 0.5) * W * 0.25;
  const spine = (t: number) => ({ x: cx + bend * Math.sin(t * Math.PI * 0.8) * t, y: h - 1 - t * (h - 2) });
  const maxL = Math.min(W * 0.42, h * 0.28);
  const start = 0.22 + rand() * 0.06;
  const steps = Math.round(h * 1.2);
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const p = spine(t);
    disc(b, p.x, p.y, t < start ? 0.9 : 1.1);
  }
  for (let y = 0; y < h; y += 3) {
    const t = (h - 1 - y) / (h - 2);
    if (t < start || t > 0.995) continue;
    const u = (t - start) / (1 - start);
    const L = maxL * Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.08)), 0.7);
    const p = spine(t);
    const tilt = 0.75;
    line(b, p.x, p.y, p.x - L, p.y - L * tilt);
    line(b, p.x, p.y, p.x + L, p.y - L * tilt);
  }
  tidy(b);
  return b;
};

// ------------------------------------------------------------ growing one

/** Whether a type grows as branches shown in the order they grew, rather than drawn whole at each stage's size. */
export const growsByBranches = (type: CoralType): boolean => type === 'staghorn' || type === 'elkhorn' || type === 'fan';

/** The share of its full size a coral drawn whole has at a stage: about CORAL_START_PX along its longer side on the first day. */
export const stageScale = (W: number, H: number, stage: number): number => {
  const s0 = Math.min(1, CORAL_START_PX / Math.max(1, W, H));
  const t = Math.max(0, Math.min(CORAL_LAST_STAGE, stage)) / CORAL_LAST_STAGE;
  return s0 + (1 - s0) * t;
};

/**
 * The least height a brain coral is drawn at. Under 30 pixels tall it takes
 * the prototype's finer maze, which reads well down to about this; lower
 * still, the maze runs into blobs.
 */
export const BRAIN_MIN_H = 22;

/**
 * A coral of a type grown from a seed, W by H pixels at full size, at a growth
 * stage from 0 to CORAL_LAST_STAGE, trimmed to its ink with the floor row
 * kept (unless `trim` is false, to compare stages pixel for pixel). A sparse staghorn is a thinner stand of one or two stems, for a stand
 * in front of a colony. The same arguments always give the same pixels.
 */
export const growCoral = (type: CoralType, seed: number, W: number, H: number, stage: number = CORAL_LAST_STAGE, sparse = false, trim = true): CoralBitmap => {
  const trimCoral = (b: CoralBitmap) => (trim ? trimTo(b) : b);
  W = Math.max(8, Math.round(W));
  H = Math.max(8, Math.round(H));
  const st = Math.max(0, Math.min(CORAL_LAST_STAGE, Math.round(stage)));
  const t = st / CORAL_LAST_STAGE;
  const k = stageScale(W, H, st);
  switch (type) {
    case 'staghorn':
      // A sparse stand stands on the sand; a colony grows on a rock of its own.
      if (sparse) return trimCoral(staghorn(seed, W, H, { stage: st, first: CORAL_START_PX }, true));
      // Its rock is whole from the first day, so every stem stands on it, or on the sand beside it.
      return trimCoral(
        ground(onRock(
          seed,
          W,
          H,
          (w, h) => {
            const rh = H - h + 3;
            const b = staghorn(seed, w, h, { stage: st, first: Math.max(4, CORAL_START_PX - rh) }, false);
            shadeUnder(b);
            return b;
          },
          0.62,
        )),
      );
    case 'elkhorn': {
      const rh = Math.max(3, Math.round(H * 0.1));
      return trimCoral(elkhorn(seed, W, H, { stage: st, first: Math.max(4, CORAL_START_PX - rh) }, 0.45 + 0.55 * t));
    }
    case 'fan':
      return trimCoral(fan(seed, W, H, { stage: st, first: CORAL_START_PX }));
    case 'brain': {
      const bx = brainBox(W, H, st);
      return trimCoral(brain(seed, bx.w, bx.h));
    }
    case 'table':
      return trimCoral(ground(table(seed, W * k, H * k)));
    case 'bubble':
      return trimCoral(bubble(seed, W, H, k));
    case 'seapen':
      return trimCoral(seapen(seed, W, H * k));
  }
};

/**
 * The prototype's own call, kept for comparing pictures with it: the staghorn
 * on its rock as `staghornRock`, and a stage as a share of the growth.
 */
export const growPrototype = (type: CoralType | 'staghornRock', seed: number, W: number, H: number, stage = 1, sparse = false): CoralBitmap => {
  switch (type) {
    case 'staghorn':
      return staghorn(seed, W, H, stage, sparse);
    case 'staghornRock':
      return onRock(
        seed,
        W,
        H,
        (w, h) => {
          const b = staghorn(seed, w, h, stage, sparse);
          shadeUnder(b);
          return b;
        },
        0.62,
      );
    case 'fan':
      return fan(seed, W, H, stage);
    case 'brain':
      return brain(seed, Math.max(8, Math.round(W * (0.4 + 0.6 * stage))), Math.max(5, Math.round(H * (0.4 + 0.6 * stage))));
    case 'table':
      return table(seed, Math.max(10, Math.round(W * (0.35 + 0.65 * stage))), Math.max(8, Math.round(H * (0.45 + 0.55 * stage))));
    case 'elkhorn':
      return elkhorn(seed, W, H, stage);
    case 'bubble':
      return bubble(seed, Math.max(8, Math.round(W * (0.4 + 0.6 * stage))), Math.max(6, Math.round(H * (0.4 + 0.6 * stage))));
    case 'seapen':
      return seapen(seed, W, Math.max(10, Math.round(H * (0.4 + 0.6 * stage))));
  }
};

/** A coral's bitmap as rows of the sprite codes: '#' light, '-' dark, '.' clear. */
export const coralRows = (b: CoralBitmap): string[] => {
  const rows: string[] = [];
  for (let y = 0; y < b.h; y++) {
    let r = '';
    for (let x = 0; x < b.w; x++) {
      const v = b.px[y * b.w + x];
      r += v === LIGHT ? '#' : v === DARK ? '-' : '.';
    }
    rows.push(r);
  }
  return rows;
};

/** A hash of a bitmap's size and pixels, FNV-1a, for golden tests. */
export const coralHash = (b: CoralBitmap): string => {
  let h = 2166136261;
  h = Math.imul(h ^ b.w, 16777619);
  h = Math.imul(h ^ b.h, 16777619);
  for (let i = 0; i < b.px.length; i++) h = Math.imul(h ^ b.px[i], 16777619);
  return (h >>> 0).toString(16).padStart(8, '0');
};

// ------------------------------------------------------------ size

/** How big a type grows, and where it stands. */
export interface CoralSpec {
  /**
   * The most of its layer it takes full grown: `fw` of the layer's width
   * between the side glass, less a snail's room at each, and `fh` of the
   * water's depth there.
   */
  fw: number;
  fh: number;
  /** Its width over its height is kept between these, so a tall tank does not stretch a dome into a tower. */
  aMin: number;
  aMax: number;
  /**
   * The most pixels it is grown at, so that growing it never holds up a frame
   * for long on a big screen: the brain coral's maze is the slow one.
   */
  maxW: number;
  maxH: number;
  /** A tall type stands at the back wherever it is placed, as a home does; a low one in the layer tapped. */
  back: boolean;
  /** About the share of its layer's width its foot takes on the floor, full grown. */
  foot: number;
}

export const CORAL_SPEC: Record<CoralType, CoralSpec> = {
  // A colony bigger than the cave; it reaches the front as sparse stands of its own (see tank/coral.ts).
  staghorn: { fw: 0.7, fh: 0.8, aMin: 0.8, aMax: 1.6, maxW: 260, maxH: 210, back: true, foot: 0.45 },
  // A broad plate high on its stalk, for the fish to swim under.
  table: { fw: 0.62, fh: 0.55, aMin: 1.5, aMax: 2.4, maxW: 300, maxH: 150, back: true, foot: 0.12 },
  elkhorn: { fw: 0.6, fh: 0.55, aMin: 1.2, aMax: 2, maxW: 280, maxH: 170, back: true, foot: 0.25 },
  fan: { fw: 0.45, fh: 0.7, aMin: 0.8, aMax: 1.2, maxW: 150, maxH: 170, back: true, foot: 0.06 },
  // A dome no bigger than the one the owner chose, so its maze is grown in about a tenth of a second at most.
  brain: { fw: 0.38, fh: 0.32, aMin: 1.6, aMax: 2, maxW: 84, maxH: 46, back: false, foot: 0.38 },
  bubble: { fw: 0.36, fh: 0.3, aMin: 1.5, aMax: 2, maxW: 150, maxH: 80, back: false, foot: 0.36 },
  // Tall and narrow.
  seapen: { fw: 0.16, fh: 0.62, aMin: 0.3, aMax: 0.45, maxW: 60, maxH: 200, back: true, foot: 0.04 },
};

/** How much one coral differs in size from another of its type: its seed takes it down by up to this share. */
const SIZE_SPREAD = 0.18;

/**
 * A coral's full-grown size in pixels in a layer `room` pixels wide (between
 * the glass, less a snail's room at each side) over water `depth` pixels deep:
 * its type's share of each, its width kept within its type's proportions and
 * pixels, and smaller by up to SIZE_SPREAD by its seed.
 */
export const coralSize = (type: CoralType, seed: number, room: number, depth: number): { W: number; H: number } => {
  const sp = CORAL_SPEC[type];
  let W = sp.fw * Math.max(8, room);
  let H = sp.fh * Math.max(8, depth);
  if (W > sp.aMax * H) W = sp.aMax * H;
  if (W < sp.aMin * H) H = W / sp.aMin;
  const fit = Math.min(1, sp.maxW / W, sp.maxH / H);
  const v = 1 - SIZE_SPREAD * coralRng(subSeed(seed, 1))();
  return { W: Math.max(8, Math.round(W * fit * v)), H: Math.max(8, Math.round(H * fit * v)) };
};

// ------------------------------------------------------------ words

const WORDS: [RegExp, CoralType][] = [
  [/\b(?:staghorns?|branch\w*|antlers?)\b/, 'staghorn'],
  [/\belkhorns?\b/, 'elkhorn'],
  [/\bbrains?\b/, 'brain'],
  [/\b(?:tables?|plates?)\b/, 'table'],
  [/\bbubbles?\b/, 'bubble'],
  [/\b(?:fans?|gorgonians?)\b/, 'fan'],
  [/\b(?:pens?|feathers?)\b/, 'seapen'],
];

/**
 * The coral an offer's words name: a type where they name one, 'any' where
 * they say only coral, so code picks a type by the thing's seed, and null
 * where they are not about coral. Words such as table or bubble name a coral
 * only beside the word coral, or a name only coral has, such as staghorn.
 */
export const coralFromWords = (offer: string): CoralType | 'any' | null => {
  const t = offer.toLowerCase().replace(/[^a-z ]+/g, ' ');
  const coral = /\b(?:corals?|staghorns?|elkhorns?|gorgonians?)\b|\bsea (?:fans?|pens?|feathers?)\b/.test(t);
  if (!coral) return null;
  return WORDS.find(([re]) => re.test(t))?.[1] ?? 'any';
};

/** A type of coral for a thing whose words said only coral, from its seed. */
export const coralBySeed = (seed: number): CoralType => CORAL_TYPES[Math.floor(coralRng(subSeed(seed, 2))() * CORAL_TYPES.length)];

// ------------------------------------------------------------ the coral as the tank draws it

/** A coral grown at one size and stage, with what the tank reads from it, kept so nothing is grown twice. */
export interface CoralArt {
  w: number;
  h: number;
  /** 0 clear, 1 dark, 2 light, row by row. */
  px: Uint8Array;
  /** The same as rows of sprite codes. */
  rows: string[];
  /** Counts of drawn pixels summed from the top left, (w + 1) by (h + 1), so a box's count takes four lookups. */
  sat: Int32Array;
  /** The first drawn row of each column, or h where the column is empty. */
  top: Int16Array;
  /** Light pixels with light on two sides or fewer: one-pixel lines, kept whole through the haze at the back. */
  lines: Int32Array;
  /** The dark rim round the coral: clear pixels beside drawn ones, as indices in a grid a pixel bigger all round. */
  rim: Int32Array;
}

const artOf = (b: CoralBitmap): CoralArt => {
  const { w, h, px } = b;
  const sat = new Int32Array((w + 1) * (h + 1));
  const top = new Int16Array(w).fill(h);
  const lines: number[] = [];
  const lit = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && px[y * w + x] === LIGHT;
  for (let y = 0; y < h; y++) {
    let run = 0;
    for (let x = 0; x < w; x++) {
      const v = px[y * w + x];
      if (v && top[x] === h) top[x] = y;
      run += v ? 1 : 0;
      sat[(y + 1) * (w + 1) + x + 1] = sat[y * (w + 1) + x + 1] + run;
      if (v === LIGHT && (lit(x + 1, y) ? 1 : 0) + (lit(x - 1, y) ? 1 : 0) + (lit(x, y + 1) ? 1 : 0) + (lit(x, y - 1) ? 1 : 0) <= 2) lines.push(y * w + x);
    }
  }
  const rim: number[] = [];
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && px[y * w + x] !== 0;
  for (let y = -1; y <= h; y++)
    for (let x = -1; x <= w; x++) {
      if (solid(x, y)) continue;
      if (solid(x + 1, y) || solid(x - 1, y) || solid(x, y + 1) || solid(x, y - 1)) rim.push((y + 1) * (w + 2) + x + 1);
    }
  return { w, h, px, rows: coralRows(b), sat, top, lines: Int32Array.from(lines), rim: Int32Array.from(rim) };
};

/** How many drawn pixels of a coral lie in the box from (x0, y0) to before (x1, y1), in its own pixels. */
export const inkIn = (a: CoralArt, x0: number, y0: number, x1: number, y1: number): number => {
  const ax = Math.max(0, Math.min(a.w, Math.floor(x0)));
  const bx = Math.max(0, Math.min(a.w, Math.ceil(x1)));
  const ay = Math.max(0, Math.min(a.h, Math.floor(y0)));
  const by = Math.max(0, Math.min(a.h, Math.ceil(y1)));
  if (bx <= ax || by <= ay) return 0;
  const W = a.w + 1;
  return a.sat[by * W + bx] - a.sat[ay * W + bx] - a.sat[by * W + ax] + a.sat[ay * W + ax];
};

const ARTS = new Map<string, CoralArt>();
/** Enough for every coral and stand a tank holds at two stages and a few sizes; the oldest goes first. */
const ARTS_KEPT = 48;

/**
 * A coral's art at a size and stage, grown once and kept: the tank asks for it
 * every frame, and a type, a seed, a stage, a size and whether it is a sparse
 * stand say all of it.
 */
export const coralArt = (type: CoralType, seed: number, W: number, H: number, stage: number, sparse = false): CoralArt => {
  const key = `${type}:${seed}:${stage}:${W}x${H}:${sparse ? 1 : 0}`;
  let a = ARTS.get(key);
  if (a) {
    // Kept as the newest.
    ARTS.delete(key);
    ARTS.set(key, a);
    return a;
  }
  if (type === 'brain' && !sparse) {
    // The maze takes longer than a frame to settle, so it is stepped a few milliseconds a frame, and the dome
    // is drawn as it stands each time, the grooves forming over a second or so; the finished maze is kept.
    const st = Math.max(0, Math.min(CORAL_LAST_STAGE, Math.round(stage)));
    const bx = brainBox(Math.max(8, Math.round(W)), Math.max(8, Math.round(H)), st);
    let j = BRAINS.get(key);
    if (!j) BRAINS.set(key, (j = brainStart(seed, bx.w, bx.h)));
    const done = brainStep(j, BRAIN_SLICE_MS);
    a = artOf(trimTo(brainPicture(j)));
    if (!done) return a;
    BRAINS.delete(key);
  } else a = artOf(growCoral(type, seed, W, H, stage, sparse));
  if (ARTS.size >= ARTS_KEPT) ARTS.delete(ARTS.keys().next().value!);
  ARTS.set(key, a);
  return a;
};

/** Brain mazes part way grown, by the art's key. */
const BRAINS = new Map<string, BrainJob>();
/** How long a frame gives a brain's maze: a 150 ms maze forms over about 40 frames. */
export const BRAIN_SLICE_MS = 4;
/** Finishes every brain maze under way, for tests and tools. */
export const settleBrains = (): void => {
  for (const [key, j] of BRAINS) {
    brainStep(j);
    const a = artOf(trimTo(brainPicture(j)));
    BRAINS.delete(key);
    if (ARTS.size >= ARTS_KEPT) ARTS.delete(ARTS.keys().next().value!);
    ARTS.set(key, a);
  }
};
/** How many brain mazes are still forming, for tests. */
export const brainsForming = (): number => BRAINS.size;

/** How many coral arts are grown and kept now, for tests. */
export const coralArtsKept = (): number => ARTS.size;

/**
 * A coral's rows to show it whole, full grown, within a square `size` pixels
 * across, as the HUD shows a wished thing and as its sprite is kept: its
 * type's proportions fitted to the square.
 */
export const coralThumb = (type: CoralType, seed: number, size: number): string[] => {
  const sp = CORAL_SPEC[type];
  const a = (sp.aMin + sp.aMax) / 2;
  const n = Math.max(8, Math.round(size));
  const W = a >= 1 ? n : Math.max(8, Math.round(n * a));
  const H = a >= 1 ? Math.max(8, Math.round(n / a)) : n;
  return coralArt(type, seed, W, H, CORAL_LAST_STAGE).rows;
};
