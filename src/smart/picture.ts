/**
 * The picture pipeline shared by the TV and the picture frame: it shows an
 * image from the owner's world in the tank's two colours.
 *
 * Where the image's pixels may be read (its host allows it, with CORS), it is
 * downscaled to the screen's size in tank pixels and ordered-dithered into the
 * tank's own raster, with the same depth shading as other things at the back,
 * so the fish passes in front of it as it does everything else. The dithered
 * result is cached, and made again only when the image, the size or the
 * tank's light changes.
 *
 * Where they may not, the image is drawn into a small canvas the size of the
 * screen in tank pixels and shown behind the tank's canvas, scaled up without
 * smoothing so its pixels line up with the tank's grid, through an SVG filter
 * that dithers it to the palette's two colours. The tank leaves those pixels
 * transparent, but for a light haze, unless something in front is drawn there.
 * (A canvas rather than an <img>: an <img> scaled by CSS is resampled from the
 * full image, so its pixels would not line up with the tank's.)
 *
 * Each image is fetched once and kept for the session.
 */
import { hash2 } from '../util/math';
import { BAYER, CLEAR, INK, PAPER, hazeDrops } from '../render/raster';
import type { Raster } from '../render/raster';
import type { Palette, RGB } from '../render/palette';
import type { Rect } from './types';

// ------------------------------------------------------------ the screen in a sprite

/**
 * The screen or picture area of a drawn thing, in cells: the largest region
 * enclosed by its outline that the drawing leaves open (or that changes
 * between its two frames), as a bounding box. Without one, the drawing's box
 * set in by a cell.
 */
export const screenCells = (sprite: string[], frame2?: string[]): Rect | null => {
  const h = sprite.length;
  const w = sprite.reduce((m, r) => Math.max(m, r.length), 0);
  if (!w || !h) return null;
  const at = (rows: string[], x: number, y: number) => rows[y]?.[x] ?? '.';
  const open = (x: number, y: number) => at(sprite, x, y) === '.';
  const outside = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) if (open(x, y)) stack.push(y * w + x);
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) if (open(x, y)) stack.push(y * w + x);
  while (stack.length) {
    const i = stack.pop()!;
    if (outside[i]) continue;
    outside[i] = 1;
    const x = i % w;
    const y = (i / w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && open(nx, ny) && !outside[ny * w + nx]) stack.push(ny * w + nx);
    }
  }
  const inner = (x: number, y: number) => !outside[y * w + x] && (open(x, y) || (!!frame2 && at(frame2, x, y) !== at(sprite, x, y)));
  const seen = new Uint8Array(w * h);
  let best: Rect | null = null;
  let bestN = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (seen[y * w + x] || !inner(x, y)) continue;
      let n = 0;
      let x0 = x;
      let x1 = x;
      let y0 = y;
      let y1 = y;
      const q = [y * w + x];
      seen[y * w + x] = 1;
      while (q.length) {
        const i = q.pop()!;
        const cx = i % w;
        const cy = (i / w) | 0;
        n++;
        x0 = Math.min(x0, cx);
        x1 = Math.max(x1, cx);
        y0 = Math.min(y0, cy);
        y1 = Math.max(y1, cy);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h && !seen[ny * w + nx] && inner(nx, ny)) {
            seen[ny * w + nx] = 1;
            q.push(ny * w + nx);
          }
        }
      }
      if (n > bestN) {
        bestN = n;
        best = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
      }
    }
  if (best && best.w >= 2 && best.h >= 2) return best;
  return w > 2 && h > 2 ? { x: 1, y: 1, w: w - 2, h: h - 2 } : { x: 0, y: 0, w, h };
};

// ------------------------------------------------------------ timing

/**
 * Which still a TV shows at time `t`, cycling through `n` stills every
 * `period` seconds, and whether it is in the short channel-change flicker
 * that starts each one.
 */
export const tvSchedule = (t: number, n: number, period = 7, flicker = 0.35): { index: number; flicker: boolean } => {
  if (n <= 0) return { index: -1, flicker: false };
  const slot = Math.floor(Math.max(0, t) / period);
  return { index: slot % n, flicker: n > 1 && Math.max(0, t) - slot * period < flicker };
};

// ------------------------------------------------------------ dithering into the raster

/**
 * An image's lightness, `lw` by `lh`, downscaled to `w` by `h` tank pixels,
 * stretched to use the whole range, dimmed by `dim` (0 day, 1 night), and
 * ordered-dithered against the tank's own pattern at (ox, oy), with ink thinned
 * by `haze` (0 to 16) as things at the back are. Returns INK or PAPER for each pixel.
 */
export const ditherPicture = (lum: Float32Array, lw: number, lh: number, w: number, h: number, ox: number, oy: number, haze: number, dim: number): Uint8Array => {
  // The picture covers the screen, cropped to its shape about its middle.
  const aspect = w / h;
  const cw = lw / lh > aspect ? lh * aspect : lw;
  const ch = lw / lh > aspect ? lh : lw / aspect;
  const cx = (lw - cw) / 2;
  const cy = (lh - ch) / 2;
  const box = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor(cx + (x * cw) / w);
      const sx1 = Math.max(sx0 + 1, Math.floor(cx + ((x + 1) * cw) / w));
      const sy0 = Math.floor(cy + (y * ch) / h);
      const sy1 = Math.max(sy0 + 1, Math.floor(cy + ((y + 1) * ch) / h));
      let sum = 0;
      let n = 0;
      for (let sy = sy0; sy < sy1 && sy < lh; sy++)
        for (let sx = sx0; sx < sx1 && sx < lw; sx++) {
          sum += lum[sy * lw + sx];
          n++;
        }
      box[y * w + x] = n ? sum / n : 0;
    }
  const sorted = Float32Array.from(box).sort();
  const lo = sorted[Math.floor(sorted.length * 0.04)] ?? 0;
  const hi = sorted[Math.floor(sorted.length * 0.96)] ?? 1;
  const span = Math.max(0.08, hi - lo);
  const out = new Uint8Array(w * h);
  const fade = 1 - 0.35 * Math.min(1, Math.max(0, dim));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = Math.min(1, Math.max(0, (box[y * w + x] - lo) / span)) * fade;
      const tx = ox + x;
      const ty = oy + y;
      let ink = BAYER[((ty & 3) << 2) | (tx & 3)] < Math.round(v * 16);
      if (ink && hazeDrops(tx, ty, haze)) ink = false;
      out[y * w + x] = ink ? INK : PAPER;
    }
  return out;
};

/**
 * The dithered picture for one thing, kept until the image, the size, the
 * place on the dither grid, the haze or the tank's light changes.
 */
export class DitherCache {
  private key = '';
  private px: Uint8Array | null = null;
  /** How many times the picture was dithered, for checks. */
  made = 0;

  get(url: string, lum: Float32Array, lw: number, lh: number, rect: Rect, haze: number, dim: number): Uint8Array {
    const key = `${url}|${lw}x${lh}|${rect.w}x${rect.h}|${rect.x & 3},${rect.y & 3}|${haze}|${Math.round(dim * 10)}`;
    if (key !== this.key || !this.px) {
      this.key = key;
      this.px = ditherPicture(lum, lw, lh, rect.w, rect.h, rect.x, rect.y, haze, dim);
      this.made++;
    }
    return this.px;
  }
}

/** Copies a dithered picture into the tank at its rectangle. */
export const blitPicture = (r: Raster, rect: Rect, px: Uint8Array): void => {
  for (let y = 0; y < rect.h; y++) for (let x = 0; x < rect.w; x++) r.seti(rect.x + x, rect.y + y, px[y * rect.w + x] as 1 | 2);
};

/**
 * Leaves a rectangle of the tank transparent, so what lies behind the canvas
 * shows there, but for a light haze of paper in the tank's own pattern, as
 * if seen through the water. Whatever is drawn afterwards (the fish, bubbles,
 * plants in front) covers it as usual.
 */
export const punchHole = (r: Raster, rect: Rect, haze: number): void => {
  for (let y = rect.y; y < rect.y + rect.h; y++)
    for (let x = rect.x; x < rect.x + rect.w; x++) r.seti(x, y, BAYER[(((y + 1) & 3) << 2) | ((x + 3) & 3)] < haze ? PAPER : CLEAR);
};

/** Snow on a screen with nothing to show: random ink and paper, changing with `frame`. */
export const drawSnow = (r: Raster, rect: Rect, frame: number): void => {
  for (let y = rect.y; y < rect.y + rect.h; y++)
    for (let x = rect.x; x < rect.x + rect.w; x++) r.seti(x, y, hash2(x, y, frame) < 0.45 ? INK : PAPER);
};

/** The two ways a picture can be shown: in the tank's own pixels, or behind the canvas through a hole. */
export const choosePath = (p: { lum: Float32Array | null }): 'raster' | 'hole' => (p.lum ? 'raster' : 'hole');

// ------------------------------------------------------------ loading

export interface Picture {
  url: string;
  /** The image's size as read, or as loaded where it could not be read. */
  w: number;
  h: number;
  /** Its lightness, 0 to 1, where its pixels could be read; null otherwise. */
  lum: Float32Array | null;
  /** The loaded image, for drawing behind the canvas where it could not be read. */
  img: HTMLImageElement | null;
}

/** The largest side a readable image is kept at; the tank's screens are far smaller. */
const KEEP = 160;

/** An image's lightness, if its pixels may be read; null if the browser refuses (the image is from a host that does not allow it). */
export const readPixels = (img: HTMLImageElement): { lum: Float32Array; w: number; h: number } | null => {
  const scale = Math.min(1, KEEP / Math.max(1, img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  try {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    const lum = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) lum[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
    return { lum, w, h };
  } catch {
    return null;
  }
};

const loadImage = (url: string, cors: boolean): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });

const pictures = new Map<string, Promise<Picture | null>>();

/**
 * Loads an image once for the session. It is asked for with CORS first, so
 * its pixels can be read; if its host does not allow that, it is loaded again
 * plainly, to be shown behind the canvas. Null if it will not load at all.
 */
export const loadPicture = (url: string): Promise<Picture | null> => {
  let p = pictures.get(url);
  if (!p) {
    p = (async () => {
      const open = await loadImage(url, true);
      if (open) {
        const px = readPixels(open);
        if (px) return { url, w: px.w, h: px.h, lum: px.lum, img: null };
      }
      const plain = open ?? (await loadImage(url, false));
      return plain ? { url, w: plain.naturalWidth, h: plain.naturalHeight, lum: null, img: plain } : null;
    })();
    pictures.set(url, p);
  }
  return p;
};

/** A picture already loaded, without waiting: the picture, null if it failed, or undefined while it loads. */
const settled = new Map<string, Picture | null>();
export const pictureNow = (url: string): Picture | null | undefined => {
  if (settled.has(url)) return settled.get(url);
  void loadPicture(url).then((p) => settled.set(url, p));
  return undefined;
};

// ------------------------------------------------------------ behind the canvas

const FILTER_ID = 'sapitank-two-tone';
let holeLayer: HTMLDivElement | null = null;
let filterKey = '';

const hex = (c: RGB): string => c.map((v) => (Math.round(v) / 255).toFixed(3)).join(' ');

/** The layer behind the tank's canvas where holes show what they show, and the filter that turns it to the palette's two colours. */
const layer = (): HTMLDivElement => {
  if (holeLayer) return holeLayer;
  const screen = document.getElementById('screen');
  const div = document.createElement('div');
  div.id = 'tank-holes';
  div.style.cssText = 'position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:0';
  div.setAttribute('aria-hidden', 'true');
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'absolute';
  svg.innerHTML =
    `<filter id="${FILTER_ID}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB" primitiveUnits="userSpaceOnUse">` +
    '<feColorMatrix type="matrix" values="0.2126 0.7152 0.0722 0 0 0.2126 0.7152 0.0722 0 0 0.2126 0.7152 0.0722 0 0 0 0 0 1 0" result="grey"/>' +
    '<feImage id="sapitank-bayer" x="0" y="0" width="4" height="4" preserveAspectRatio="none" result="cell"/>' +
    '<feTile in="cell" result="bayer"/>' +
    '<feComposite in="grey" in2="bayer" operator="arithmetic" k1="0" k2="1" k3="1" k4="-0.5" result="sum"/>' +
    '<feComponentTransfer in="sum" result="bw"><feFuncR type="discrete" tableValues="0 1"/><feFuncG type="discrete" tableValues="0 1"/><feFuncB type="discrete" tableValues="0 1"/></feComponentTransfer>' +
    '<feComponentTransfer in="bw"><feFuncR id="sapitank-r" type="table" tableValues="0 1"/><feFuncG id="sapitank-g" type="table" tableValues="0 1"/><feFuncB id="sapitank-b" type="table" tableValues="0 1"/><feFuncA type="discrete" tableValues="1 1"/></feComponentTransfer>' +
    '</filter>';
  div.appendChild(svg);
  // Behind the tank's canvas, which must sit above it: a positioned canvas later in the page paints over the layer.
  if (screen) {
    screen.parentNode!.insertBefore(div, screen);
    if (!screen.style.position) screen.style.position = 'relative';
  } else document.body.prepend(div);
  holeLayer = div;
  return div;
};

/** Sets the filter's dither cell to one tank pixel and its two colours to the palette's. */
const tuneFilter = (cssPerPixel: number, pal: Palette): void => {
  const key = `${cssPerPixel.toFixed(3)}|${hex(pal.paper)}|${hex(pal.ink)}`;
  if (key === filterKey) return;
  filterKey = key;
  const s = cssPerPixel;
  const cells = BAYER.map((b, i) => `<rect x="${(i & 3) * s}" y="${(i >> 2) * s}" width="${s}" height="${s}" fill="rgb(${Math.round(((b + 0.5) / 16) * 255)},${Math.round(((b + 0.5) / 16) * 255)},${Math.round(((b + 0.5) / 16) * 255)})"/>`).join('');
  const tile = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${4 * s}" height="${4 * s}" shape-rendering="crispEdges">${cells}</svg>`)}`;
  const fe = document.getElementById('sapitank-bayer');
  if (fe) {
    fe.setAttribute('href', tile);
    fe.setAttribute('width', String(4 * s));
    fe.setAttribute('height', String(4 * s));
  }
  (['r', 'g', 'b'] as const).forEach((c, i) => document.getElementById(`sapitank-${c}`)?.setAttribute('tableValues', `${(pal.paper[i] / 255).toFixed(3)} ${(pal.ink[i] / 255).toFixed(3)}`));
};

/** A picture shown behind the canvas, through a hole in the tank, at the tank's own pixel size. */
export class Hole {
  private box: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private drawn: { img: HTMLImageElement; w: number; h: number } | null = null;
  private placed = '';

  /** Shows `img` in `rect` (tank pixels); `cssPerPixel` is one tank pixel's size on the page. */
  show(img: HTMLImageElement, rect: Rect, cssPerPixel: number, pal: Palette): void {
    const root = layer();
    tuneFilter(cssPerPixel, pal);
    if (!this.box) {
      this.box = document.createElement('div');
      this.box.style.cssText = `position:absolute;overflow:hidden;filter:url(#${FILTER_ID})`;
      this.canvas = document.createElement('canvas');
      this.canvas.style.cssText = 'display:block;width:100%;height:100%;image-rendering:pixelated;image-rendering:crisp-edges';
      this.box.appendChild(this.canvas);
      root.appendChild(this.box);
    }
    const s = cssPerPixel;
    const where = `${rect.x * s}|${rect.y * s}|${rect.w * s}|${rect.h * s}`;
    if (where !== this.placed) {
      this.placed = where;
      Object.assign(this.box.style, { left: `${rect.x * s}px`, top: `${rect.y * s}px`, width: `${rect.w * s}px`, height: `${rect.h * s}px` });
    }
    this.box.style.display = '';
    if (!this.drawn || this.drawn.img !== img || this.drawn.w !== rect.w || this.drawn.h !== rect.h) {
      const c = this.canvas!;
      c.width = rect.w;
      c.height = rect.h;
      const g = c.getContext('2d')!;
      // Cover the screen with the picture, cropped to its shape.
      const k = Math.max(rect.w / img.naturalWidth, rect.h / img.naturalHeight);
      const dw = img.naturalWidth * k;
      const dh = img.naturalHeight * k;
      g.imageSmoothingEnabled = true;
      g.drawImage(img, (rect.w - dw) / 2, (rect.h - dh) / 2, dw, dh);
      this.drawn = { img, w: rect.w, h: rect.h };
    }
  }

  get shown(): boolean {
    return !!this.box && this.box.style.display !== 'none';
  }

  hide(): void {
    if (this.box) this.box.style.display = 'none';
  }

  remove(): void {
    this.box?.remove();
    this.box = null;
    this.canvas = null;
    this.drawn = null;
    this.placed = '';
  }
}

// ------------------------------------------------------------ showing a picture

/** How much ink is thinned in a picture at each layer, as the scene thins things at the back; and the haze over a hole. */
const RASTER_HAZE = [0, 6];
const HOLE_HAZE = [2, 3];

/**
 * Shows pictures in one thing's screen, by whichever path each picture allows,
 * and keeps its dithered copy and its hole behind the canvas.
 */
export class PictureShow {
  private cache = new DitherCache();

  /** The hole behind the canvas; checks may give a stand-in. */
  constructor(readonly hole: Pick<Hole, 'show' | 'hide' | 'remove'> = new Hole()) {}
  /** The path taken in the last frame drawn, for checks. */
  path: 'raster' | 'hole' | null = null;

  /** Draws `pic` into `rect` of the tank, at layer `z`; `covered` hides the hole when the HUD covers the screen anyway. */
  draw(r: Raster, pic: Picture, rect: Rect, z: number, cssPerPixel: number, pal: Palette, dim: number, covered: boolean): void {
    const layer = z > 0.5 ? 1 : 0;
    if (choosePath(pic) === 'raster') {
      blitPicture(r, rect, this.cache.get(pic.url, pic.lum!, pic.w, pic.h, rect, RASTER_HAZE[layer], dim));
      this.hole.hide();
      this.path = 'raster';
      return;
    }
    punchHole(r, rect, HOLE_HAZE[layer]);
    if (covered) this.hole.hide();
    else this.hole.show(pic.img!, rect, cssPerPixel, pal);
    this.path = 'hole';
  }

  /** How many times the picture was dithered, for checks. */
  get made(): number {
    return this.cache.made;
  }

  /** Nothing to show: the hole goes. */
  none(): void {
    this.hole.hide();
    this.path = null;
  }

  remove(): void {
    this.hole.remove();
    this.path = null;
  }
}
