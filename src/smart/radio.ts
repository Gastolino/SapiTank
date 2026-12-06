/**
 * The radio, the first smart kind. Untuned, it plays static with crackle and
 * drifting tuning whistles: that is how it asks for a station, since the fish
 * never talks. Tuned, it plays the station through the underwater bus at the
 * radio's place in the tank, never unmuffled, and never through a server of
 * ours: the browser fetches the stream straight from the station.
 *
 * A station is accepted only if it tunes: its link is https, and it loads in
 * an <audio crossOrigin="anonymous">, which is what lets its sound be routed
 * through the bus. Search asks the free radio-browser.info directory directly
 * from the browser, sending only the words the owner typed.
 */
import { radioStatic, tankFm } from '../audio/engine';
import type { AudioEngine, Channel } from '../audio/engine';
import { sound } from '../audio/sound';
import type { FrameInfo, Parsed, SmartAdapter, SmartRuntime } from './types';

export type RadioSource = { kind: 'stream'; url: string; name: string } | { kind: 'builtin'; id: 'tank-fm'; name: string };

/** Tank FM, the radio's own station: music composed in code, which plays anywhere, even where no station can be reached. */
export const TANK_FM: RadioSource = { kind: 'builtin', id: 'tank-fm', name: 'TANK FM' };

/** A station's name as the sheet shows it: printable, on one line, short. */
export const cleanStationName = (raw: unknown): string =>
  typeof raw === 'string'
    ? raw
        .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60)
    : '';

/**
 * A station link: https only, with a host and no user name or password in it,
 * and no longer than a link need be. Anything else is refused: http (it could
 * not be routed through the bus from an https page), javascript:, data:,
 * file:, blob: and the rest.
 */
export const parseStationLink = (text: string): Parsed<string> => {
  const t = text.trim();
  if (!t) return { ok: false, why: 'TYPE A STATION LINK OR SOME WORDS TO SEARCH FOR.' };
  if (t.length > 500 || /[\s"'<>\\`{}|^]/.test(t)) return { ok: false, why: 'THAT IS NOT A STATION LINK.' };
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return { ok: false, why: 'THAT IS NOT A STATION LINK.' };
  }
  if (u.protocol !== 'https:') return { ok: false, why: 'ONLY HTTPS STATIONS CAN TUNE IN.' };
  if (u.username || u.password || !u.hostname) return { ok: false, why: 'THAT IS NOT A STATION LINK.' };
  return { ok: true, source: u.href };
};

/** What a station from the directory looks like, in the fields the radio reads. */
interface DirectoryStation {
  name?: unknown;
  url?: unknown;
  url_resolved?: unknown;
  codec?: unknown;
  hls?: unknown;
  lastcheckok?: unknown;
}

const CODECS = new Set(['MP3', 'AAC', 'AAC+', 'OGG', 'OPUS']);

/**
 * The stations from a directory answer that might tune: an https stream in a
 * codec an <audio> plays, not a playlist of segments, that the directory last
 * found working; each once, with a name.
 */
export const pickStations = (list: unknown, max = 10): { name: string; url: string }[] => {
  if (!Array.isArray(list)) return [];
  const out: { name: string; url: string }[] = [];
  const seen = new Set<string>();
  for (const raw of list as DirectoryStation[]) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.hls === 1 || raw.hls === true || raw.lastcheckok === 0) continue;
    const codec = typeof raw.codec === 'string' ? raw.codec.toUpperCase() : '';
    if (codec && !CODECS.has(codec)) continue;
    const link = typeof raw.url_resolved === 'string' && raw.url_resolved ? raw.url_resolved : raw.url;
    const p = typeof link === 'string' ? parseStationLink(link) : null;
    const name = cleanStationName(raw.name);
    if (!p?.ok || !name || seen.has(p.source)) continue;
    seen.add(p.source);
    out.push({ name, url: p.source });
    if (out.length >= max) break;
  }
  return out;
};

/** The directory's API hosts, as its documentation asks clients to find them: from its own list, never a host outside it. */
export const directoryHosts = (list: unknown): string[] => {
  if (!Array.isArray(list)) return [];
  const names = new Set<string>();
  for (const s of list) {
    const n = (s as { name?: unknown })?.name;
    if (typeof n === 'string' && /^[a-z0-9-]+\.api\.radio-browser\.info$/.test(n)) names.add(n);
  }
  return [...names];
};

export const DIRECTORY = 'https://all.api.radio-browser.info';

/** Whether a station tunes: it loads in an <audio crossOrigin="anonymous"> before the time runs out. Nothing is heard meanwhile. */
export const tunes = (url: string, signal?: AbortSignal, ms = 9000): Promise<boolean> =>
  new Promise((resolve) => {
    const a = new Audio();
    a.crossOrigin = 'anonymous';
    a.muted = true;
    a.preload = 'auto';
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      a.removeAttribute('src');
      a.load();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), ms);
    a.addEventListener('canplay', () => finish(true));
    a.addEventListener('error', () => finish(false));
    signal?.addEventListener('abort', () => finish(false), { once: true });
    a.src = url;
    a.load();
  });

/** Searches the directory for stations by name, and offers only those that tune. Throws if the directory cannot be reached at all. */
export const searchStations = async (words: string, signal: AbortSignal, f: typeof fetch = (...a) => fetch(...a)): Promise<{ label: string; source: RadioSource }[]> => {
  let hosts: string[] = [];
  try {
    const r = await f(`${DIRECTORY}/json/servers`, { signal });
    if (r.ok) hosts = directoryHosts(await r.json());
  } catch (e) {
    if (signal.aborted) throw e;
  }
  // Any of the directory's servers will do; spread the load by starting at a random one.
  hosts = hosts.sort(() => Math.random() - 0.5).slice(0, 3);
  if (!hosts.length) hosts = ['all.api.radio-browser.info'];
  const q = new URLSearchParams({ name: words.trim().slice(0, 80), limit: '30', hidebroken: 'true', order: 'clickcount', reverse: 'true' });
  let found: { name: string; url: string }[] | null = null;
  let lastError: unknown = null;
  for (const host of hosts) {
    try {
      const r = await f(`https://${host}/json/stations/search?${q}`, { signal });
      if (!r.ok) continue;
      found = pickStations(await r.json());
      break;
    } catch (e) {
      lastError = e;
      if (signal.aborted) throw e;
    }
  }
  if (!found) throw lastError ?? new Error('unreachable');
  // Check the candidates a few at a time; only stations that tune are offered.
  const ok: { label: string; source: RadioSource }[] = [];
  for (let i = 0; i < found.length && ok.length < 6 && !signal.aborted; i += 3) {
    const batch = found.slice(i, i + 3);
    const res = await Promise.all(batch.map((s) => tunes(s.url, signal, 7000)));
    batch.forEach((s, k) => {
      if (res[k]) ok.push({ label: s.name, source: { kind: 'stream', url: s.url, name: s.name } });
    });
  }
  return ok;
};

class RadioRuntime implements SmartRuntime<RadioSource> {
  state = 'off';
  private source: RadioSource | null = null;
  private on = true;
  private channel: Channel | null = null;
  private stat: ReturnType<typeof radioStatic> | null = null;
  private fm: ReturnType<typeof tankFm> | null = null;
  private stream: { audio: HTMLAudioElement; node: AudioNode; chain: AudioNode[]; playing: boolean } | null = null;
  /** The station stopped working; the radio falls back to static until it is retuned or switched on again. */
  private broken = false;
  private heard = 0;
  private nextWhistle = 0;

  set(source: RadioSource | null, on: boolean): void {
    const same = JSON.stringify(source) === JSON.stringify(this.source) && on === this.on;
    if (same) return;
    this.teardown();
    this.source = source;
    this.on = on;
    this.broken = false;
  }

  frame(f: FrameInfo): void {
    const eng = sound.engine;
    if (!this.on || !f.visible || !f.soundLive || !eng) {
      // Off, hidden or silent: nothing plays and nothing keeps downloading.
      this.teardown();
      this.state = this.on ? 'silent' : 'off';
      return;
    }
    if (!this.channel) this.channel = eng.channel(f.fx, f.z);
    else this.channel.place(f.fx, f.z);
    const src = this.source;
    if (!src || this.broken) {
      this.stopMusic();
      if (!this.stat) this.stat = radioStatic(eng, this.channel.input, 1);
      if (f.t >= this.nextWhistle) {
        this.nextWhistle = f.t + 1 + Math.random() * 2.5;
        this.stat.step(Math.random);
      }
      this.state = 'static';
      return;
    }
    this.stat?.stop();
    this.stat = null;
    if (src.kind === 'builtin') {
      if (!this.fm) this.fm = tankFm(eng, this.channel.input, 7);
      this.fm.step();
      this.heard += f.dt;
      this.state = 'playing';
      return;
    }
    if (!this.stream) this.startStream(eng, src.url);
    if (this.stream?.playing) {
      this.heard += f.dt;
      this.state = 'playing';
    } else this.state = 'tuning';
  }

  /** Plays the station through the bus: its element's sound goes only into the graph, through a small speaker's band. */
  private startStream(eng: AudioEngine, url: string): void {
    const ctx = eng.ctx as AudioContext;
    if (!ctx.createMediaElementSource || !this.channel) return;
    const audio = new Audio();
    audio.crossOrigin = 'anonymous';
    audio.preload = 'none';
    let node: MediaElementAudioSourceNode;
    try {
      node = ctx.createMediaElementSource(audio);
    } catch {
      this.broken = true;
      return;
    }
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 220;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3800;
    const g = ctx.createGain();
    g.gain.value = 0.55;
    node.connect(hp).connect(lp).connect(g).connect(this.channel.input);
    const st = { audio, node, chain: [hp, lp, g], playing: false };
    this.stream = st;
    audio.addEventListener('playing', () => (st.playing = true));
    audio.addEventListener('error', () => {
      if (this.stream !== st) return;
      this.broken = true;
      this.stopMusic();
    });
    audio.src = url;
    audio.play().catch(() => {
      if (this.stream !== st) return;
      this.broken = true;
      this.stopMusic();
    });
  }

  private stopMusic(): void {
    this.fm?.stop();
    this.fm = null;
    const st = this.stream;
    if (st) {
      this.stream = null;
      st.audio.pause();
      st.audio.removeAttribute('src');
      st.audio.load();
      st.node.disconnect();
      for (const n of st.chain) n.disconnect();
    }
  }

  private teardown(): void {
    this.stopMusic();
    this.stat?.stop();
    this.stat = null;
    this.channel?.close();
    this.channel = null;
  }

  listened(): number {
    const h = this.heard;
    this.heard = 0;
    return h;
  }

  stop(): void {
    this.teardown();
    this.state = 'off';
  }
}

export const radio: SmartAdapter<RadioSource> = {
  id: 'radio',
  label: 'RADIO',
  parse: (text) => {
    const p = parseStationLink(text);
    if (!p.ok) return p;
    return { ok: true, source: { kind: 'stream', url: p.source, name: cleanStationName(new URL(p.source).hostname.toUpperCase()) } };
  },
  restore: (raw) => {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as { kind?: unknown; url?: unknown; name?: unknown; id?: unknown };
    if (o.kind === 'builtin' && o.id === 'tank-fm') return TANK_FM;
    if (o.kind !== 'stream' || typeof o.url !== 'string') return null;
    const p = parseStationLink(o.url);
    return p.ok ? { kind: 'stream', url: p.source, name: cleanStationName(o.name) || 'A STATION' } : null;
  },
  describe: (s) => s.name.toUpperCase(),
  test: async (s, signal) => (s.kind === 'builtin' ? true : tunes(s.url, signal)),
  sheet: {
    title: (name) => `Tune the ${name.toLowerCase()}`,
    placeholder: 'A station link (https), or words to search for',
    hint: 'Search sends only the words you type to radio-browser.info. A station plays only if it tunes.',
    search: (words, signal) => searchStations(words, signal),
    builtin: [{ label: 'Tank FM (made here)', source: TANK_FM }],
    failed: 'THAT STATION WOULD NOT TUNE. THE RADIO STAYS ON STATIC.',
  },
  csp: { 'connect-src': [DIRECTORY, 'https://*.api.radio-browser.info'], 'media-src': ['https:'] },
  closed: 'THE RADIO CANNOT REACH STATIONS HERE. TANK FM, MADE IN THE TANK, STILL PLAYS.',
  create: () => new RadioRuntime(),
};
