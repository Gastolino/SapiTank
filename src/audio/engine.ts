/**
 * The audio graph, built once when sound starts. Everything that sounds from
 * inside the tank goes through one underwater bus: a low-pass filter with a
 * little resonance, a short reverb whose impulse response is made once in
 * code, then a compressor and a limiter. Two sub-buses feed it, the front
 * layer and a quieter, darker back layer, and each sound is panned by where it
 * is across the tank. Sounds from outside the tank (a knock on the glass, the
 * pump's motor) take a dry bus with only a gentle tone shaping. Nothing about
 * the muffling is rebuilt per sound.
 *
 *   front ─────────────┐
 *   back ─ darker LP ──┴─ underwater LP ─┬─ dry ──────┐
 *                                        └─ reverb ───┤
 *   dry bus ─ gentle shelves ─────────────────────────┼─ compressor ─ limiter ─ out
 *   (raw: unmuffled, only for measuring) ─────────────┘
 */
import { CUE_GROUP, SOUND_GROUPS } from './director';
import type { Beds, Bus, CueName, SoundGroup } from './director';
import type { SoundMix } from './settings';
import { seeded, synthCue } from './synth';
import type { SynthKit } from './synth';

/** The underwater bus's settings, fixed for the life of the graph. */
export const UNDERWATER = { cutoff: 720, q: 1.1, backCutoff: 470, backGain: 0.55, wet: 0.32, dry: 0.8, reverbSeconds: 0.7 };

/** Noise and impulse responses are made once per sample rate and kept. */
const made = new Map<string, Float32Array[]>();
const once = (key: string, make: () => Float32Array[]): Float32Array[] => {
  let v = made.get(key);
  if (!v) {
    v = make();
    made.set(key, v);
  }
  return v;
};

const white = (n: number, rand: () => number): Float32Array => {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = rand() * 2 - 1;
  return a;
};

/** Pink noise by Paul Kellet's filter: more energy low down, as moving water has. */
const pink = (n: number, rand: () => number): Float32Array => {
  const a = new Float32Array(n);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = rand() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    a[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  return a;
};

const brown = (n: number, rand: () => number): Float32Array => {
  const a = new Float32Array(n);
  let y = 0;
  for (let i = 0; i < n; i++) {
    y = (y + 0.02 * (rand() * 2 - 1)) / 1.02;
    a[i] = y * 3.5;
  }
  return a;
};

/** Loops end where they begin, so a looping buffer does not click: the last few milliseconds fade into the first. */
const seamless = (a: Float32Array, sr: number): Float32Array => {
  const n = Math.min(a.length >> 2, Math.floor(sr * 0.05));
  for (let i = 0; i < n; i++) {
    const w = i / n;
    a[a.length - n + i] = a[a.length - n + i] * (1 - w) + a[i] * w;
  }
  return a;
};

/** The reverb's impulse response: a few milliseconds of silence, then decaying noise that darkens as it fades. Under a second. */
export const impulseResponse = (sr: number, seconds = UNDERWATER.reverbSeconds): Float32Array[] =>
  once(`ir:${sr}:${seconds}`, () => {
    const rand = seeded(1729);
    const n = Math.floor(sr * seconds);
    const pre = Math.floor(sr * 0.006);
    return [0, 1].map(() => {
      const a = new Float32Array(n);
      let y = 0;
      for (let i = pre; i < n; i++) {
        const t = (i - pre) / sr;
        const k = 0.08 + 0.6 * Math.exp(-t / 0.08);
        y += k * (rand() * 2 - 1 - y);
        a[i] = y * Math.exp(-t / 0.17);
      }
      return a;
    });
  });

/** Sparse crackle for a radio's static: clicks of random size, made once. */
const crackle = (n: number, sr: number, rand: () => number): Float32Array => {
  const a = new Float32Array(n);
  let i = 0;
  while (i < n) {
    i += Math.floor(sr * (0.01 + rand() * 0.12));
    const amp = Math.pow(rand(), 2.5) * (rand() < 0.5 ? -1 : 1);
    const len = Math.floor(sr * (0.0005 + rand() * 0.003));
    for (let j = 0; j < len && i + j < n; j++) a[i + j] += amp * (rand() * 2 - 1) * Math.exp(-j / (len * 0.3));
  }
  return a;
};

/** A slow, smooth wander between -1 and 1, for the pump's irregularity. */
const drift = (n: number, sr: number, rand: () => number): Float32Array => {
  const a = new Float32Array(n);
  const waves = [0.13, 0.31, 0.7, 1.9].map((f) => ({ f, p: rand() * Math.PI * 2, a: 0.25 + 0.25 * rand() }));
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let v = 0;
    for (const w of waves) v += w.a * Math.sin(2 * Math.PI * w.f * t + w.p);
    a[i] = Math.max(-1, Math.min(1, v));
  }
  return a;
};

const toBuffer = (ctx: BaseAudioContext, chans: Float32Array[]): AudioBuffer => {
  const b = ctx.createBuffer(chans.length, chans[0].length, ctx.sampleRate);
  chans.forEach((c, i) => b.getChannelData(i).set(c));
  return b;
};

/** A continuous source for something in the tank, such as a radio: whatever is connected to `input` sounds at the thing's place in the water. */
/** The engine's own output level, under the owner's overall level. */
const OUT_GAIN = 0.85;

export interface Channel {
  input: GainNode;
  place(fx: number, z: number): void;
  close(): void;
}

/** A sound playing now, which can be cut short when its voice is taken. */
export interface Voice {
  end: number;
  stop(): void;
}

export class AudioEngine implements SynthKit {
  readonly white: AudioBuffer;
  readonly pink: AudioBuffer;
  readonly brown: AudioBuffer;
  readonly crackle: AudioBuffer;
  readonly drift: AudioBuffer;
  private readonly inputs: Record<Bus | 'raw', GainNode>;
  /** Each group's level, one stage per bus, in front of the bus: the owner's levels from the ME page and KIT. */
  private readonly groups: Record<SoundGroup, Record<Bus, GainNode>>;
  readonly out: GainNode;
  private beds: { water: GainNode; shimmer: GainNode; pump: GainNode; swoosh: GainNode; swooshBand: BiquadFilterNode; swooshPan: StereoPannerNode | null; swooshFront: GainNode; swooshBack: GainNode } | null = null;
  private bedSources: AudioScheduledSourceNode[] = [];

  /**
   * `muffle: false` builds the same graph without the underwater bus's filters and reverb, only to
   * measure what the muffling does; the game always builds it muffled.
   */
  constructor(
    readonly ctx: BaseAudioContext,
    opts: { muffle?: boolean } = {},
  ) {
    const sr = ctx.sampleRate;
    const [w, p, b, c, d] = once(`noise:${sr}`, () => {
      const rand = seeded(42);
      return [seamless(white(sr * 2, rand), sr), seamless(pink(sr * 4, rand), sr), seamless(brown(sr * 4, rand), sr), crackle(sr * 3, sr, rand), seamless(drift(sr * 8, sr, rand), sr)];
    });
    this.white = toBuffer(ctx, [w]);
    this.pink = toBuffer(ctx, [p]);
    this.brown = toBuffer(ctx, [b]);
    this.crackle = toBuffer(ctx, [c]);
    this.drift = toBuffer(ctx, [d]);

    // The end of the chain: a gentle compressor, then a limiter, so nothing is harsh and nothing clips.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.2;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -3;
    limit.knee.value = 0;
    limit.ratio.value = 20;
    limit.attack.value = 0.001;
    limit.release.value = 0.1;
    this.out = ctx.createGain();
    this.out.gain.value = OUT_GAIN;
    comp.connect(limit).connect(this.out).connect(ctx.destination);

    // The underwater bus.
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = UNDERWATER.cutoff;
    lp.Q.value = UNDERWATER.q;
    const verb = ctx.createConvolver();
    verb.buffer = toBuffer(ctx, impulseResponse(sr));
    const wet = ctx.createGain();
    wet.gain.value = UNDERWATER.wet;
    const dryPart = ctx.createGain();
    dryPart.gain.value = UNDERWATER.dry;
    lp.connect(dryPart).connect(comp);
    lp.connect(verb).connect(wet).connect(comp);
    const front = ctx.createGain();
    const back = ctx.createGain();
    const backLp = ctx.createBiquadFilter();
    backLp.type = 'lowpass';
    backLp.frequency.value = UNDERWATER.backCutoff;
    backLp.Q.value = 0.5;
    const backGain = ctx.createGain();
    backGain.gain.value = UNDERWATER.backGain;
    if (opts.muffle === false) {
      front.connect(comp);
      back.connect(backGain).connect(comp);
    } else {
      front.connect(lp);
      back.connect(backLp).connect(backGain).connect(lp);
    }

    // The dry bus: a little off the top and the bottom, nothing more.
    const dry = ctx.createGain();
    const hs = ctx.createBiquadFilter();
    hs.type = 'highshelf';
    hs.frequency.value = 5000;
    hs.gain.value = -6;
    const ls = ctx.createBiquadFilter();
    ls.type = 'lowshelf';
    ls.frequency.value = 90;
    ls.gain.value = -4;
    dry.connect(hs).connect(ls).connect(comp);

    const raw = ctx.createGain();
    raw.connect(comp);
    this.inputs = { front, back, dry, raw };
    const stage = (to: AudioNode) => {
      const g = ctx.createGain();
      g.connect(to);
      return g;
    };
    this.groups = Object.fromEntries(SOUND_GROUPS.map((g) => [g, { front: stage(front), back: stage(back), dry: stage(dry) }])) as Record<
      SoundGroup,
      Record<Bus, GainNode>
    >;
  }

  /** Where a group's sound enters a bus: through the group's level. 'raw' skips both, only to measure. */
  private groupIn(group: SoundGroup, bus: Bus | 'raw'): GainNode {
    return bus === 'raw' ? this.inputs.raw : this.groups[group][bus];
  }

  /** Sets the owner's levels: the whole tank, and each group; changes ease in over a moment so nothing clicks. */
  setMix(mix: SoundMix, t = this.ctx.currentTime): void {
    this.out.gain.setTargetAtTime(OUT_GAIN * mix.master, t, 0.05);
    for (const g of SOUND_GROUPS) for (const b of ['front', 'back', 'dry'] as const) this.groups[g][b].gain.setTargetAtTime(mix[g], t, 0.05);
  }

  /** The input of a bus. 'raw' skips the muffling, and is used only to measure what the muffling does. */
  input(bus: Bus | 'raw'): GainNode {
    return this.inputs[bus];
  }

  /** A panner for a place across the tank, or a plain gain where the browser has no stereo panner. */
  private panner(fx: number, to: AudioNode): AudioNode {
    const ctx = this.ctx as BaseAudioContext & { createStereoPanner?: () => StereoPannerNode };
    if (!ctx.createStereoPanner) return to;
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, (fx * 2 - 1) * 0.8));
    p.connect(to);
    return p;
  }

  /** Plays one cue at time `t` on the audio clock, through its bus at its place. */
  play(name: CueName, bus: Bus | 'raw', fx: number, gain: number, params: Record<string, number>, t: number): Voice {
    const ctx = this.ctx;
    const into = this.groupIn(CUE_GROUP[name], bus);
    const pan = this.panner(fx, into);
    const vg = ctx.createGain();
    vg.gain.value = 1;
    vg.connect(pan);
    const end = synthCue(this, name, vg, Math.max(t, ctx.currentTime), gain, params);
    // The voice's nodes let go of the bus once it has ended, so they can be collected.
    const done = ctx.createConstantSource ? ctx.createConstantSource() : null;
    if (done) {
      done.offset.value = 0;
      done.connect(vg);
      done.onended = () => {
        vg.disconnect();
        if (pan !== into) pan.disconnect();
      };
      done.start(t);
      done.stop(end + 0.1);
    }
    return {
      end,
      stop: () => {
        const now = ctx.currentTime;
        vg.gain.cancelScheduledValues(now);
        vg.gain.setValueAtTime(vg.gain.value, now);
        vg.gain.linearRampToValueAtTime(0, now + 0.03);
      },
    };
  }

  /** Starts the continuous sounds: the water's bed, the pump's motor, and the swoosh that follows the fish. */
  startBeds(t = this.ctx.currentTime): void {
    if (this.beds) return;
    const ctx = this.ctx;
    const loop = (buf: AudioBuffer, to: AudioNode, offset: number, rate = 1) => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.playbackRate.value = rate;
      s.connect(to);
      s.start(t, offset % buf.duration);
      this.bedSources.push(s);
      return s;
    };
    const osc = (type: OscillatorType, f: number, to: AudioNode) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.connect(to);
      o.start(t);
      this.bedSources.push(o);
      return o;
    };
    // The water: low noise in the back of the tank, with a faint brighter shimmer at the front.
    const water = ctx.createGain();
    water.gain.value = 0;
    const wl = ctx.createBiquadFilter();
    wl.type = 'lowpass';
    wl.frequency.value = 380;
    wl.Q.value = 0.3;
    wl.connect(water).connect(this.panner(0.5, this.groups.water.back));
    loop(this.pink, wl, 0);
    const shimmer = ctx.createGain();
    shimmer.gain.value = 0;
    const sb = ctx.createBiquadFilter();
    sb.type = 'bandpass';
    sb.frequency.value = 1000;
    sb.Q.value = 0.6;
    sb.connect(shimmer).connect(this.panner(0.45, this.groups.water.front));
    loop(this.pink, sb, 1.7);

    // The air pump's little motor, outside the tank by the air stone: a low buzz with harmonics that wanders a little, and the rattle of its diaphragm.
    const pump = ctx.createGain();
    pump.gain.value = 0;
    const pumpOut = this.panner(0.85, this.groups.water.dry);
    pump.connect(pumpOut);
    const motor = ctx.createGain();
    motor.gain.value = 0.7;
    const ml = ctx.createBiquadFilter();
    ml.type = 'lowpass';
    ml.frequency.value = 420;
    ml.Q.value = 0.8;
    const mh = ctx.createBiquadFilter();
    mh.type = 'highpass';
    mh.frequency.value = 70;
    mh.connect(ml).connect(motor).connect(pump);
    const a = osc('sawtooth', 100, mh);
    const b = osc('sawtooth', 100.35, mh);
    const sub = ctx.createGain();
    sub.gain.value = 0.5;
    sub.connect(mh);
    osc('square', 50.1, sub);
    // The wander: the motor's speed and loudness drift slowly.
    const wander = ctx.createGain();
    wander.gain.value = 1.2;
    wander.connect(a.frequency);
    wander.connect(b.frequency);
    const swell = ctx.createGain();
    swell.gain.value = 0.18;
    swell.connect(motor.gain);
    const dsrc = loop(this.drift, wander, 0);
    dsrc.connect(swell);
    const rattle = ctx.createGain();
    rattle.gain.value = 0;
    const rb = ctx.createBiquadFilter();
    rb.type = 'bandpass';
    rb.frequency.value = 1700;
    rb.Q.value = 2.5;
    rb.connect(rattle).connect(pump);
    loop(this.white, rb, 0.3);
    const flutter = ctx.createGain();
    flutter.gain.value = 0.05;
    flutter.connect(rattle.gain);
    osc('square', 100, flutter);

    // The swoosh: band-passed noise that follows the fish, between the front and back layers by its depth.
    const swoosh = ctx.createGain();
    swoosh.gain.value = 0;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 900;
    band.Q.value = 0.9;
    const swooshPan = (ctx as BaseAudioContext & { createStereoPanner?: () => StereoPannerNode }).createStereoPanner?.() ?? null;
    const sf = ctx.createGain();
    const sbk = ctx.createGain();
    sbk.gain.value = 0;
    sf.connect(this.groups.fish.front);
    sbk.connect(this.groups.fish.back);
    band.connect(swoosh);
    if (swooshPan) {
      swoosh.connect(swooshPan);
      swooshPan.connect(sf);
      swooshPan.connect(sbk);
    } else {
      swoosh.connect(sf);
      swoosh.connect(sbk);
    }
    loop(this.pink, band, 2.9);
    this.beds = { water, shimmer, pump, swoosh, swooshBand: band, swooshPan, swooshFront: sf, swooshBack: sbk };
  }

  /** Eases the continuous sounds toward their levels for this frame. */
  setBeds(beds: Beds, t = this.ctx.currentTime): void {
    const b = this.beds;
    if (!b) return;
    const ease = (p: AudioParam, v: number, tc = 0.12) => p.setTargetAtTime(v, t, tc);
    ease(b.water.gain, 0.035 * beds.water, 0.8);
    ease(b.shimmer.gain, 0.006 * beds.water, 0.8);
    ease(b.pump.gain, 0.009 * beds.pump, 0.5);
    ease(b.swoosh.gain, 0.18 * beds.swoosh.gain, 0.06);
    ease(b.swooshBand.frequency, beds.swoosh.freq, 0.2);
    ease(b.swooshBand.Q, beds.swoosh.q, 0.2);
    if (b.swooshPan) ease(b.swooshPan.pan, Math.max(-1, Math.min(1, (beds.swoosh.fx * 2 - 1) * 0.8)), 0.1);
    ease(b.swooshFront.gain, 1 - beds.swoosh.back, 0.2);
    ease(b.swooshBack.gain, beds.swoosh.back, 0.2);
  }

  /** A continuous source at a place in the tank, as a radio is; its input sounds there until it is closed. */
  channel(fx: number, z: number): Channel {
    const ctx = this.ctx;
    const input = ctx.createGain();
    const pan = (ctx as BaseAudioContext & { createStereoPanner?: () => StereoPannerNode }).createStereoPanner?.() ?? null;
    const front = ctx.createGain();
    const back = ctx.createGain();
    front.connect(this.groups.things.front);
    back.connect(this.groups.things.back);
    const mid = pan ?? input;
    if (pan) input.connect(pan);
    mid.connect(front);
    mid.connect(back);
    const place = (x: number, k: number) => {
      const t = ctx.currentTime;
      const depth = Math.min(1, Math.max(0, k));
      if (pan) pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, (x * 2 - 1) * 0.8)), t, 0.1);
      front.gain.setTargetAtTime(1 - depth, t, 0.1);
      back.gain.setTargetAtTime(depth, t, 0.1);
    };
    front.gain.value = 1 - Math.min(1, Math.max(0, z));
    back.gain.value = Math.min(1, Math.max(0, z));
    place(fx, z);
    return {
      input,
      place,
      close: () => {
        input.disconnect();
        pan?.disconnect();
        front.disconnect();
        back.disconnect();
      },
    };
  }
}

/** A radio's static: hiss with a slow flutter, crackle, and tuning whistles that drift. Its `step` moves the whistles; call it now and then. */
export const radioStatic = (
  e: AudioEngine,
  into: AudioNode,
  level = 1,
  whistles = true,
): { step: (rand: () => number, at?: number) => void; stop: () => void } => {
  const ctx = e.ctx;
  const t = ctx.currentTime;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0, t);
  out.gain.linearRampToValueAtTime(level, t + 0.4);
  // A small speaker: no deep bass, no sparkle.
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 300;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 3400;
  out.connect(hp).connect(lp).connect(into);
  const sources: AudioScheduledSourceNode[] = [];
  const hiss = ctx.createGain();
  hiss.gain.value = 0.16;
  const hb = ctx.createBiquadFilter();
  hb.type = 'bandpass';
  hb.frequency.value = 1700;
  hb.Q.value = 0.45;
  hb.connect(hiss).connect(out);
  const n = ctx.createBufferSource();
  n.buffer = e.white;
  n.loop = true;
  n.connect(hb);
  const flutter = ctx.createGain();
  flutter.gain.value = 0.04;
  flutter.connect(hiss.gain);
  const f = ctx.createBufferSource();
  f.buffer = e.drift;
  f.loop = true;
  f.playbackRate.value = 3;
  f.connect(flutter);
  const c = ctx.createBufferSource();
  c.buffer = e.crackle;
  c.loop = true;
  const cg = ctx.createGain();
  cg.gain.value = 0.5;
  c.connect(cg).connect(out);
  const whistle = ctx.createOscillator();
  whistle.type = 'sine';
  whistle.frequency.value = 900;
  const wg = ctx.createGain();
  wg.gain.value = 0;
  whistle.connect(wg).connect(out);
  for (const s of [n, f, c, whistle]) {
    s.start(t);
    sources.push(s);
  }
  return {
    step: (rand, at = ctx.currentTime) => {
      if (!whistles) return;
      // A whistle drifts in and out as if the dial wandered past a station.
      whistle.frequency.setTargetAtTime(400 + 2200 * rand(), at, 0.8 + rand());
      wg.gain.setTargetAtTime(rand() < 0.45 ? 0.012 + 0.02 * rand() : 0, at, 0.5);
    },
    stop: () => {
      const now = ctx.currentTime;
      out.gain.cancelScheduledValues(now);
      out.gain.setTargetAtTime(0, now, 0.05);
      for (const s of sources) s.stop(now + 0.3);
      setTimeout(() => out.disconnect(), 400);
    },
  };
};

/**
 * Tank FM, the radio's own station: music composed in code as it plays, on
 * soft tones, so a radio has something to play where no station can be
 * reached. `step` schedules the next notes; call it every frame.
 */
export const tankFm = (e: AudioEngine, into: AudioNode, seed = 1): { step: (now?: number) => void; stop: () => void } => {
  const ctx = e.ctx;
  const rand = seeded(seed);
  const out = ctx.createGain();
  out.gain.value = 0.9;
  out.connect(into);
  const beat = 60 / 84;
  // A gentle loop of chords: I, vi, IV, V in C, two bars each, with a bass and a wandering pentatonic tune.
  const chords = [
    [0, 4, 7],
    [9, 12, 16],
    [5, 9, 12],
    [7, 11, 14],
  ];
  const root = 261.63;
  const hz = (st: number) => root * Math.pow(2, st / 12);
  let next = ctx.currentTime + 0.1;
  let n = 0;
  let melody = 7;
  const note = (type: OscillatorType, f: number, t: number, len: number, peak: number) => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    g.connect(out);
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.connect(g);
    o.start(t);
    o.stop(t + len + 0.05);
  };
  let stopped = false;
  return {
    step: (now = ctx.currentTime) => {
      if (stopped) return;
      next = Math.max(next, now);
      while (next < now + 0.4) {
        const chord = chords[Math.floor(n / 8) % chords.length];
        if (n % 4 === 0) note('triangle', hz(chord[0] - 12), next, beat * 3.5, 0.12);
        note('sine', hz(chord[(n >> 1) % 3]), next, beat * 1.2, 0.05);
        if (rand() < 0.55) {
          const pent = [0, 2, 4, 7, 9, 12, 14, 16];
          melody = Math.max(0, Math.min(pent.length - 1, melody + (rand() < 0.5 ? -1 : 1)));
          note('sine', hz(pent[melody] + 12), next, beat * (rand() < 0.3 ? 1.8 : 0.9), 0.07);
        }
        next += beat / 2;
        n++;
      }
    },
    stop: () => {
      stopped = true;
      const now = ctx.currentTime;
      out.gain.setTargetAtTime(0, now, 0.05);
      setTimeout(() => out.disconnect(), 400);
    },
  };
};
