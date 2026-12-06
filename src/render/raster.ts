/**
 * A 1-bit framebuffer with a transparent value, so that layers can be
 * composited. Every visible pixel is either paper (the dark colour) or ink
 * (the light colour), and tones come from ordered dithering.
 */
export const CLEAR = 0;
export const PAPER = 1;
export const INK = 2;
export type Pixel = 0 | 1 | 2;

/** 4x4 Bayer matrix, values 0..15. */
export const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/**
 * Whether shading thins this ink pixel at threshold t (0 to 16). The pattern is
 * offset from dither()'s, so thinning keeps dithered fills and thins solid lines.
 */
export const hazeDrops = (x: number, y: number, t: number): boolean => t > 0 && BAYER[(((y + 2) & 3) << 2) | ((x + 1) & 3)] < t;

/** Whether a pixel is ink for a tone from 0 (all paper) to 16 (all ink). */
export const dither = (x: number, y: number, tone: number): boolean => BAYER[((y & 3) << 2) | (x & 3)] < tone;

export interface Pt {
  x: number;
  y: number;
}

export class Raster {
  w: number;
  h: number;
  px: Uint8Array;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.px = new Uint8Array(w * h);
  }

  resize(w: number, h: number): void {
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.px = new Uint8Array(w * h);
  }

  clear(v: Pixel = CLEAR): void {
    this.px.fill(v);
  }

  set(x: number, y: number, v: Pixel): void {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.px[y * this.w + x] = v;
  }

  /** Sets an already-integer pixel without rounding. */
  seti(x: number, y: number, v: Pixel): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.px[y * this.w + x] = v;
  }

  get(x: number, y: number): Pixel {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return CLEAR;
    return this.px[y * this.w + x] as Pixel;
  }

  hline(x0: number, x1: number, y: number, v: Pixel): void {
    y = Math.round(y);
    if (y < 0 || y >= this.h) return;
    let a = Math.round(Math.min(x0, x1));
    let b = Math.round(Math.max(x0, x1));
    a = Math.max(0, a);
    b = Math.min(this.w - 1, b);
    for (let x = a; x <= b; x++) this.px[y * this.w + x] = v;
  }

  vline(x: number, y0: number, y1: number, v: Pixel): void {
    x = Math.round(x);
    if (x < 0 || x >= this.w) return;
    let a = Math.round(Math.min(y0, y1));
    let b = Math.round(Math.max(y0, y1));
    a = Math.max(0, a);
    b = Math.min(this.h - 1, b);
    for (let y = a; y <= b; y++) this.px[y * this.w + x] = v;
  }

  fillRect(x: number, y: number, w: number, h: number, v: Pixel): void {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.w, Math.round(x + w));
    const y1 = Math.min(this.h, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) this.px.fill(v, yy * this.w + x0, yy * this.w + Math.max(x0, x1));
  }

  rect(x: number, y: number, w: number, h: number, v: Pixel): void {
    this.hline(x, x + w - 1, y, v);
    this.hline(x, x + w - 1, y + h - 1, v);
    this.vline(x, y, y + h - 1, v);
    this.vline(x + w - 1, y, y + h - 1, v);
  }

  /** Fills a rectangle with a dithered tone of ink over paper. */
  toneRect(x: number, y: number, w: number, h: number, tone: number, inkOnly = false): void {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.w, Math.round(x + w));
    const y1 = Math.min(this.h, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++)
      for (let xx = x0; xx < x1; xx++) {
        const on = dither(xx, yy, tone);
        if (on) this.px[yy * this.w + xx] = INK;
        else if (!inkOnly) this.px[yy * this.w + xx] = PAPER;
      }
  }

  line(x0: number, y0: number, x1: number, y1: number, v: Pixel): void {
    x0 = Math.round(x0);
    y0 = Math.round(y0);
    x1 = Math.round(x1);
    y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (let guard = 0; guard < 4096; guard++) {
      this.seti(x0, y0, v);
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
  }

  /** Draws a line with every n-th pixel skipped, for dotted strokes. */
  dottedLine(x0: number, y0: number, x1: number, y1: number, v: Pixel, period = 2): void {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let i = 0; i <= n; i += period) {
      const t = i / n;
      this.set(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, v);
    }
  }

  circle(cx: number, cy: number, r: number, v: Pixel): void {
    cx = Math.round(cx);
    cy = Math.round(cy);
    r = Math.round(r);
    if (r <= 0) {
      this.seti(cx, cy, v);
      return;
    }
    let x = r;
    let y = 0;
    let err = 1 - r;
    while (x >= y) {
      this.seti(cx + x, cy + y, v);
      this.seti(cx + y, cy + x, v);
      this.seti(cx - y, cy + x, v);
      this.seti(cx - x, cy + y, v);
      this.seti(cx - x, cy - y, v);
      this.seti(cx - y, cy - x, v);
      this.seti(cx + y, cy - x, v);
      this.seti(cx + x, cy - y, v);
      y++;
      if (err < 0) err += 2 * y + 1;
      else {
        x--;
        err += 2 * (y - x) + 1;
      }
    }
  }

  fillCircle(cx: number, cy: number, r: number, v: Pixel): void {
    const r2 = r * r + r * 0.8;
    const x0 = Math.floor(cx - r - 1);
    const x1 = Math.ceil(cx + r + 1);
    const y0 = Math.floor(cy - r - 1);
    const y1 = Math.ceil(cy + r + 1);
    const rcx = Math.round(cx);
    const rcy = Math.round(cy);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const dx = x - rcx;
        const dy = y - rcy;
        if (dx * dx + dy * dy <= r2) this.seti(x, y, v);
      }
  }

  /** Fills an ellipse, calling fn for each pixel inside with normalised coordinates. */
  ellipseFn(cx: number, cy: number, rx: number, ry: number, fn: (x: number, y: number, u: number, v: number) => Pixel | -1): void {
    const x0 = Math.floor(cx - rx - 1);
    const x1 = Math.ceil(cx + rx + 1);
    const y0 = Math.floor(cy - ry - 1);
    const y1 = Math.ceil(cy + ry + 1);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const u = (x + 0.5 - cx) / Math.max(rx, 0.5);
        const v = (y + 0.5 - cy) / Math.max(ry, 0.5);
        if (u * u + v * v > 1) continue;
        const p = fn(x, y, u, v);
        if (p >= 0) this.seti(x, y, p as Pixel);
      }
  }

  /**
   * Rasterises a triangle and calls fn for each covered pixel centre. Used
   * for the fish's body, where each pixel is shaded from body-space
   * coordinates computed by the caller.
   */
  triangle(a: Pt, b: Pt, c: Pt, fn: (x: number, y: number) => Pixel | -1): void {
    const minX = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
    const maxX = Math.min(this.w - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
    const minY = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
    const maxY = Math.min(this.h - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (Math.abs(area) < 1e-6) return;
    const sign = area > 0 ? 1 : -1;
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = ((b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x)) * sign;
        const w1 = ((c.x - b.x) * (py - b.y) - (c.y - b.y) * (px - b.x)) * sign;
        const w2 = ((a.x - c.x) * (py - c.y) - (a.y - c.y) * (px - c.x)) * sign;
        if (w0 < -0.01 || w1 < -0.01 || w2 < -0.01) continue;
        const v = fn(x, y);
        if (v >= 0) this.px[y * this.w + x] = v;
      }
    }
  }

  /** Fills a simple polygon with the even-odd rule. */
  polygon(pts: Pt[], fn: (x: number, y: number) => Pixel | -1): void {
    if (pts.length < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(this.h - 1, Math.ceil(maxY));
    const xs: number[] = [];
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      xs.length = 0;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const a = pts[i];
        const b = pts[j];
        if (a.y > py !== b.y > py) xs.push(a.x + ((py - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xa = Math.max(0, Math.ceil(xs[k] - 0.5));
        const xb = Math.min(this.w - 1, Math.floor(xs[k + 1] - 0.5));
        for (let x = xa; x <= xb; x++) {
          const v = fn(x, y);
          if (v >= 0) this.px[y * this.w + x] = v;
        }
      }
    }
  }

  /**
   * Copies a raster of the same size on top of this one and turns a share of
   * its ink into paper in a fixed ordered pattern, so that it reads as further
   * back and in shade. `keep`, when given, hides the pixels it rejects, as for
   * a body seen through a hole; `spare`, when given, leaves the ink of the
   * pixels it picks whole, as for the one-pixel lines of a fine drawing.
   */
  drawHazed(src: Raster, haze: number, keep?: (x: number, y: number) => boolean, spare?: (x: number, y: number) => boolean): void {
    const t = Math.round(Math.min(1, Math.max(0, haze)) * 16);
    const w = Math.min(this.w, src.w);
    const h = Math.min(this.h, src.h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let v = src.px[y * src.w + x];
        if (!v) continue;
        if (keep && !keep(x, y)) continue;
        if (v === INK && hazeDrops(x, y, t) && !spare?.(x, y)) v = PAPER;
        this.px[y * this.w + x] = v;
      }
  }

  /** Copies another raster on top of this one, skipping its transparent pixels. */
  draw(src: Raster, dx: number, dy: number): void {
    for (let y = 0; y < src.h; y++)
      for (let x = 0; x < src.w; x++) {
        const v = src.px[y * src.w + x];
        if (v) this.seti(x + dx, y + dy, v as Pixel);
      }
  }
}
