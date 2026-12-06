/**
 * The TV, the second smart kind. It does not play the videos: it shows still
 * frames of them, the small previews YouTube keeps for every video, cycling
 * every few seconds with a code-drawn channel-change flicker, through the
 * tank's own picture pipeline. Each still is fetched once a session, so the
 * TV costs almost no data, and it makes no sound but a faint hiss while it
 * has nothing to show. Untuned, or where no still loads, it shows snow: that
 * is how it asks for something to show.
 *
 * The owner gives it one to four links to YouTube videos. Code reads each to a
 * video id of eleven safe characters, and the TV only ever asks for
 * https://i.ytimg.com/vi/<id>/<n>.jpg; no link the owner typed is fetched.
 */
import { radioStatic } from '../audio/engine';
import type { Channel } from '../audio/engine';
import { sound } from '../audio/sound';
import { PAPER } from '../render/raster';
import type { Raster } from '../render/raster';
import { PictureShow, drawSnow, loadPicture, pictureNow, tvSchedule } from './picture';
import type { FrameInfo, Parsed, SmartAdapter, SmartRuntime } from './types';

export interface ScreenSource {
  /** One to four YouTube video ids. */
  videos: string[];
}

export const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);
/** How many videos one TV cycles through. */
export const MAX_VIDEOS = 4;
const LIST_ONLY = 'THAT IS A PLAYLIST. GIVE A LINK TO ONE VIDEO.';
const NOT_VIDEO = 'THAT IS NOT A LINK TO A YOUTUBE VIDEO.';

/**
 * Reads one YouTube link to its video id: watch?v=, youtu.be/, shorts/,
 * embed/, live/ or v/. A link with a v= inside a playlist uses that video; a
 * playlist alone is refused. The host must be YouTube's own, and the id eleven
 * letters, digits, dashes or underscores; nothing else in the link is kept.
 */
export const parseYouTube = (text: string): Parsed<string> => {
  let t = text.trim();
  if (!t || t.length > 300 || /\s/.test(t)) return { ok: false, why: NOT_VIDEO };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(t)) t = `https://${t}`;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return { ok: false, why: NOT_VIDEO };
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || u.port || !HOSTS.has(u.hostname.toLowerCase())) return { ok: false, why: NOT_VIDEO };
  const parts = u.pathname.split('/').filter(Boolean);
  let id: string | null = null;
  if (u.hostname.toLowerCase().endsWith('youtu.be')) id = parts[0] ?? null;
  else if (parts[0] === 'watch') id = u.searchParams.get('v');
  else if (['shorts', 'embed', 'live', 'v'].includes(parts[0] ?? '')) id = parts[1] ?? null;
  else if (parts[0] === 'playlist') return { ok: false, why: LIST_ONLY };
  if (!id && u.searchParams.get('list')) return { ok: false, why: LIST_ONLY };
  if (!id || !VIDEO_ID.test(id)) return { ok: false, why: NOT_VIDEO };
  return { ok: true, source: id };
};

/** Reads what the owner typed, up to four links apart by spaces, commas or new lines, into the TV's videos. */
export const parseVideos = (text: string): Parsed<ScreenSource> => {
  const tokens = text.split(/[\s,]+/).filter(Boolean);
  if (!tokens.length) return { ok: false, why: 'GIVE A LINK TO A YOUTUBE VIDEO.' };
  if (tokens.length > MAX_VIDEOS) return { ok: false, why: `UP TO ${MAX_VIDEOS} VIDEOS, PLEASE.` };
  const videos: string[] = [];
  for (const tok of tokens) {
    const p = parseYouTube(tok);
    if (!p.ok) return p;
    if (!videos.includes(p.source)) videos.push(p.source);
  }
  return { ok: true, source: { videos } };
};

/** The stills of a video: three small frames from different points of it, and the larger preview every video has. */
export const stillsOf = (id: string): { frames: string[]; fallback: string } => ({
  frames: ['1', '2', '3'].map((n) => `https://i.ytimg.com/vi/${id}/${n}.jpg`),
  fallback: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
});

class ScreenRuntime implements SmartRuntime<ScreenSource> {
  state = 'snow';
  private source: ScreenSource | null = null;
  private on = true;
  private since = 0;
  private now = 0;
  private show = new PictureShow();
  private channel: Channel | null = null;
  private hiss: ReturnType<typeof radioStatic> | null = null;

  set(source: ScreenSource | null, on: boolean): void {
    if (JSON.stringify(source) !== JSON.stringify(this.source)) {
      this.source = source;
      this.since = this.now;
      for (const id of source?.videos ?? []) for (const u of [...stillsOf(id).frames, stillsOf(id).fallback]) void loadPicture(u);
    }
    this.on = on;
  }

  /** The stills that loaded, in order across the videos; a video whose frames did not load shows its larger preview. Null while any is still loading. */
  private stills(): { urls: string[]; loading: boolean } {
    const urls: string[] = [];
    let loading = false;
    for (const id of this.source?.videos ?? []) {
      const s = stillsOf(id);
      const got = s.frames.filter((u) => {
        const p = pictureNow(u);
        if (p === undefined) loading = true;
        return !!p;
      });
      if (got.length) urls.push(...got);
      else {
        const p = pictureNow(s.fallback);
        if (p === undefined) loading = true;
        else if (p) urls.push(s.fallback);
      }
    }
    return { urls, loading };
  }

  frame(f: FrameInfo): void {
    this.now = f.t;
    // A faint hiss while there is only snow, through the water like everything in the tank.
    const hissing = this.on && f.visible && f.soundLive && (this.state === 'snow' || this.state === 'flicker');
    const eng = sound.engine;
    if (hissing && eng) {
      if (!this.channel) this.channel = eng.channel(f.fx, f.z);
      if (!this.hiss) this.hiss = radioStatic(eng, this.channel.input, 0.35, false);
    } else this.quiet();
  }

  private quiet(): void {
    this.hiss?.stop();
    this.hiss = null;
    this.channel?.close();
    this.channel = null;
  }

  draw(r: Raster, f: FrameInfo): void {
    const rect = f.rect;
    if (!rect) return;
    if (!this.on) {
      // Switched off, the screen goes dark.
      this.show.none();
      for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) r.seti(x, y, PAPER);
      this.state = 'off';
      return;
    }
    const { urls, loading } = this.stills();
    // Snow while the stills load; the cycle starts at the first still once they all have.
    if (loading) this.since = f.t;
    if (!this.source || !urls.length || loading) {
      this.show.none();
      drawSnow(r, rect, Math.floor(f.t * 15));
      this.state = 'snow';
      return;
    }
    const at = tvSchedule(f.t - this.since, urls.length);
    if (at.flicker) {
      // The channel changes: a moment of snow rolling down the screen.
      this.show.none();
      drawSnow(r, rect, Math.floor(f.t * 30));
      this.state = 'flicker';
      return;
    }
    const pic = pictureNow(urls[at.index]);
    if (!pic) {
      this.show.none();
      drawSnow(r, rect, Math.floor(f.t * 15));
      this.state = 'snow';
      return;
    }
    this.show.draw(r, pic, rect, f.z, f.cssPerPixel, f.palette, f.dim, f.covered || !f.visible);
    this.state = this.show.path ?? 'snow';
  }

  /** Which still shows now, for checks. */
  get showing(): string | null {
    const { urls } = this.stills();
    if (!urls.length) return null;
    return urls[tvSchedule(this.now - this.since, urls.length).index];
  }

  get made(): number {
    return this.show.made;
  }

  stop(): void {
    this.quiet();
    this.show.remove();
    this.state = 'off';
  }
}

export const screen: SmartAdapter<ScreenSource> = {
  id: 'screen',
  label: 'TV',
  parse: parseVideos,
  restore: (raw) => {
    const v = (raw as { videos?: unknown })?.videos;
    if (!Array.isArray(v)) return null;
    const videos = v.filter((x): x is string => typeof x === 'string' && VIDEO_ID.test(x)).slice(0, MAX_VIDEOS);
    return videos.length ? { videos } : null;
  },
  describe: (s) => `${s.videos.length} VIDEO${s.videos.length === 1 ? '' : 'S'}`,
  test: async (s) => {
    for (const id of s.videos) {
      const st = stillsOf(id);
      for (const u of [st.frames[0], st.fallback]) if (await loadPicture(u)) return true;
    }
    return false;
  },
  sheet: {
    title: (name) => `What should the ${name.toLowerCase()} show?`,
    placeholder: 'Up to four YouTube video links',
    hint: 'The TV shows stills from the videos, fetched from YouTube (i.ytimg.com), never the videos themselves.',
    failed: 'NO STILL OF THAT VIDEO WOULD LOAD. THE TV STAYS ON SNOW.',
  },
  csp: { 'img-src': ['https://i.ytimg.com'] },
  closed: 'THE TV CANNOT REACH YOUTUBE HERE.',
  create: () => new ScreenRuntime(),
};
