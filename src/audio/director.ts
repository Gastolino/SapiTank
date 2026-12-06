/**
 * Which events in the tank make which sound, how loud, and how often. This is
 * the sound's triggering logic, kept free of Web Audio so it can be tested: it
 * reads plain observations of the tank each frame and answers with cues (one
 * short sound each) and the levels of the continuous beds (the water, the
 * pump's motor, the swoosh of the fish). Rate limits keep frequent events from
 * piling up, and the voice pool bounds how many sounds play at once, stealing
 * the least important when it is full.
 */
import type { SoundPreset, WishSound } from './presets';
import { PRESET_PARAMS, presetParams } from './presets';

export type CueName =
  | 'bubble'
  | 'surface'
  | 'knock'
  | 'thump'
  | 'flake'
  | 'bite'
  | 'whoosh'
  | 'splash-out'
  | 'splash-in'
  | 'pour'
  | 'gurgle'
  | 'pop'
  | 'golden'
  | 'jingle'
  | 'bell'
  | 'chime'
  | 'music-box'
  | 'clock'
  | 'creak'
  | 'burble';

/** Where a sound goes: the front or back layer of the water, both through the underwater bus, or the dry bus outside the tank. */
export type Bus = 'front' | 'back' | 'dry';

export interface Cue {
  name: CueName;
  /** Across the tank, 0 at the left glass to 1 at the right; sets the pan. */
  fx: number;
  bus: Bus;
  /** 0 to 1. */
  gain: number;
  /** Numbers for the synthesis, such as a bubble's size or a bell's pitch. */
  params: Record<string, number>;
  /** Seconds from now. */
  delay: number;
  /** Seconds the voice lasts, for the voice pool. */
  dur: number;
  /** A voice of higher priority is kept when the pool is full. */
  priority: number;
}

/** How long each sound lasts, roughly, and how much it matters when voices run short. */
export const CUE_INFO: Record<CueName, { dur: number; priority: number }> = {
  bubble: { dur: 0.12, priority: 1 },
  surface: { dur: 0.06, priority: 0 },
  knock: { dur: 0.35, priority: 6 },
  thump: { dur: 0.2, priority: 4 },
  flake: { dur: 0.05, priority: 1 },
  bite: { dur: 0.1, priority: 4 },
  whoosh: { dur: 0.45, priority: 3 },
  'splash-out': { dur: 0.5, priority: 5 },
  'splash-in': { dur: 1.2, priority: 5 },
  pour: { dur: 3.4, priority: 5 },
  gurgle: { dur: 2.8, priority: 5 },
  pop: { dur: 0.12, priority: 6 },
  golden: { dur: 0.9, priority: 7 },
  jingle: { dur: 1.4, priority: 8 },
  bell: { dur: 3.2, priority: 4 },
  chime: { dur: 2.6, priority: 3 },
  'music-box': { dur: 9, priority: 4 },
  clock: { dur: 0.06, priority: 2 },
  creak: { dur: 1.6, priority: 3 },
  burble: { dur: 1.4, priority: 2 },
};

/**
 * The groups the owner can set the level of, each on its own: the fish's own
 * sounds, the bubbles, the water and the pump, the things in the tank, games,
 * and knocks on the glass.
 */
export type SoundGroup = 'fish' | 'bubbles' | 'water' | 'things' | 'games' | 'glass';
export const SOUND_GROUPS: readonly SoundGroup[] = ['fish', 'bubbles', 'water', 'things', 'games', 'glass'];

/** Which group each sound belongs to, for its level. */
export const CUE_GROUP: Record<CueName, SoundGroup> = {
  bubble: 'bubbles',
  surface: 'bubbles',
  burble: 'bubbles',
  knock: 'glass',
  thump: 'glass',
  flake: 'fish',
  bite: 'fish',
  whoosh: 'fish',
  'splash-out': 'fish',
  'splash-in': 'fish',
  pour: 'water',
  gurgle: 'water',
  pop: 'games',
  golden: 'games',
  jingle: 'games',
  bell: 'things',
  chime: 'things',
  'music-box': 'things',
  clock: 'things',
  creak: 'things',
};

/** The most voices that sound at once, beds aside. */
export const VOICE_CAP = 24;

/**
 * The voices playing now. A new voice is let in while there is room; when the
 * pool is full it takes the place of the least important voice of no higher
 * priority, the oldest first, or is refused.
 */
export class VoicePool {
  private live: { id: number; start: number; end: number; priority: number }[] = [];
  private next = 1;

  constructor(readonly cap = VOICE_CAP) {}

  get size(): number {
    return this.live.length;
  }

  /** Lets a voice in at time `now` for `dur` seconds; says which voice it replaces, if any. */
  admit(now: number, dur: number, priority: number): { ok: false } | { ok: true; id: number; steal: number | null } {
    this.live = this.live.filter((v) => v.end > now);
    let steal: number | null = null;
    if (this.live.length >= this.cap) {
      let victim = -1;
      for (let i = 0; i < this.live.length; i++) {
        const v = this.live[i];
        if (v.priority > priority) continue;
        const best = victim < 0 ? null : this.live[victim];
        if (!best || v.priority < best.priority || (v.priority === best.priority && v.start < best.start)) victim = i;
      }
      if (victim < 0) return { ok: false };
      steal = this.live[victim].id;
      this.live.splice(victim, 1);
    }
    const id = this.next++;
    this.live.push({ id, start: now, end: now + dur, priority });
    return { ok: true, id, steal };
  }

  /** Forgets every voice, as when the sound stops. */
  clear(): void {
    this.live = [];
  }
}

/** A token bucket for each kind of event: at most `rate` a second, with bursts up to `burst`. */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();

  constructor(private readonly limits: Record<string, { rate: number; burst: number }>) {}

  allow(key: string, now: number): boolean {
    const lim = this.limits[key] ?? this.limits[key.split(':')[0]];
    if (!lim) return true;
    const b = this.buckets.get(key) ?? { tokens: lim.burst, at: now };
    b.tokens = Math.min(lim.burst, b.tokens + (now - b.at) * lim.rate);
    b.at = now;
    this.buckets.set(key, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }
}

/** How often each sound may play. Bubbles and flakes are sampled, never voiced one for one. */
export const RATE_LIMITS: Record<string, { rate: number; burst: number }> = {
  bubble: { rate: 5, burst: 3 },
  surface: { rate: 2.5, burst: 2 },
  flake: { rate: 14, burst: 6 },
  bite: { rate: 4, burst: 2 },
  knock: { rate: 8, burst: 4 },
  thump: { rate: 8, burst: 4 },
  whoosh: { rate: 1.2, burst: 1 },
  'splash-out': { rate: 1, burst: 1 },
  'splash-in': { rate: 1, burst: 1 },
  pour: { rate: 0.4, burst: 1 },
  gurgle: { rate: 0.4, burst: 1 },
  pop: { rate: 14, burst: 6 },
  golden: { rate: 4, burst: 2 },
  jingle: { rate: 0.5, burst: 1 },
  // Things in the tank are limited each on its own, by their id after the colon.
  bell: { rate: 0.6, burst: 1 },
  chime: { rate: 0.8, burst: 1 },
  'music-box': { rate: 0.05, burst: 1 },
  clock: { rate: 4, burst: 2 },
  creak: { rate: 0.3, burst: 1 },
  burble: { rate: 0.25, burst: 1 },
  // Sounds a game plays through sound.play(), each name on its own.
  api: { rate: 12, burst: 6 },
};

/** The fish as the sound needs it: where it is, how fast it swims and beats its tail, and whether it is still. */
export interface FishObs {
  fx: number;
  /** 0 the front layer, 1 the back; above 1 inside a hole. */
  z: number;
  speed: number;
  /** Its usual cruising speed, which a big fish's is higher than a fry's. */
  cruise: number;
  /** Its length in pixels. */
  length: number;
  tailAmp: number;
  tailPhase: number;
  /** Resting, asleep, dead, or tucked in a hole: no swoosh. */
  still: boolean;
  dashing: boolean;
  airborne: boolean;
}

/** A thing in the tank that makes a sound: a wished thing with a preset, or the cave. */
export interface ThingObs {
  id: number;
  sound: WishSound;
  fx: number;
  z: number;
  /** The fish's snout is at it now. */
  touched: boolean;
  /** It stands in the bubble stream's current. */
  stirred: boolean;
  /** The owner tapped it this frame. */
  tapped: boolean;
}

export interface Observation {
  /** Seconds, steadily rising. */
  t: number;
  fish: FishObs | null;
  /** Bubbles the air stone let go this frame, and bubbles that left at the surface: where, how big (0 to 2) and how deep. */
  bubbles: { fx: number; r: number; z: number }[];
  surfaced: { fx: number; r: number; z: number }[];
  /** Knocks on the glass this frame, where across and how high (0 the surface, 1 the gravel). */
  knocks: { fx: number; fy: number }[];
  /** Flakes that landed on the surface this frame. */
  flakes: number[];
  /** Bites the fish took this frame. */
  bites: number;
  /** Care the owner gave this frame. */
  care: ('water' | 'vacuum')[];
  /** A game ended this frame. */
  gameOver: boolean;
  things: ThingObs[];
  /** Whether there is water to hear at all: the bed and the pump play while a tank is shown. */
  tank: boolean;
}

/** The levels of the continuous sounds, which the engine eases toward. */
export interface Beds {
  water: number;
  pump: number;
  swoosh: { gain: number; freq: number; q: number; fx: number; back: number };
}

/** The loudness of a fish's swoosh, from its speed, its tail beat and its size; nothing for a still fish. */
export const swooshOf = (f: FishObs | null): Beds['swoosh'] => {
  const quiet = { gain: 0, freq: 900, q: 0.9, fx: f?.fx ?? 0.5, back: 0 };
  if (!f || f.still || f.airborne || f.z > 1.05) return quiet;
  // Below about half its cruising speed the fish is silent; at cruising speed it is a faint hush, and the swoosh is full at twice that.
  const pace = Math.max(0, f.speed / Math.max(1, f.cruise) - 0.6) / 1.4;
  const beat = 0.6 + 0.4 * Math.abs(Math.sin(f.tailPhase)) * Math.min(1, f.tailAmp / 0.5);
  // A bigger fish moves more water: louder, lower and fuller. A fry is tiny.
  const size = Math.min(1, Math.max(0, f.length / 70));
  // Cruising is barely heard; the swoosh grows as the fish hurries, so a dash stands out against calm swimming.
  const gain = Math.min(1, Math.pow(Math.min(1, pace), 2) * beat * (0.25 + 0.75 * size));
  const freq = Math.max(260, Math.min(1500, 1500 * Math.pow(12 / Math.max(6, f.length), 0.75)));
  return { gain, freq, q: 1.6 - 0.9 * size, fx: f.fx, back: Math.min(1, Math.max(0, f.z)) };
};

/** The loudness of a knock on the glass: louder near the side glass than in the middle of the water. */
export const knockGain = (fx: number): number => 0.55 + 0.45 * Math.min(1, Math.abs(fx * 2 - 1));

const busOf = (z: number): Bus => (z > 0.5 ? 'back' : 'front');

/** Seconds between a thing's sounds by itself: the clock ticks, others sound now and then. */
const idleGap = (preset: SoundPreset, params: Record<string, number>, rand: () => number): number => {
  switch (preset) {
    case 'clock':
      return 60 / params.rate;
    case 'chime':
      return 18 + rand() * 30;
    case 'music-box':
      return 100 + rand() * 140;
    case 'creak':
      return 25 + rand() * 45;
    case 'burble':
      return (70 / params.often) * (0.5 + rand());
    default:
      return Infinity;
  }
};

export class Director {
  readonly limits = new RateLimiter(RATE_LIMITS);
  private wasDashing = false;
  private wasAirborne = false;
  private things = new Map<number, { touched: boolean; next: number; tick: number }>();
  private swell = { target: 0.8, next: 0 };
  private waterLevel = 0.8;

  constructor(private readonly rand: () => number = Math.random) {}

  /** A cue, if its rate limit lets it through. */
  cue(name: CueName, t: number, fx: number, bus: Bus, gain: number, params: Record<string, number> = {}, delay = 0, key: string = name): Cue | null {
    if (!this.limits.allow(key, t)) return null;
    const info = CUE_INFO[name];
    return { name, fx: Math.min(1, Math.max(0, fx)), bus, gain: Math.min(1, Math.max(0, gain)), params, delay, dur: info.dur, priority: info.priority };
  }

  /** What the tank sounds like this frame. */
  frame(o: Observation): { cues: Cue[]; beds: Beds } {
    const out: Cue[] = [];
    const add = (c: Cue | null) => {
      if (c) out.push(c);
    };
    const t = o.t;
    // Bubbles from the air stone: about a third are voiced, softly, within the rate limit, so the stream is a fizz
    // under the water rather than a run of plinks. Smaller bubbles sound higher.
    for (const b of o.bubbles) if (this.rand() < 0.35) add(this.cue('bubble', t, b.fx, busOf(b.z), 0.16 + 0.08 * this.rand(), { size: b.r / 2 + this.rand() * 0.3 }));
    // A bubble leaving at the surface makes the subtlest release, and only some do.
    for (const b of o.surfaced) if (b.r > 0 && this.rand() < 0.35) add(this.cue('surface', t, b.fx, busOf(b.z), 0.3, { size: b.r / 2 }));
    for (const k of o.knocks) {
      const g = knockGain(k.fx);
      add(this.cue('knock', t, k.fx, 'dry', g, { height: k.fy }));
      add(this.cue('thump', t, k.fx, 'front', g * 0.5));
    }
    o.flakes.forEach((fx, i) => add(this.cue('flake', t, fx, 'front', 0.6 + 0.3 * this.rand(), {}, i * 0.045 + this.rand() * 0.06)));
    const f = o.fish;
    for (let i = 0; i < o.bites; i++) add(this.cue('bite', t, f?.fx ?? 0.5, busOf(f?.z ?? 0), 0.8, {}, i * 0.08));
    for (const c of o.care) add(this.cue(c === 'water' ? 'pour' : 'gurgle', t, c === 'water' ? 0.35 : 0.5, 'front', 0.9));
    if (o.gameOver) add(this.cue('jingle', t, 0.5, 'dry', 0.8));
    if (f) {
      const size = Math.min(1, f.length / 70);
      const dashing = f.dashing && !f.still;
      if (dashing && !this.wasDashing) add(this.cue('whoosh', t, f.fx, busOf(f.z), 0.22 + 0.3 * size, { size }));
      this.wasDashing = dashing;
      if (f.airborne !== this.wasAirborne) add(this.cue(f.airborne ? 'splash-out' : 'splash-in', t, f.fx, 'front', f.airborne ? 0.4 : 0.65, { size }));
      this.wasAirborne = f.airborne;
    } else {
      this.wasDashing = false;
      this.wasAirborne = false;
    }
    this.thingCues(o, add);
    // The water's bed swells slowly and at random.
    if (t >= this.swell.next) {
      this.swell = { target: 0.55 + 0.45 * this.rand(), next: t + 3 + this.rand() * 6 };
    }
    this.waterLevel += (this.swell.target - this.waterLevel) * 0.02;
    return {
      cues: out,
      beds: { water: o.tank ? this.waterLevel : 0, pump: o.tank ? 1 : 0, swoosh: swooshOf(f) },
    };
  }

  /** Things in the tank sound when the fish touches them, the owner taps them, the current stirs them, or now and then by themselves. */
  private thingCues(o: Observation, add: (c: Cue | null) => void): void {
    const t = o.t;
    const seen = new Set<number>();
    for (const th of o.things) {
      const preset = th.sound.preset;
      // A preset from a later build, kept in the save, is silent here.
      if (preset === 'none' || !(preset in PRESET_PARAMS)) continue;
      seen.add(th.id);
      const params = { ...presetParams(preset, th.sound.params) };
      let st = this.things.get(th.id);
      if (!st) {
        st = { touched: false, next: t + idleGap(preset, params, this.rand) * (preset === 'clock' ? 1 : this.rand()), tick: 0 };
        this.things.set(th.id, st);
      }
      const bus = busOf(th.z);
      const key = `${preset}:${th.id}`;
      const touch = th.touched && !st.touched;
      st.touched = th.touched;
      if (preset === 'clock') {
        // A clock ticks steadily by itself; tick and tock alternate.
        if (t >= st.next) {
          st.next = Math.max(t, st.next) + 60 / params.rate;
          st.tick ^= 1;
          add(this.cue('clock', t, th.fx, bus, 0.55, { ...params, tock: st.tick }, 0, key));
        }
        continue;
      }
      let strength = 0;
      if (th.tapped) strength = 1;
      else if (touch) strength = 0.7;
      else if (th.stirred && preset === 'chime' && this.rand() < 0.004) strength = 0.45;
      else if (t >= st.next) strength = preset === 'bell' ? 0 : 0.5;
      if (t >= st.next) st.next = t + idleGap(preset, params, this.rand);
      if (strength <= 0) continue;
      add(this.cue(preset, t, th.fx, bus, strength, { ...params, seed: Math.floor(this.rand() * 1e6) }, 0, key));
    }
    for (const id of [...this.things.keys()]) if (!seen.has(id)) this.things.delete(id);
  }
}
