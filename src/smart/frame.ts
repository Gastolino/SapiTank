/**
 * The picture frame, the third smart kind: a frame, a poster or a painting
 * that shows one picture the owner links, through the tank's own picture
 * pipeline, in the tank's two colours. Empty, it shows a blank canvas, which
 * is how it asks for a picture. The picture is fetched once a session, straight
 * from its host; it is an image, so it cannot run code in the page.
 */
import { INK, PAPER } from '../render/raster';
import type { Raster } from '../render/raster';
import { PictureShow, loadPicture, pictureNow } from './picture';
import type { FrameInfo, Parsed, SmartAdapter, SmartRuntime } from './types';

export interface FrameSource {
  url: string;
}

const NOT_PICTURE = 'THAT IS NOT A LINK TO A PICTURE (HTTPS, ENDING IN JPG, PNG, GIF OR WEBP).';

/** A picture link: https, with a host and no user name or password, whose path ends in .jpg, .jpeg, .png, .gif or .webp. */
export const parseImageLink = (text: string): Parsed<FrameSource> => {
  const t = text.trim();
  // Quotes, angle brackets and the like have no place in a link typed for a picture.
  if (!t || t.length > 500 || /[\s"'<>\\`{}|^]/.test(t)) return { ok: false, why: NOT_PICTURE };
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return { ok: false, why: NOT_PICTURE };
  }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname) return { ok: false, why: NOT_PICTURE };
  if (!/\.(?:jpe?g|png|gif|webp)$/i.test(u.pathname)) return { ok: false, why: NOT_PICTURE };
  return { ok: true, source: { url: u.href } };
};

class FrameRuntime implements SmartRuntime<FrameSource> {
  state = 'blank';
  private source: FrameSource | null = null;
  private on = true;
  private show = new PictureShow();

  set(source: FrameSource | null, on: boolean): void {
    this.source = source;
    this.on = on;
    if (source) void loadPicture(source.url);
  }

  frame(): void {}

  draw(r: Raster, f: FrameInfo): void {
    const rect = f.rect;
    if (!rect) return;
    const pic = this.source && this.on ? pictureNow(this.source.url) : null;
    if (!pic) {
      // An empty frame: a blank canvas, lightly hatched.
      this.show.none();
      if (this.on) for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) r.seti(x, y, (x + y) % 4 === 0 ? INK : PAPER);
      this.state = this.on ? 'blank' : 'off';
      return;
    }
    this.show.draw(r, pic, rect, f.z, f.cssPerPixel, f.palette, f.dim, f.covered || !f.visible);
    this.state = this.show.path ?? 'blank';
  }

  get made(): number {
    return this.show.made;
  }

  stop(): void {
    this.show.remove();
    this.state = 'off';
  }
}

export const frame: SmartAdapter<FrameSource> = {
  id: 'frame',
  label: 'FRAME',
  parse: parseImageLink,
  restore: (raw) => {
    const url = (raw as { url?: unknown })?.url;
    if (typeof url !== 'string') return null;
    const p = parseImageLink(url);
    return p.ok ? p.source : null;
  },
  describe: (s) => new URL(s.url).hostname.toUpperCase(),
  test: async (s) => !!(await loadPicture(s.url)),
  sheet: {
    title: (name) => `A picture for the ${name.toLowerCase()}`,
    placeholder: 'A picture link: https://... ending in .jpg, .png, .gif or .webp',
    hint: 'The picture is fetched straight from where it is kept, which sees your address. It shows in the tank\'s two colours.',
    failed: 'THAT PICTURE WOULD NOT LOAD. THE FRAME STAYS EMPTY.',
  },
  csp: { 'img-src': ['https:'] },
  closed: 'THE FRAME CANNOT REACH PICTURES HERE.',
  create: () => new FrameRuntime(),
};
