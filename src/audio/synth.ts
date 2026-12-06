/**
 * The sounds themselves, each made in code from oscillators, noise and
 * filters; no samples and no audio files. Each function schedules one sound
 * on a voice's gain node at a time on the audio clock and returns when it
 * ends. The noise buffers they read are made once by the engine and reused.
 */
import type { CueName } from './director';

/** What a sound needs from the engine: the context, its shared noise buffers, and a seeded random source. */
export interface SynthKit {
  ctx: BaseAudioContext;
  white: AudioBuffer;
  pink: AudioBuffer;
  brown: AudioBuffer;
}

/** A small seeded generator, so a cue with a seed sounds the same each time it is rendered. */
export const seeded = (seed: number): (() => number) => {
  let a = (Math.floor(seed) ^ 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const SILENT = 0.0001;

/** An envelope on a gain: a quick rise to `peak`, then an exponential fall over `decay` seconds. */
const strike = (g: AudioParam, t: number, peak: number, attack: number, decay: number): number => {
  g.setValueAtTime(SILENT, t);
  g.linearRampToValueAtTime(Math.max(SILENT, peak), t + attack);
  g.exponentialRampToValueAtTime(SILENT, t + attack + decay);
  return t + attack + decay;
};

const gainNode = (k: SynthKit, to: AudioNode, value = 0): GainNode => {
  const g = k.ctx.createGain();
  g.gain.value = value;
  g.connect(to);
  return g;
};

const filter = (k: SynthKit, type: BiquadFilterType, freq: number, q: number, to: AudioNode): BiquadFilterNode => {
  const f = k.ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  f.connect(to);
  return f;
};

const tone = (k: SynthKit, type: OscillatorType, freq: number, to: AudioNode, t: number, end: number): OscillatorNode => {
  const o = k.ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.connect(to);
  o.start(t);
  o.stop(end + 0.02);
  return o;
};

const noise = (k: SynthKit, buf: AudioBuffer, to: AudioNode, t: number, end: number, rand: () => number): AudioBufferSourceNode => {
  const s = k.ctx.createBufferSource();
  s.buffer = buf;
  s.loop = true;
  s.connect(to);
  s.start(t, rand() * (buf.duration - 0.5));
  s.stop(end + 0.02);
  return s;
};

/** A ringing partial: a sine struck at `t`, falling away over `decay` seconds. */
const partial = (k: SynthKit, out: AudioNode, t: number, freq: number, peak: number, decay: number, attack = 0.002): number => {
  const g = gainNode(k, out);
  const end = strike(g.gain, t, peak, attack, decay);
  tone(k, 'sine', freq, g, t, end);
  return end;
};

/**
 * One bubble: a short sine whose pitch rises as it dies away, as a real bubble's does. A small bubble
 * (size near 0) is high and quick, a big one (size near 1) lower and longer.
 */
const bubble = (k: SynthKit, out: AudioNode, t: number, gain: number, size: number, rand: () => number): number => {
  const s = Math.min(1, Math.max(0, size));
  const f0 = (1500 - 1000 * s) * (0.88 + 0.24 * rand());
  const dur = 0.035 + 0.07 * s;
  const g = gainNode(k, out);
  const end = strike(g.gain, t, 0.13 * gain, 0.003, dur);
  const o = tone(k, 'sine', f0, g, t, end);
  o.frequency.exponentialRampToValueAtTime(f0 * (1.45 + 0.3 * rand()), end);
  return end;
};

/** A bubble leaving at the surface: barely a release, a soft breath of noise and the faintest high blip. */
const surface = (k: SynthKit, out: AudioNode, t: number, gain: number, size: number, rand: () => number): number => {
  const bp = filter(k, 'bandpass', 1100 + 600 * rand(), 1.6, gainNode(k, out, 1));
  const g = gainNode(k, bp);
  const end = strike(g.gain, t, 0.07 * gain, 0.004, 0.03 + 0.02 * size);
  noise(k, k.white, g, t, end, rand);
  const b = gainNode(k, out);
  const e2 = strike(b.gain, t + 0.004, 0.02 * gain, 0.002, 0.02);
  tone(k, 'sine', 2200 + 800 * rand(), b, t, e2);
  return Math.max(end, e2);
};

/** A knock on the glass from outside: a short thud, a crisp click and a little ring of glass. */
const knock = (k: SynthKit, out: AudioNode, t: number, gain: number, height: number, rand: () => number): number => {
  const thud = gainNode(k, out);
  let end = strike(thud.gain, t, 0.4 * gain, 0.002, 0.09);
  const o = tone(k, 'sine', 150 + 30 * rand(), thud, t, end);
  o.frequency.exponentialRampToValueAtTime(85, end);
  const click = gainNode(k, filter(k, 'bandpass', 2400 + 600 * rand(), 0.9, out));
  end = Math.max(end, strike(click.gain, t, 0.35 * gain, 0.0008, 0.012));
  noise(k, k.white, click, t, t + 0.02, rand);
  // The glass rings a little higher where it is knocked nearer an edge.
  const lift = 1 + 0.08 * Math.abs(height - 0.5);
  for (const [ratio, amp, dec] of [
    [1, 0.07, 0.22],
    [1.62, 0.045, 0.16],
    [2.23, 0.03, 0.11],
    [3.1, 0.015, 0.07],
  ] as const)
    end = Math.max(end, partial(k, out, t, 2300 * ratio * lift * (0.97 + 0.06 * rand()), amp * gain, dec));
  return end;
};

/** The knock heard inside the water: a low, soft thump. */
const thump = (k: SynthKit, out: AudioNode, t: number, gain: number, rand: () => number): number => {
  const g = gainNode(k, out);
  const end = strike(g.gain, t, 0.6 * gain, 0.004, 0.14);
  const o = tone(k, 'sine', 95 + 15 * rand(), g, t, end);
  o.frequency.exponentialRampToValueAtTime(55, end);
  const n = gainNode(k, filter(k, 'lowpass', 400, 0.5, out));
  strike(n.gain, t, 0.25 * gain, 0.003, 0.06);
  noise(k, k.brown, n, t, t + 0.08, rand);
  return end;
};

/** A flake landing on the surface: a tiny tick. */
const flake = (k: SynthKit, out: AudioNode, t: number, gain: number, rand: () => number): number => {
  const g = gainNode(k, filter(k, 'bandpass', 900 + 500 * rand(), 1.4, out));
  const end = strike(g.gain, t, 0.5 * gain, 0.001, 0.018);
  noise(k, k.white, g, t, end, rand);
  const b = gainNode(k, out);
  strike(b.gain, t, 0.08 * gain, 0.001, 0.025);
  tone(k, 'sine', 700 + 300 * rand(), b, t, t + 0.03);
  return end;
};

/** The fish taking a bite: a small, wet "tuk". */
const bite = (k: SynthKit, out: AudioNode, t: number, gain: number, rand: () => number): number => {
  const g = gainNode(k, out);
  const end = strike(g.gain, t, 0.22 * gain, 0.002, 0.05);
  const o = tone(k, 'sine', 380 + 60 * rand(), g, t, end);
  o.frequency.exponentialRampToValueAtTime(170, end);
  const n = gainNode(k, filter(k, 'lowpass', 1200, 0.7, out));
  strike(n.gain, t, 0.12 * gain, 0.001, 0.015);
  noise(k, k.white, n, t, t + 0.03, rand);
  return end;
};

/** A dash: band-passed noise swept up and back, a bigger fish lower and fuller. */
const whoosh = (k: SynthKit, out: AudioNode, t: number, gain: number, size: number, rand: () => number): number => {
  const f0 = 1400 - 900 * size;
  const bp = filter(k, 'bandpass', f0 * 0.6, 0.9 - 0.3 * size, out);
  bp.frequency.setValueAtTime(f0 * 0.6, t);
  bp.frequency.exponentialRampToValueAtTime(f0 * 1.4, t + 0.12);
  bp.frequency.exponentialRampToValueAtTime(f0 * 0.75, t + 0.4);
  const g = gainNode(k, bp);
  g.gain.setValueAtTime(SILENT, t);
  g.gain.linearRampToValueAtTime(0.7 * gain, t + 0.07);
  g.gain.exponentialRampToValueAtTime(SILENT, t + 0.42);
  noise(k, k.pink, g, t, t + 0.43, rand);
  return t + 0.43;
};

/** The fish breaking the surface: a burst of noise falling in pitch, a low plunge going in, and bubbles after. */
const splash = (k: SynthKit, out: AudioNode, t: number, gain: number, into: boolean, size: number, rand: () => number): number => {
  const len = into ? 0.5 : 0.28;
  const lp = filter(k, 'lowpass', 3000, 0.7, out);
  lp.frequency.setValueAtTime(into ? 2600 : 3200, t);
  lp.frequency.exponentialRampToValueAtTime(350, t + len);
  const g = gainNode(k, lp);
  let end = strike(g.gain, t, (into ? 0.45 : 0.3) * gain, 0.01, len);
  noise(k, k.white, g, t, end, rand);
  if (into) {
    const p = gainNode(k, out);
    end = Math.max(end, strike(p.gain, t + 0.02, 0.35 * gain, 0.006, 0.18));
    const o = tone(k, 'sine', 120 - 40 * size, p, t, t + 0.25);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.22);
  }
  const n = into ? 9 : 4;
  for (let i = 0; i < n; i++) end = Math.max(end, bubble(k, out, t + 0.05 + rand() * (into ? 0.6 : 0.25), gain * (0.4 + 0.4 * rand()), 0.3 + 0.6 * rand(), rand));
  return end;
};

/** Water poured in for a water change: a wash of noise with a wandering colour, and bubbles. */
const pour = (k: SynthKit, out: AudioNode, t: number, gain: number, rand: () => number): number => {
  const len = 3.2;
  const bp = filter(k, 'bandpass', 700, 0.6, out);
  for (let s = 0; s < len; s += 0.25) bp.frequency.setTargetAtTime(500 + 500 * rand(), t + s, 0.12);
  const g = gainNode(k, bp);
  g.gain.setValueAtTime(SILENT, t);
  g.gain.linearRampToValueAtTime(0.55 * gain, t + 0.35);
  g.gain.setTargetAtTime(0.4 * gain, t + 0.6, 0.6);
  g.gain.setTargetAtTime(SILENT, t + len - 0.8, 0.25);
  noise(k, k.pink, g, t, t + len, rand);
  let end = t + len;
  for (let i = 0; i < 26; i++) end = Math.max(end, bubble(k, out, t + 0.2 + rand() * (len - 0.6), gain * (0.3 + 0.4 * rand()), rand(), rand));
  return end;
};

/** The gravel vacuum: a gurgle of low noise through a resonance that jumps about, with bubbles. */
const gurgle = (k: SynthKit, out: AudioNode, t: number, gain: number, rand: () => number): number => {
  const len = 2.6;
  const bp = filter(k, 'bandpass', 400, 4, out);
  const g = gainNode(k, bp);
  for (let s = 0; s < len; s += 0.04 + rand() * 0.06) {
    bp.frequency.setTargetAtTime(220 + 700 * rand(), t + s, 0.015);
    g.gain.setTargetAtTime((rand() < 0.3 ? 0.15 : 0.9) * gain, t + s, 0.02);
  }
  g.gain.setTargetAtTime(SILENT, t + len - 0.2, 0.08);
  noise(k, k.brown, g, t, t + len, rand);
  let end = t + len;
  for (let i = 0; i < 18; i++) end = Math.max(end, bubble(k, out, t + rand() * len, gain * (0.4 + 0.4 * rand()), 0.4 + 0.6 * rand(), rand));
  return end;
};

/** A game bubble popped: a quick upward blip with a click. */
const pop = (k: SynthKit, out: AudioNode, t: number, gain: number, rand: () => number): number => {
  const g = gainNode(k, out);
  const end = strike(g.gain, t, 0.3 * gain, 0.002, 0.07);
  const o = tone(k, 'sine', 420 + 80 * rand(), g, t, end);
  o.frequency.exponentialRampToValueAtTime(1100, t + 0.025);
  const c = gainNode(k, filter(k, 'bandpass', 1800, 1, out));
  strike(c.gain, t, 0.2 * gain, 0.001, 0.01);
  noise(k, k.white, c, t, t + 0.02, rand);
  return end;
};

/** A golden bubble: a small bright chord of struck partials. */
const golden = (k: SynthKit, out: AudioNode, t: number, gain: number): number => {
  let end = t;
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
    const at = t + i * 0.045;
    end = Math.max(end, partial(k, out, at, f, 0.16 * gain, 0.7));
    end = Math.max(end, partial(k, out, at, f * 2.76, 0.03 * gain, 0.25));
  });
  return end;
};

/** The end of a game, outside the tank: a short rising jingle and a chord. */
const jingle = (k: SynthKit, out: AudioNode, t: number, gain: number): number => {
  const notes = [523.25, 659.25, 783.99, 1046.5];
  let end = t;
  notes.forEach((f, i) => {
    const at = t + i * 0.11;
    const g = gainNode(k, out);
    end = Math.max(end, strike(g.gain, at, 0.18 * gain, 0.005, 0.28));
    tone(k, 'triangle', f, g, at, at + 0.3);
  });
  const at = t + notes.length * 0.11 + 0.04;
  for (const f of [523.25, 659.25, 783.99]) {
    const g = gainNode(k, out);
    end = Math.max(end, strike(g.gain, at, 0.1 * gain, 0.01, 0.8));
    tone(k, 'triangle', f, g, at, at + 0.85);
  }
  return end;
};

/** A struck bell: inharmonic partials, the higher ones dying first, and a little strike noise. */
const bell = (k: SynthKit, out: AudioNode, t: number, gain: number, p: Record<string, number>, rand: () => number): number => {
  const f = p.pitch ?? 660;
  const ring = 0.3 + 0.27 * (p.ring ?? 6);
  const bright = (p.bright ?? 5) / 10;
  const modes: [number, number][] = [
    [0.5, 0.35],
    [1, 1],
    [1.183, 0.55],
    [1.506, 0.45],
    [2.0, 0.5],
    [2.514, 0.28],
    [3.011, 0.18],
  ];
  let end = t;
  modes.forEach(([r, a], i) => {
    const amp = a * (i > 3 ? 0.4 + bright : 1) * 0.13 * gain;
    end = Math.max(end, partial(k, out, t, f * r * (0.995 + 0.01 * rand()), amp, ring * (1.4 / (1 + i * 0.45))));
  });
  const c = gainNode(k, filter(k, 'bandpass', f * 3, 2, out));
  strike(c.gain, t, 0.12 * gain, 0.001, 0.02);
  noise(k, k.white, c, t, t + 0.03, rand);
  return end;
};

/** Chimes stirred: a few small tubes struck one after another, each with the partials of a free bar. */
const chime = (k: SynthKit, out: AudioNode, t: number, gain: number, p: Record<string, number>, rand: () => number): number => {
  const base = p.pitch ?? 880;
  const tubes = Math.round(p.tubes ?? 4);
  const ring = 0.35 + 0.2 * (p.ring ?? 5);
  const scale = [1, 1.125, 1.333, 1.5, 1.667, 2];
  const hits = 2 + Math.floor(rand() * (2 + 4 * gain));
  let end = t;
  let at = t;
  for (let i = 0; i < hits; i++) {
    const f = base * scale[Math.floor(rand() * tubes) % scale.length];
    const amp = (0.35 + 0.65 * rand()) * 0.28 * gain;
    end = Math.max(end, partial(k, out, at, f, amp, ring));
    end = Math.max(end, partial(k, out, at, f * 2.756, amp * 0.4, ring * 0.45));
    end = Math.max(end, partial(k, out, at, f * 5.404, amp * 0.15, ring * 0.2));
    at += 0.06 + rand() * 0.28;
  }
  return end;
};

/** The notes of a music box's tune, composed in code from a seed: a walk on a major pentatonic scale that ends home. */
export const musicBoxTune = (tune: number, notes: number): { step: number; beats: number }[] => {
  const rand = seeded(tune * 7919 + 13);
  const scale = [0, 2, 4, 7, 9, 12, 14, 16];
  const rhythm = [1, 0.5, 0.5, 1, 1, 1.5, 0.5, 2];
  const out: { step: number; beats: number }[] = [];
  let i = 0;
  for (let n = 0; n < notes; n++) {
    if (n === notes - 1) i = rand() < 0.5 ? 0 : 5;
    else if (n > 0) {
      const leap = rand() < 0.2 ? 2 + Math.floor(rand() * 2) : 1;
      i = Math.min(scale.length - 1, Math.max(0, i + (rand() < 0.5 ? -leap : leap)));
    }
    out.push({ step: scale[i], beats: n === notes - 1 ? 2 : rhythm[Math.floor(rand() * rhythm.length)] });
  }
  return out;
};

/** A music box: its tune played on tines, each a pure tone with a faint high partial and a tiny pluck. */
const musicBox = (k: SynthKit, out: AudioNode, t: number, gain: number, p: Record<string, number>, rand: () => number): number => {
  const key = p.pitch ?? 520;
  const beat = 60 / (p.tempo ?? 96);
  let at = t;
  let end = t;
  for (const n of musicBoxTune(p.tune ?? 7, Math.round(p.notes ?? 10))) {
    const f = key * Math.pow(2, n.step / 12);
    end = Math.max(end, partial(k, out, at, f, 0.14 * gain, 1.1, 0.001));
    end = Math.max(end, partial(k, out, at, f * 4.2, 0.02 * gain, 0.15, 0.001));
    const c = gainNode(k, filter(k, 'highpass', 2500, 0.7, out));
    strike(c.gain, at, 0.04 * gain, 0.0005, 0.006);
    noise(k, k.white, c, at, at + 0.01, rand);
    at += n.beats * beat;
  }
  return end;
};

/** One tick of a clock (or a tock, a little lower). */
const clockTick = (k: SynthKit, out: AudioNode, t: number, gain: number, p: Record<string, number>, rand: () => number): number => {
  const f = (p.pitch ?? 1800) * (p.tock ? 0.78 : 1);
  const g = gainNode(k, filter(k, 'bandpass', f, 5, out));
  const end = strike(g.gain, t, 0.9 * gain, 0.0005, 0.02);
  noise(k, k.white, g, t, end, rand);
  // The clock's body: a low knock that carries through the water where the bright tick does not.
  partial(k, out, t, f * 0.5, 0.06 * gain, 0.025, 0.0005);
  partial(k, out, t, f * 0.3, 0.3 * gain, 0.03, 0.0005);
  return end + 0.01;
};

/** Creaking wood: a stick-slip buzz at an uneven low rate, through the wood's resonances. */
const creak = (k: SynthKit, out: AudioNode, t: number, gain: number, p: Record<string, number>, rand: () => number): number => {
  const body = p.pitch ?? 260;
  const len = 0.25 + 0.12 * (p.length ?? 5);
  const rough = (p.rough ?? 5) / 10;
  const r1 = filter(k, 'bandpass', body, 6, out);
  const r2 = filter(k, 'bandpass', body * 2.3, 5, out);
  const g = gainNode(k, r1);
  g.connect(r2);
  g.gain.setValueAtTime(SILENT, t);
  g.gain.linearRampToValueAtTime(0.25 * gain, t + 0.08);
  g.gain.setTargetAtTime(0.18 * gain, t + 0.1, len / 3);
  g.gain.setTargetAtTime(SILENT, t + len, 0.06);
  const o = k.ctx.createOscillator();
  o.type = 'sawtooth';
  o.connect(g);
  // The slips come at an uneven rate that rises and falls as the wood strains.
  let at = t;
  let rate = 18 + 20 * rand();
  o.frequency.setValueAtTime(rate, t);
  while (at < t + len) {
    rate = Math.max(8, Math.min(70, rate + (rand() - 0.45) * (6 + 30 * rough)));
    at += 0.03 + rand() * 0.05;
    o.frequency.linearRampToValueAtTime(rate, at);
  }
  o.start(t);
  o.stop(t + len + 0.35);
  return t + len + 0.35;
};

/** Trapped air escaping: a few bubbles in quick, uneven succession, bigger air lower, and a soft release at the end. */
const burble = (k: SynthKit, out: AudioNode, t: number, gain: number, p: Record<string, number>, rand: () => number): number => {
  const size = (p.size ?? 5) / 10;
  const n = 3 + Math.round(size * 6 + rand() * 3);
  let at = t;
  let end = t;
  for (let i = 0; i < n; i++) {
    // Trapped air comes out in big, low bubbles, heard further than the air stone's small ones.
    end = Math.max(end, bubble(k, out, at, Math.min(2.5, gain * 2.4 * (0.6 + 0.4 * rand())), Math.min(1, 0.25 + size * 0.7 + rand() * 0.3), rand));
    at += 0.03 + rand() * 0.12 * (1 + i / n);
  }
  return Math.max(end, surface(k, out, at + 0.05, gain, size, rand));
};

/** Plays one cue on `out` at time `t`; returns when it ends. */
export const synthCue = (k: SynthKit, name: CueName, out: AudioNode, t: number, gain: number, p: Record<string, number>): number => {
  const rand = p.seed !== undefined ? seeded(p.seed) : Math.random;
  switch (name) {
    case 'bubble':
      return bubble(k, out, t, gain, p.size ?? 0.4, rand);
    case 'surface':
      return surface(k, out, t, gain, p.size ?? 0.3, rand);
    case 'knock':
      return knock(k, out, t, gain, p.height ?? 0.5, rand);
    case 'thump':
      return thump(k, out, t, gain, rand);
    case 'flake':
      return flake(k, out, t, gain, rand);
    case 'bite':
      return bite(k, out, t, gain, rand);
    case 'whoosh':
      return whoosh(k, out, t, gain, p.size ?? 0.5, rand);
    case 'splash-out':
      return splash(k, out, t, gain, false, p.size ?? 0.5, rand);
    case 'splash-in':
      return splash(k, out, t, gain, true, p.size ?? 0.5, rand);
    case 'pour':
      return pour(k, out, t, gain, rand);
    case 'gurgle':
      return gurgle(k, out, t, gain, rand);
    case 'pop':
      return pop(k, out, t, gain, rand);
    case 'golden':
      return golden(k, out, t, gain);
    case 'jingle':
      return jingle(k, out, t, gain);
    case 'bell':
      return bell(k, out, t, gain, p, rand);
    case 'chime':
      return chime(k, out, t, gain, p, rand);
    case 'music-box':
      return musicBox(k, out, t, gain, p, rand);
    case 'clock':
      return clockTick(k, out, t, gain, p, rand);
    case 'creak':
      return creak(k, out, t, gain, p, rand);
    case 'burble':
      return burble(k, out, t, gain, p, rand);
  }
};
