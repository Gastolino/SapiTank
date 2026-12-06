import { describe, expect, it } from 'vitest';
import { Director, RateLimiter, VoicePool, VOICE_CAP, knockGain, swooshOf } from '../src/audio/director';
import type { FishObs, Observation, ThingObs } from '../src/audio/director';
import { PRESET_PARAMS, SOUND_PRESETS, keywordSound, presetParams, validSound } from '../src/audio/presets';
import { DEFAULT_MIX, LEVEL_STEPS, SOUND_KEY, SOUND_MIX_KEY, levelWord, parseMix, readMix, readSoundSetting, writeMix, writeSoundSetting } from '../src/audio/settings';
import { CUE_GROUP, CUE_INFO, SOUND_GROUPS } from '../src/audio/director';
import { musicBoxTune } from '../src/audio/synth';
import { Hud } from '../src/ui/hud';
import { SoundSystem } from '../src/audio/sound';

/** A steady generator, so the director's sampling is the same on every run. */
const steady = (seq: number[]) => {
  let i = 0;
  return () => seq[i++ % seq.length];
};

const quiet = (t: number, over: Partial<Observation> = {}): Observation => ({
  t,
  fish: null,
  bubbles: [],
  surfaced: [],
  knocks: [],
  flakes: [],
  bites: 0,
  care: [],
  gameOver: false,
  things: [],
  tank: true,
  ...over,
});

const fish = (over: Partial<FishObs> = {}): FishObs => ({
  fx: 0.5,
  z: 0,
  speed: 20,
  cruise: 20,
  length: 40,
  tailAmp: 0.4,
  tailPhase: Math.PI / 2,
  still: false,
  dashing: false,
  airborne: false,
  ...over,
});

describe('the voice pool', () => {
  it('lets in no more than its cap, and a new voice takes the place of the least important, oldest first', () => {
    const pool = new VoicePool(VOICE_CAP);
    for (let i = 0; i < VOICE_CAP; i++) expect(pool.admit(i * 0.001, 10, i < 4 ? 1 : 5).ok).toBe(true);
    expect(pool.size).toBe(VOICE_CAP);
    // Full: a voice of priority 3 replaces the oldest of priority 1.
    const r = pool.admit(0.1, 10, 3);
    expect(r.ok && r.steal).toBe(1);
    expect(pool.size).toBe(VOICE_CAP);
    // A voice less important than everything left is refused once the low ones are gone.
    for (let i = 0; i < 3; i++) pool.admit(0.2, 10, 3);
    expect(pool.admit(0.3, 10, 0).ok).toBe(false);
  });

  it('frees voices that have ended', () => {
    const pool = new VoicePool(2);
    pool.admit(0, 0.5, 1);
    pool.admit(0, 0.5, 1);
    expect(pool.admit(0.2, 0.5, 0).ok).toBe(false);
    expect(pool.admit(0.6, 0.5, 0)).toMatchObject({ ok: true, steal: null });
  });
});

describe('the sound API for games', () => {
  it('plays only known names, and nothing while sound has not started', () => {
    const sys = new SoundSystem(() => 0.5);
    expect(sys.enabled).toBe(true);
    expect(sys.live).toBe(false);
    expect(sys.play('bell', { x: 40, z: 1, strength: 1 })).toBe(false);
    expect(sys.play('trumpet')).toBe(false);
    expect(sys.channel(0.5, 0)).toBeNull();
  });

  it("limits a game's sounds on their own, more generously than a thing's", () => {
    const d = new Director(() => 0.5);
    let game = 0;
    let thing = 0;
    for (let i = 0; i < 20; i++) {
      if (d.cue('bell', i * 0.1, 0.5, 'front', 1, {}, 0, 'api:bell')) game++;
      if (d.cue('bell', i * 0.1, 0.5, 'front', 1, {}, 0, 'bell:9')) thing++;
    }
    expect(game).toBeGreaterThan(10);
    expect(thing).toBeLessThanOrEqual(3);
  });
});

describe('rate limits', () => {
  it('allow a burst, then only the steady rate', () => {
    const lim = new RateLimiter({ bubble: { rate: 5, burst: 3 } });
    const allowed = Array.from({ length: 10 }, () => lim.allow('bubble', 0)).filter(Boolean).length;
    expect(allowed).toBe(3);
    let later = 0;
    for (let i = 1; i <= 100; i++) if (lim.allow('bubble', i * 0.01)) later++;
    // One second at five a second.
    expect(later).toBeGreaterThanOrEqual(4);
    expect(later).toBeLessThanOrEqual(6);
  });

  it('keep each thing in the tank to its own limit', () => {
    const lim = new RateLimiter({ bell: { rate: 0.5, burst: 1 } });
    expect(lim.allow('bell:1', 0)).toBe(true);
    expect(lim.allow('bell:1', 0.1)).toBe(false);
    expect(lim.allow('bell:2', 0.1)).toBe(true);
  });
});

describe('what makes which sound', () => {
  it('samples the air stone bubbles rather than voicing every one, within the rate limit', () => {
    const d = new Director(steady([0.1, 0.5, 0.9, 0.3]));
    let voiced = 0;
    let spawned = 0;
    for (let f = 0; f < 600; f++) {
      const t = f / 60;
      const bubbles = f % 8 === 0 ? [{ fx: 0.88, r: f % 3, z: 0.5 }] : [];
      spawned += bubbles.length;
      voiced += d.frame(quiet(t, { bubbles })).cues.filter((c) => c.name === 'bubble').length;
    }
    expect(voiced).toBeGreaterThan(0);
    expect(voiced).toBeLessThan(spawned);
    // Never more than the limit allows over ten seconds.
    expect(voiced).toBeLessThanOrEqual(5 * 10 + 3);
  });

  it('makes a smaller bubble sound higher: its size number is smaller', () => {
    const d = new Director(() => 0);
    const small = d.frame(quiet(0, { bubbles: [{ fx: 0.5, r: 0, z: 0 }] })).cues[0];
    const big = d.frame(quiet(1, { bubbles: [{ fx: 0.5, r: 2, z: 0 }] })).cues[0];
    expect(small.params.size).toBeLessThan(big.params.size);
  });

  it('knocks on the glass on the dry bus, louder at the sides than in the middle, with a quiet thump in the water', () => {
    const d = new Director(() => 0.5);
    const cues = d.frame(quiet(0, { knocks: [{ fx: 0.05, fy: 0.5 }] })).cues;
    const knock = cues.find((c) => c.name === 'knock')!;
    const thump = cues.find((c) => c.name === 'thump')!;
    expect(knock.bus).toBe('dry');
    expect(thump.bus).toBe('front');
    expect(thump.gain).toBeLessThan(knock.gain);
    expect(knockGain(0.02)).toBeGreaterThan(knockGain(0.5));
    expect(knockGain(0.98)).toBeGreaterThan(knockGain(0.5));
  });

  it('ticks flakes on the surface, staggered, and pours and gurgles for care', () => {
    const d = new Director(() => 0.5);
    const cues = d.frame(quiet(0, { flakes: [0.3, 0.31, 0.32], care: ['water', 'vacuum'] })).cues;
    const flakes = cues.filter((c) => c.name === 'flake');
    expect(flakes).toHaveLength(3);
    expect(new Set(flakes.map((c) => c.delay)).size).toBe(3);
    expect(cues.some((c) => c.name === 'pour')).toBe(true);
    expect(cues.some((c) => c.name === 'gurgle')).toBe(true);
  });

  it('swooshes with the fish: louder when it swims fast, silent when it rests, lower and fuller for a big fish', () => {
    expect(swooshOf(fish({ speed: 40 })).gain).toBeGreaterThan(swooshOf(fish({ speed: 15 })).gain);
    expect(swooshOf(fish({ still: true, speed: 40 })).gain).toBe(0);
    expect(swooshOf(null).gain).toBe(0);
    expect(swooshOf(fish({ speed: 40, z: 1.3 })).gain).toBe(0);
    const fry = swooshOf(fish({ length: 10, speed: 30, cruise: 15 }));
    const big = swooshOf(fish({ length: 120, speed: 30, cruise: 15 }));
    expect(big.freq).toBeLessThan(fry.freq);
    expect(big.q).toBeLessThan(fry.q);
    expect(big.gain).toBeGreaterThan(fry.gain);
    // It follows the tail beat.
    expect(swooshOf(fish({ tailPhase: Math.PI / 2 })).gain).toBeGreaterThan(swooshOf(fish({ tailPhase: 0 })).gain);
  });

  it('whooshes once when a dash starts, and splashes as the fish leaves and re-enters the water', () => {
    const d = new Director(() => 0.5);
    let names: string[] = [];
    const run = (t: number, f: FishObs) => (names = names.concat(d.frame(quiet(t, { fish: f })).cues.map((c) => c.name)));
    run(0, fish());
    run(0.1, fish({ dashing: true, speed: 60 }));
    run(0.2, fish({ dashing: true, speed: 60 }));
    expect(names.filter((n) => n === 'whoosh')).toHaveLength(1);
    run(2, fish({ airborne: true }));
    run(3, fish({ airborne: false }));
    expect(names).toContain('splash-out');
    expect(names).toContain('splash-in');
  });

  it('rings a thing when the fish touches it or the owner taps it, but not again while the fish stays on it', () => {
    const d = new Director(() => 0.99);
    const bell: ThingObs = { id: 7, sound: { preset: 'bell', params: presetParams('bell') }, fx: 0.4, z: 1, touched: false, stirred: false, tapped: false };
    const rung = (t: number, over: Partial<ThingObs>) => d.frame(quiet(t, { things: [{ ...bell, ...over }] })).cues.filter((c) => c.name === 'bell');
    expect(rung(0, {})).toHaveLength(0);
    const touch = rung(5, { touched: true });
    expect(touch).toHaveLength(1);
    expect(touch[0].bus).toBe('back');
    expect(rung(10, { touched: true })).toHaveLength(0);
    expect(rung(15, { tapped: true })).toHaveLength(1);
  });

  it('ticks a clock steadily by itself, tick and tock in turn', () => {
    const d = new Director(() => 0.5);
    const clock: ThingObs = { id: 3, sound: { preset: 'clock', params: presetParams('clock', { rate: 60 }) }, fx: 0.5, z: 1, touched: false, stirred: false, tapped: false };
    const ticks = [];
    for (let f = 0; f <= 600; f++) ticks.push(...d.frame(quiet(f / 60, { things: [clock] })).cues.filter((c) => c.name === 'clock'));
    expect(ticks.length).toBeGreaterThanOrEqual(9);
    expect(ticks.length).toBeLessThanOrEqual(11);
    expect(new Set(ticks.map((c) => c.params.tock)).size).toBe(2);
  });

  it('keeps the water bed and the pump on, night or day, and stills them only without a tank', () => {
    const d = new Director(() => 0.5);
    const b = d.frame(quiet(0)).beds;
    expect(b.water).toBeGreaterThan(0);
    expect(b.pump).toBe(1);
    expect(d.frame(quiet(1, { tank: false })).beds.pump).toBe(0);
  });
});

describe('the sound presets', () => {
  it('accepts a preset from the list, with its numbers held to their ranges and unknown numbers dropped', () => {
    expect(validSound({ preset: 'bell', pitch: 99999, ring: 3, colour: 5 })).toEqual({ preset: 'bell', params: { pitch: 1400, ring: 3, bright: 5 } });
    expect(validSound('chime')).toEqual({ preset: 'chime', params: presetParams('chime') });
    expect(validSound({ preset: 'music box', params: { tune: 12.6 } })?.params?.tune).toBe(13);
    expect(validSound({ preset: 'none' })).toEqual({ preset: 'none' });
  });

  it('refuses anything outside the list', () => {
    for (const raw of [undefined, null, 4, 'trumpet', { preset: 'radio' }, { preset: ['bell'] }, ['bell'], { pitch: 400 }]) expect(validSound(raw)).toBeNull();
  });

  it('gives a default from a name by keywords, and nothing to food', () => {
    expect(keywordSound('SHIP BELL', 'decor').preset).toBe('bell');
    expect(keywordSound('CLOCK TOWER', 'thing').preset).toBe('clock');
    expect(keywordSound('MUSIC BOX', 'thing').preset).toBe('music-box');
    expect(keywordSound('WIND CHIMES', 'thing').preset).toBe('chime');
    expect(keywordSound('TREASURE CHEST', 'decor').preset).toBe('burble');
    expect(keywordSound('PIRATE SHIP', 'decor').preset).toBe('creak');
    expect(keywordSound('CASTLE', 'decor').preset).toBe('none');
    expect(keywordSound('BELL PEPPER', 'food').preset).toBe('none');
  });

  it('describes every number as a whole number, so the question to Claude carries no decimals', () => {
    for (const p of SOUND_PRESETS) for (const spec of Object.values(PRESET_PARAMS[p])) for (const v of [spec.min, spec.max, spec.def]) expect(Number.isInteger(v)).toBe(true);
  });

  it('composes a music box tune that ends at home, the same for the same seed', () => {
    const a = musicBoxTune(42, 10);
    expect(a).toHaveLength(10);
    expect(musicBoxTune(42, 10)).toEqual(a);
    expect([0, 12]).toContain(a[a.length - 1].step);
    expect(musicBoxTune(43, 10)).not.toEqual(a);
  });
});

describe('the SOUND setting', () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
  };

  it('is on until the owner turns it off, and is remembered on the device, not in the world', () => {
    const s = store();
    expect(readSoundSetting(s)).toBe(true);
    writeSoundSetting(s, false);
    expect(s.m.get(SOUND_KEY)).toBe('off');
    expect(readSoundSetting(s)).toBe(false);
    writeSoundSetting(s, true);
    expect(readSoundSetting(s)).toBe(true);
    // Where the browser refuses storage, sound is on and nothing breaks.
    expect(readSoundSetting(null)).toBe(true);
    const broken = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    expect(readSoundSetting(broken)).toBe(true);
    expect(() => writeSoundSetting(broken, false)).not.toThrow();
  });

  it('shows in the KIT panel as one SOUND row with the overall level', () => {
    const sent: string[] = [];
    const hud = new Hud((c) => sent.push(c.kind));
    const rows = (hud as unknown as { kitRows: (s: unknown, c: unknown) => { text: string; value?: string; onClick?: () => void }[] }).kitRows;
    const world = { water: { ammonia: 0, nitrite: 0, nitrate: 0, algae: 0, detritus: 0, temperature: 25 }, tankTier: 0, plants: [], simTime: 0, tzOffsetMin: 0 };
    const on = rows.call(hud, world, { sound: 'MEDIUM' }).filter((r) => r.text === 'SOUND');
    expect(on).toHaveLength(1);
    expect(on[0].value).toBe('MEDIUM');
    on[0].onClick!();
    expect(sent).toEqual(['sound']);
    expect(rows.call(hud, world, { sound: 'OFF' }).find((r) => r.text === 'SOUND')!.value).toBe('OFF');
    expect(rows.call(hud, world, {}).some((r) => r.text === 'SOUND')).toBe(false);
  });
});

describe('the levels', () => {
  const mem = () => {
    const m = new Map<string, string>();
    return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };

  it('puts every sound in one of the groups the owner can set', () => {
    for (const name of Object.keys(CUE_INFO)) expect(SOUND_GROUPS).toContain(CUE_GROUP[name as keyof typeof CUE_GROUP]);
  });

  it('keeps the levels on the device, each within 0 to 1, with the default for anything missing or broken', () => {
    const s = mem();
    expect(readMix(s)).toEqual(DEFAULT_MIX);
    writeMix(s, { ...DEFAULT_MIX, bubbles: 0.25, fish: 0 });
    expect(JSON.parse(s.m.get(SOUND_MIX_KEY)!)).toMatchObject({ bubbles: 0.25, fish: 0 });
    expect(readMix(s)).toMatchObject({ bubbles: 0.25, fish: 0, master: DEFAULT_MIX.master });
    expect(parseMix('{"master": 4, "bubbles": -1, "fish": "loud"}')).toMatchObject({ master: 1, bubbles: 0, fish: 1 });
    expect(parseMix('not json')).toEqual(DEFAULT_MIX);
    expect(parseMix('[1,2]')).toEqual(DEFAULT_MIX);
    expect(readMix(null)).toEqual(DEFAULT_MIX);
  });

  it('names the overall level with the nearest step, and OFF when sound is off', () => {
    expect(levelWord(false, 1)).toBe('OFF');
    expect(levelWord(true, 0)).toBe('OFF');
    for (const st of LEVEL_STEPS) expect(levelWord(true, st.master)).toBe(st.word);
    expect(levelWord(true, 0.55)).toBe('MEDIUM');
    expect(levelWord(true, 0.9)).toBe('HIGH');
    expect(levelWord(true, DEFAULT_MIX.master)).toBe('MEDIUM');
  });

  it('keeps a cruising fish far quieter than a hurrying one', () => {
    const cruising = swooshOf(fish({ speed: 15, cruise: 15 })).gain;
    const hurrying = swooshOf(fish({ speed: 40, cruise: 15 })).gain;
    expect(cruising).toBeGreaterThan(0);
    expect(cruising).toBeLessThan(hurrying / 8);
  });
});
