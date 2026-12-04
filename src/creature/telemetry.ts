/**
 * Records what the fish's body and brain do, so the developer report can show
 * whether the fish looks alive or has fallen into a pattern. The same
 * compact log is what the mind layer (Claude) will later read to notice a
 * predictable fish, as the design record describes.
 */
import type { BehaviourId } from './brain';
import type { FishBody } from './body';

/** Behaviours the brain chooses by score; the variety measure is relative to these. */
export const REPERTOIRE: readonly BehaviourId[] = [
  'cruise',
  'rest',
  'investigate',
  'forage',
  'eat',
  'beg',
  'hide',
  'greet',
  'follow',
  'bubbles',
  'patrol',
  'sulk',
  'surface',
];

export type TelemetryEventKind = 'startled' | 'curious' | 'ignored' | 'ate' | 'refused' | 'surfaced' | 'popped';

interface Sample {
  t: number;
  b: BehaviourId;
  /** Head position in tank pixels. */
  x: number;
  y: number;
  /** Position as fractions of the swimmable area, so the grid survives a resize. */
  fx: number;
  fy: number;
  v: number;
  night: boolean;
}

interface Bout {
  id: BehaviourId;
  start: number;
  end: number;
}

export interface Area {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface BehaviourStats {
  /** Seconds of observation in the window. */
  seconds: number;
  shares: { id: BehaviourId; share: number; seconds: number }[];
  switches: number;
  switchesPerMin: number;
  /** Mean length of the bouts that ended inside the window, in seconds. */
  meanBout: number;
  longestBout: { id: BehaviourId; seconds: number } | null;
  /** Shannon entropy of the time shares divided by the entropy of the whole repertoire: 0 is one act, 1 all thirteen equally. */
  variety: number;
  distinct: number;
  topTransitions: { from: BehaviourId; to: BehaviourId; count: number }[];
  /** Share of three-behaviour sequences that repeat one seen earlier in the window. */
  repeatRate: number;
  trigrams: number;
  cols: number;
  rows: number;
  /** Share of time spent in each cell of the tank, row by row from the surface. */
  heat: number[];
  /** Share of cells the fish visited for at least a quarter of an even share of the time. */
  spread: number;
  bodyLengthsPerMin: number;
  burstsPerMin: number;
  meanSpeed: number;
  /** Share of time with the head almost still (under half a pixel per second). */
  stillShare: number;
  /** Share of night-time samples spent resting, or null without night samples. */
  nightRestShare: number | null;
  events: Record<TelemetryEventKind, number>;
}

const SAMPLE_EVERY = 0.5;
const MAX_SAMPLES = 2400;
const MAX_BOUTS = 600;
const MAX_EVENTS = 800;
const MAX_BURSTS = 3000;
export const GRID_COLS = 6;
export const GRID_ROWS = 4;

export class Telemetry {
  startedAt = 0;
  private now = 0;
  private samples: Sample[] = [];
  private bouts: Bout[] = [];
  private bursts: number[] = [];
  private events: { t: number; kind: TelemetryEventKind }[] = [];
  private current: Bout | null = null;
  private sampleTimer = 0;
  private wasBursting = false;
  private lastLength = 10;

  reset(time: number): void {
    this.startedAt = time;
    this.now = time;
    this.samples = [];
    this.bouts = [];
    this.bursts = [];
    this.events = [];
    this.current = null;
    this.sampleTimer = 0;
    this.wasBursting = false;
  }

  /** Called once per frame after the body has moved. */
  frame(dt: number, time: number, behaviour: BehaviourId, body: FishBody, area: Area, night: boolean): void {
    this.now = time;
    this.lastLength = body.length;
    if (!this.current || this.current.id !== behaviour) {
      if (this.current) {
        this.current.end = time;
        this.bouts.push(this.current);
        if (this.bouts.length > MAX_BOUTS) this.bouts.splice(0, this.bouts.length - MAX_BOUTS);
      }
      this.current = { id: behaviour, start: time, end: time };
    }
    this.current.end = time;
    const bursting = body.burst > 0;
    if (bursting && !this.wasBursting) {
      this.bursts.push(time);
      if (this.bursts.length > MAX_BURSTS) this.bursts.splice(0, this.bursts.length - MAX_BURSTS);
    }
    this.wasBursting = bursting;
    this.sampleTimer -= dt;
    if (this.sampleTimer <= 0) {
      this.sampleTimer += SAMPLE_EVERY;
      if (this.sampleTimer < 0) this.sampleTimer = SAMPLE_EVERY;
      const w = Math.max(1, area.right - area.left);
      const h = Math.max(1, area.bottom - area.top);
      this.samples.push({
        t: time,
        b: behaviour,
        x: body.x,
        y: body.y,
        fx: Math.min(0.9999, Math.max(0, (body.x - area.left) / w)),
        fy: Math.min(0.9999, Math.max(0, (body.y - area.top) / h)),
        v: body.speed,
        night,
      });
      if (this.samples.length > MAX_SAMPLES) this.samples.splice(0, this.samples.length - MAX_SAMPLES);
    }
  }

  event(kind: TelemetryEventKind, time = this.now): void {
    this.events.push({ t: time, kind });
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
  }

  /** Seconds observed since the last reset. */
  get observed(): number {
    return Math.max(0, this.now - this.startedAt);
  }

  /** Statistics over the last `windowSec` seconds, or the whole record when omitted. */
  stats(windowSec?: number): BehaviourStats {
    const from = windowSec === undefined ? this.startedAt : Math.max(this.startedAt, this.now - windowSec);
    const span = Math.max(1e-6, this.now - from);
    const samples = this.samples.filter((x) => x.t >= from);
    const allBouts = this.current ? [...this.bouts, this.current] : [...this.bouts];
    const bouts = allBouts.filter((b) => b.end > from);

    // Time in each behaviour, clipped to the window.
    const timeIn = new Map<BehaviourId, number>();
    for (const b of bouts) {
      const d = Math.max(0, b.end - Math.max(b.start, from));
      timeIn.set(b.id, (timeIn.get(b.id) ?? 0) + d);
    }
    const total = [...timeIn.values()].reduce((a, b) => a + b, 0) || 1e-6;
    const shares = [...timeIn.entries()]
      .map(([id, seconds]) => ({ id, seconds, share: seconds / total }))
      .sort((a, b) => b.seconds - a.seconds);
    let entropy = 0;
    for (const x of shares) if (x.share > 0) entropy -= x.share * Math.log(x.share);
    const variety = entropy / Math.log(REPERTOIRE.length);

    // Switches and transitions inside the window.
    const seq = bouts.map((b) => b.id);
    const switches = Math.max(0, seq.length - 1);
    const pairs = new Map<string, number>();
    for (let i = 1; i < seq.length; i++) {
      const k = `${seq[i - 1]}>${seq[i]}`;
      pairs.set(k, (pairs.get(k) ?? 0) + 1);
    }
    const topTransitions = [...pairs.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k, count]) => {
        const [fromId, toId] = k.split('>') as [BehaviourId, BehaviourId];
        return { from: fromId, to: toId, count };
      });
    const seen = new Set<string>();
    let repeats = 0;
    let trigrams = 0;
    for (let i = 0; i + 2 < seq.length; i++) {
      const k = `${seq[i]}>${seq[i + 1]}>${seq[i + 2]}`;
      trigrams += 1;
      if (seen.has(k)) repeats += 1;
      seen.add(k);
    }
    const ended = bouts.filter((b) => b !== this.current && b.start >= from);
    const meanBout = ended.length ? ended.reduce((a, b) => a + (b.end - b.start), 0) / ended.length : 0;
    let longestBout: BehaviourStats['longestBout'] = null;
    for (const b of bouts) {
      const d = b.end - Math.max(b.start, from);
      if (!longestBout || d > longestBout.seconds) longestBout = { id: b.id, seconds: d };
    }

    // Where the fish spent its time.
    const heat = new Array(GRID_COLS * GRID_ROWS).fill(0);
    for (const x of samples) heat[Math.floor(x.fy * GRID_ROWS) * GRID_COLS + Math.floor(x.fx * GRID_COLS)] += 1;
    const n = samples.length || 1;
    for (let i = 0; i < heat.length; i++) heat[i] /= n;
    const even = 1 / heat.length;
    const spread = samples.length ? heat.filter((v) => v >= even / 4).length / heat.length : 0;

    // Movement.
    let path = 0;
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1];
      const b = samples[i];
      if (b.t - a.t > SAMPLE_EVERY * 3) continue;
      path += Math.hypot(b.x - a.x, b.y - a.y);
    }
    const meanSpeed = samples.length ? samples.reduce((a, x) => a + x.v, 0) / samples.length : 0;
    const stillShare = samples.length ? samples.filter((x) => x.v < 0.5).length / samples.length : 0;
    const nights = samples.filter((x) => x.night);
    const nightRestShare = nights.length ? nights.filter((x) => x.b === 'rest').length / nights.length : null;
    const bursts = this.bursts.filter((t) => t >= from).length;

    const events = { startled: 0, curious: 0, ignored: 0, ate: 0, refused: 0, surfaced: 0, popped: 0 } as Record<TelemetryEventKind, number>;
    for (const e of this.events) if (e.t >= from) events[e.kind] += 1;

    return {
      seconds: span,
      shares,
      switches,
      switchesPerMin: (switches / span) * 60,
      meanBout,
      longestBout,
      variety,
      distinct: shares.length,
      topTransitions,
      repeatRate: trigrams ? repeats / trigrams : 0,
      trigrams,
      cols: GRID_COLS,
      rows: GRID_ROWS,
      heat,
      spread,
      bodyLengthsPerMin: (path / Math.max(1, this.lastLength) / span) * 60,
      burstsPerMin: (bursts / span) * 60,
      meanSpeed,
      stillShare,
      nightRestShare,
      events,
    };
  }
}
