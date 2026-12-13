import { describe, expect, it } from 'vitest';
import { SMART_IDS } from '../src/smart/ids';
import { SMART, adapterOf, cspNeeds } from '../src/smart/registry';
import { MAX_VIDEOS, parseVideos, parseYouTube, stillsOf } from '../src/smart/screen';
import { TANK_FM, cleanStationName, directoryHosts, parseStationLink, pickStations, radio } from '../src/smart/radio';
import { frame, parseImageLink } from '../src/smart/frame';
import { DitherCache, PictureShow, blitPicture, choosePath, ditherPicture, punchHole, screenCells, tvSchedule } from '../src/smart/picture';
import type { Picture } from '../src/smart/picture';
import { coveredByHud } from '../src/smart/host';
import { CLEAR, INK, PAPER, Raster } from '../src/render/raster';
import { MOODS, blitToImageData } from '../src/render/palette';
import { advance, createWorld } from '../src/world/world';
import { MUSIC_TASTE_UNJUDGED, recordListening, switchSmart, tuneSmart } from '../src/world/smart';
import { channelSum } from '../src/world/biology';
import { createApp } from '../server/app';
import { openDb } from '../server/db';
import type { WishItem } from '../src/world/types';

describe('the registry of smart kinds', () => {
  it('has one adapter for each id Claude may choose, each complete', () => {
    expect(Object.keys(SMART).sort()).toEqual([...SMART_IDS].sort());
    for (const id of SMART_IDS) {
      const a = SMART[id];
      expect(a.id).toBe(id);
      expect(a.closed).toMatch(/HERE/);
      expect(a.sheet.placeholder.length).toBeGreaterThan(0);
      expect(a.sheet.failed.length).toBeGreaterThan(0);
      expect(typeof a.create).toBe('function');
      expect(Object.keys(a.csp).length).toBeGreaterThan(0);
    }
  });

  it('knows nothing of a kind from a later build, which stays silent', () => {
    expect(adapterOf('hologram')).toBeNull();
    expect(adapterOf(7)).toBeNull();
    expect(adapterOf('radio')).toBe(radio);
  });

  it('asks a Content-Security-Policy for only what its kinds need: images and media over https, the directory for connect, no frames', () => {
    const csp = cspNeeds();
    expect(csp['connect-src']).toEqual(["'self'", 'https://*.api.radio-browser.info', 'https://all.api.radio-browser.info']);
    expect(csp['media-src']).toEqual(['https:']);
    expect(csp['img-src']).toEqual(['https:', 'https://i.ytimg.com']);
    expect(csp['frame-src']).toBeUndefined();
    for (const list of Object.values(csp)) for (const v of list) expect(v).not.toMatch(/^\*$|unsafe|data:|blob:|http:/);
  });
});

describe('YouTube links for the TV', () => {
  const ID = 'dQw4w9WgXcQ';

  it('reads every usual form of a video link to its id', () => {
    for (const link of [
      `https://www.youtube.com/watch?v=${ID}`,
      `https://youtube.com/watch?v=${ID}&t=42s`,
      `https://m.youtube.com/watch?v=${ID}`,
      `https://music.youtube.com/watch?v=${ID}`,
      `https://youtu.be/${ID}`,
      `https://youtu.be/${ID}?si=abc`,
      `https://www.youtube.com/shorts/${ID}`,
      `https://www.youtube.com/embed/${ID}`,
      `https://www.youtube-nocookie.com/embed/${ID}`,
      `https://www.youtube.com/live/${ID}`,
      `www.youtube.com/watch?v=${ID}`,
      `youtu.be/${ID}`,
      `https://www.youtube.com/watch?v=${ID}&list=PL1234567890`,
    ])
      expect(parseYouTube(link)).toEqual({ ok: true, source: ID });
  });

  it('refuses a playlist alone and asks for one video', () => {
    for (const link of ['https://www.youtube.com/playlist?list=PL1234567890', 'https://www.youtube.com/watch?list=PL1234567890']) {
      const p = parseYouTube(link);
      expect(p.ok).toBe(false);
      if (!p.ok) expect(p.why).toMatch(/PLAYLIST.*ONE VIDEO/);
    }
  });

  it('refuses other hosts, other schemes and ids that are not eleven safe characters', () => {
    for (const link of [
      `https://youtube.com.evil.example/watch?v=${ID}`,
      `https://evil.example/youtube.com/watch?v=${ID}`,
      `https://www.youtube.com@evil.example/watch?v=${ID}`,
      `https://user:pw@www.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com:8443/watch?v=${ID}`,
      `javascript:alert(1)//youtu.be/${ID}`,
      `data:text/html,youtu.be/${ID}`,
      `ftp://youtu.be/${ID}`,
      `//evil.example/watch?v=${ID}`,
      'https://www.youtube.com/watch?v=dQw4w9WgXc"',
      `https://www.youtube.com/watch?v=dQw4w9WgXcQ"onerror=alert(1)`,
      'https://www.youtube.com/watch?v=dQw4w9WgX%2F',
      'https://youtu.be/../../evil.example',
      'https://youtu.be/dQw4w9WgXcQ/../x',
      `https://www.youtube.com/watch?v=${ID}<script>`,
      'https://www.youtube.com/watch?v=short',
      `https://www.youtube.com/channel/${ID}`,
      '',
      'not a link',
    ])
      expect(parseYouTube(link).ok).toBe(false);
  });

  it('takes one to four videos, and builds still links only from the ids', () => {
    const many = Array.from({ length: 4 }, (_, i) => `https://youtu.be/${ID.slice(0, 10)}${i}`);
    expect(parseVideos(many.join(', '))).toEqual({ ok: true, source: { videos: many.map((l) => l.slice(-11)) } });
    expect(parseVideos([...many, `https://youtu.be/${ID}`].join(' ')).ok).toBe(false);
    expect(MAX_VIDEOS).toBe(4);
    expect(parseVideos(`https://youtu.be/${ID} https://youtu.be/${ID}`)).toEqual({ ok: true, source: { videos: [ID] } });
    expect(parseVideos(`https://youtu.be/${ID} https://evil.example/x.jpg`).ok).toBe(false);
    const st = stillsOf(ID);
    expect(st.frames).toEqual([1, 2, 3].map((n) => `https://i.ytimg.com/vi/${ID}/${n}.jpg`));
    expect(st.fallback).toBe(`https://i.ytimg.com/vi/${ID}/hqdefault.jpg`);
  });

  it('reads back from a save only ids that are safe', () => {
    const tv = SMART.screen;
    expect(tv.restore({ videos: [ID, 'bad"id', 'x'] })).toEqual({ videos: [ID] });
    expect(tv.restore({ videos: ['javascript:alert(1)'] })).toBeNull();
    expect(tv.restore('youtu.be/x')).toBeNull();
  });
});

describe('station links for the radio', () => {
  it('accepts https only', () => {
    expect(parseStationLink('https://stream.example.org/live.mp3')).toEqual({ ok: true, source: 'https://stream.example.org/live.mp3' });
    for (const bad of [
      'http://stream.example.org/live.mp3',
      'javascript:alert(1)',
      'data:audio/mp3;base64,AAAA',
      'file:///etc/passwd',
      'blob:https://example.org/1234',
      'ftp://example.org/a.mp3',
      'https://user:pw@example.org/live',
      'https://example.org/a b',
      'stream.example.org/live.mp3',
      '',
    ])
      expect(parseStationLink(bad).ok).toBe(false);
  });

  it('keeps from the directory only https streams an <audio> can play, that last worked, each once', () => {
    const list = [
      { name: 'Good FM', url_resolved: 'https://a.example/stream', codec: 'MP3', hls: 0, lastcheckok: 1 },
      { name: 'Good FM again', url_resolved: 'https://a.example/stream', codec: 'MP3', hls: 0, lastcheckok: 1 },
      { name: 'Plain http', url_resolved: 'http://b.example/stream', codec: 'MP3', hls: 0, lastcheckok: 1 },
      { name: 'Segments', url_resolved: 'https://c.example/x.m3u8', codec: 'AAC', hls: 1, lastcheckok: 1 },
      { name: 'Broken', url_resolved: 'https://d.example/x', codec: 'AAC', hls: 0, lastcheckok: 0 },
      { name: 'Odd codec', url_resolved: 'https://e.example/x', codec: 'WMA', hls: 0, lastcheckok: 1 },
      { name: '  Jazz \nNight  ', url: 'https://f.example/x', codec: 'AAC+', hls: 0, lastcheckok: 1 },
      { name: 'Bad link', url_resolved: 'javascript:alert(1)', codec: 'MP3' },
      'nonsense',
    ];
    expect(pickStations(list)).toEqual([
      { name: 'Good FM', url: 'https://a.example/stream' },
      { name: 'Jazz Night', url: 'https://f.example/x' },
    ]);
    expect(pickStations({ not: 'a list' })).toEqual([]);
    expect(cleanStationName('a'.repeat(100))).toHaveLength(60);
  });

  it("asks only the directory's own servers", () => {
    expect(directoryHosts([{ name: 'de1.api.radio-browser.info' }, { name: 'evil.example' }, { name: 'x.api.radio-browser.info.evil.example' }, {}])).toEqual(['de1.api.radio-browser.info']);
  });

  it('reads back from a save a station that still parses, and Tank FM', () => {
    expect(radio.restore({ kind: 'stream', url: 'https://a.example/s', name: 'A' })).toEqual({ kind: 'stream', url: 'https://a.example/s', name: 'A' });
    expect(radio.restore({ kind: 'stream', url: 'http://a.example/s', name: 'A' })).toBeNull();
    expect(radio.restore({ kind: 'builtin', id: 'tank-fm' })).toEqual(TANK_FM);
    expect(radio.restore({ kind: 'builtin', id: 'other' })).toBeNull();
  });
});

describe('picture links for the frame', () => {
  it('accepts an https image link and nothing else', () => {
    expect(parseImageLink('https://example.org/cat.JPG?size=2')).toEqual({ ok: true, source: { url: 'https://example.org/cat.JPG?size=2' } });
    for (const ok of ['a.jpeg', 'a.png', 'a.gif', 'a.webp', 'a.avif']) expect(parseImageLink(`https://example.org/${ok}`).ok).toBe(true);
    for (const bad of [
      'http://example.org/cat.jpg',
      'https://example.org/cat.svg',
      'https://example.org/cat.html',
      'https://example.org/cat.jpg.exe',
      'javascript:alert(1)//.png',
      'data:image/png;base64,AAAA',
      'https://u:p@example.org/a.png',
      'https://example.org/a".png',
    ])
      expect(parseImageLink(bad).ok).toBe(false);
    expect(frame.restore({ url: 'http://example.org/a.png' })).toBeNull();
  });

  it('takes a pasted link as the owner meant it', () => {
    const u = 'https://upload.wikimedia.org/wikipedia/commons/thumb/6/6a/Mona_Lisa.jpg/250px-Mona_Lisa.jpg.webp';
    for (const pasted of [u, `${u}\u200b`, `\u200e${u}`, `<${u}>`, `"${u}"`, `\u201c${u}\u201d`, `${u}.`, ` ${u} `, u.replace('https://', '')])
      expect(parseImageLink(pasted)).toEqual({ ok: true, source: { url: u } });
  });

  it('leaves a picture host that names no file ending to the loading', () => {
    expect(parseImageLink('https://images.example.com/photo-123?w=800&fm=jpg').ok).toBe(true);
    expect(parseImageLink('https://example.org/pictures/42').ok).toBe(true);
  });
});

describe('the picture pipeline', () => {
  const TV = ['.##########.', '#..........#', '#.#.#.#.#..#', '#..#.#.#.#.#', '#.#.#.#.#..#', '#..........#', '.##########.', '....#..#....', '...######...'];
  const TV2 = ['.##########.', '#..........#', '#.########.#', '#..........#', '#.########.#', '#..........#', '.##########.', '....#..#....', '...######...'];

  it("finds a screen inside a drawing's outline", () => {
    expect(screenCells(TV, TV2)).toEqual({ x: 1, y: 1, w: 10, h: 5 });
    const frameRows = ['.##########.', '############', '##........##', '##........##', '##........##', '############', '.##########.'];
    expect(screenCells(frameRows)).toEqual({ x: 2, y: 2, w: 8, h: 3 });
    // A drawing with nothing enclosed shows on its inside, a cell in from its edges.
    expect(screenCells(['####', '####', '####'])).toEqual({ x: 1, y: 1, w: 2, h: 1 });
  });

  it('cycles the stills every few seconds, with a short flicker at each change, and loops', () => {
    expect(tvSchedule(0.1, 3)).toEqual({ index: 0, flicker: true });
    expect(tvSchedule(1, 3)).toEqual({ index: 0, flicker: false });
    expect(tvSchedule(7.1, 3)).toEqual({ index: 1, flicker: true });
    expect(tvSchedule(8, 3)).toEqual({ index: 1, flicker: false });
    expect(tvSchedule(14.5, 3).index).toBe(2);
    expect(tvSchedule(21.5, 3).index).toBe(0);
    // One still never flickers; none shows nothing.
    expect(tvSchedule(7.1, 1)).toEqual({ index: 0, flicker: false });
    expect(tvSchedule(3, 0).index).toBe(-1);
  });

  const gradient = (w: number, h: number) => Float32Array.from({ length: w * h }, (_, i) => (i % w) / (w - 1));

  it('dithers a readable picture into ink and paper, lighter where the picture is light, thinner at the back', () => {
    const px = ditherPicture(gradient(64, 16), 64, 16, 16, 8, 0, 0, 0, 0);
    const inkIn = (x0: number, x1: number, p: Uint8Array) => {
      let n = 0;
      for (let y = 0; y < 8; y++) for (let x = x0; x < x1; x++) if (p[y * 16 + x] === INK) n++;
      return n;
    };
    expect(inkIn(12, 16, px)).toBeGreaterThan(inkIn(0, 4, px));
    const back = ditherPicture(gradient(64, 16), 64, 16, 16, 8, 0, 0, 6, 0);
    expect(inkIn(0, 16, back)).toBeLessThan(inkIn(0, 16, px));
    const night = ditherPicture(gradient(64, 16), 64, 16, 16, 8, 0, 0, 0, 1);
    expect(inkIn(0, 16, night)).toBeLessThan(inkIn(0, 16, px));
  });

  it('dithers again only when the image, the size, the place on the grid or the light changes', () => {
    const c = new DitherCache();
    const lum = gradient(32, 32);
    const rect = { x: 10, y: 20, w: 12, h: 8 };
    c.get('a', lum, 32, 32, rect, 6, 0);
    c.get('a', lum, 32, 32, rect, 6, 0);
    c.get('a', lum, 32, 32, { ...rect, x: 14 }, 6, 0.02);
    expect(c.made).toBe(1);
    c.get('a', lum, 32, 32, { ...rect, w: 14 }, 6, 0);
    expect(c.made).toBe(2);
    c.get('b', lum, 32, 32, { ...rect, w: 14 }, 6, 0);
    expect(c.made).toBe(3);
    c.get('b', lum, 32, 32, { ...rect, w: 14 }, 6, 0.8);
    expect(c.made).toBe(4);
    c.get('b', lum, 32, 32, { ...rect, w: 14, x: 11 }, 6, 0.8);
    expect(c.made).toBe(5);
  });

  const fakeHole = () => {
    const calls: string[] = [];
    return { calls, hole: { show: () => calls.push('show'), hide: () => calls.push('hide'), remove: () => calls.push('remove') } };
  };

  it("takes a readable picture into the tank's own pixels, and shows an unreadable one through a hole behind the canvas", () => {
    const readable: Picture = { url: 'r', w: 16, h: 16, lum: gradient(16, 16), img: null };
    const unreadable: Picture = { url: 'u', w: 16, h: 16, lum: null, img: {} as HTMLImageElement };
    expect(choosePath(readable)).toBe('raster');
    expect(choosePath(unreadable)).toBe('hole');
    const rect = { x: 4, y: 4, w: 8, h: 6 };
    const r = new Raster(20, 20);
    r.clear(PAPER);
    const a = fakeHole();
    const show = new PictureShow(a.hole);
    show.draw(r, readable, rect, 1, 3, MOODS.day, 0, false);
    expect(show.path).toBe('raster');
    expect(a.calls).toEqual(['hide']);
    for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) expect(r.get(x, y)).not.toBe(CLEAR);
    const b = fakeHole();
    const show2 = new PictureShow(b.hole);
    show2.draw(r, unreadable, rect, 1, 3, MOODS.day, 0, false);
    expect(show2.path).toBe('hole');
    expect(b.calls).toEqual(['show']);
    let clear = 0;
    for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) if (r.get(x, y) === CLEAR) clear++;
    // Most of the hole is clear; a light haze stays, as if seen through the water.
    expect(clear).toBeGreaterThan(rect.w * rect.h * 0.7);
    expect(clear).toBeLessThan(rect.w * rect.h);
    // The HUD over the whole screen hides the hole.
    const c = fakeHole();
    new PictureShow(c.hole).draw(r, unreadable, rect, 1, 3, MOODS.day, 0, true);
    expect(c.calls).toEqual(['hide']);
  });

  it('leaves the hole transparent where nothing is in front, and opaque where the fish is drawn after it', () => {
    const r = new Raster(24, 16);
    r.clear(PAPER);
    const rect = { x: 2, y: 2, w: 20, h: 12 };
    punchHole(r, rect, 0);
    // The fish passes in front: drawn after the hole, its pixels cover it.
    for (let x = 6; x < 12; x++) for (let y = 6; y < 9; y++) r.seti(x, y, x === 6 || y === 6 ? INK : PAPER);
    const img = { data: new Uint8ClampedArray(24 * 16 * 4), width: 24, height: 16 } as unknown as ImageData;
    blitToImageData(r, img, MOODS.day);
    const alpha = (x: number, y: number) => img.data[(y * 24 + x) * 4 + 3];
    expect(alpha(15, 4)).toBe(0);
    expect(alpha(3, 12)).toBe(0);
    expect(alpha(8, 7)).toBe(255);
    expect(alpha(6, 6)).toBe(255);
    // Outside the hole the tank is opaque as ever.
    expect(alpha(0, 0)).toBe(255);
    // A picture copied into the tank's pixels is opaque throughout.
    const px = new Uint8Array(rect.w * rect.h).fill(INK);
    blitPicture(r, rect, px);
    blitToImageData(r, img, MOODS.day);
    expect(alpha(15, 4)).toBe(255);
  });

  it('tells when the HUD covers a whole screen', () => {
    const ui = new Raster(40, 40);
    const rect = { x: 10, y: 10, w: 9, h: 6 };
    expect(coveredByHud(ui, rect, 3, 3)).toBe(false);
    for (let y = 5; y < 20; y++) for (let x = 5; x < 25; x++) ui.seti(x, y, PAPER);
    expect(coveredByHud(ui, rect, 3, 3)).toBe(true);
    ui.seti(12, 12, CLEAR);
    expect(coveredByHud(ui, rect, 3, 3)).toBe(false);
  });
});

describe('smart things in the world', () => {
  const START = Date.UTC(2026, 0, 1, 10);
  const world = () => {
    const s = createWorld(7, START, 0);
    s.egg!.progress = 1;
    advance(s, 60, { ownerPresent: true });
    const item: WishItem = { id: 500, kind: 'thing', name: 'RADIO', sprite: ['##', '##'], price: 3, asked: 'a radio', t: 0, source: 'claude', smart: { kind: 'radio' } };
    s.wishes.push(item);
    return s;
  };

  it('keeps the source a radio was tuned to and whether it is switched off, in the save', () => {
    const s = world();
    expect(tuneSmart(s, 500, { kind: 'stream', url: 'https://a.example/s', name: 'A' })).toBe(true);
    expect(s.wishes[0].smart).toEqual({ kind: 'radio', source: { kind: 'stream', url: 'https://a.example/s', name: 'A' } });
    switchSmart(s, 500, false);
    expect(s.wishes[0].smart!.off).toBe(true);
    switchSmart(s, 500, true);
    expect(s.wishes[0].smart!.off).toBeUndefined();
    expect(s.wishes[0].smart!.source).toBeDefined();
    // The world's record names the thing, never the station.
    expect(JSON.stringify(s.careLog)).not.toContain('a.example');
    expect(tuneSmart(s, 999, {})).toBe(false);
  });

  it('counts minutes of radio toward the music channel at half, until taste is judged', () => {
    const s = world();
    const before = channelSum(s.ledger, 'music');
    recordListening(s, 600);
    expect(MUSIC_TASTE_UNJUDGED).toBe(0.5);
    expect(channelSum(s.ledger, 'music') - before).toBeCloseTo(5, 5);
  });
});

describe("the site's Content-Security-Policy", () => {
  it('is not set today, so the smart kinds need nothing changed; cspNeeds() lists what a policy must allow if one is added', async () => {
    const app = createApp({
      db: openDb(':memory:'),
      config: { baseUrl: 'https://tank.test', secret: 's', testers: [] },
      mailer: { send: async () => {} },
      fetch: (async () => new Response('{}')) as typeof fetch,
      pages: { html: (name) => `<html>${name}</html>` },
    });
    for (const path of ['/', '/passkey', '/tank']) {
      const res = await app.request(path);
      expect(res.headers.get('content-security-policy')).toBeNull();
    }
  });
});
