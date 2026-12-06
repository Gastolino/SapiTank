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

export type TelemetryEventKind = 'startled' | 'curious' | 'ignored' | 'ate' | 'refused' | 'surfaced' | 'popped' | 'burst' | 'nudged' | 'rode' | 'built' | 'leapt';

/** Posture of a still fish: 0 moving, 1 level, 2 tilted, 3 nose up, 4 nose down. */
type Pose = 0 | 1 | 2 | 3 | 4;

interface Sample {
  t: number;
  b: BehaviourId;
  pose: Pose;
  /** Whether time ran at normal speed when the sample was taken. */
  live: boolean;
  /** Head position in tank pixels. */
  x: number;
  y: number;
  /** Position as fractions of the swimmable area, so the grid survives a resize. */
  fx: number;
  fy: number;
  v: number;
  night: boolean;
  /** Depth: 0 the front layer, 1 the back layer, above 1 inside a hole. */
  z: number;
}

interface Bout {
  id: BehaviourId;
  start: number;
  end: number;
  /** What started the bout: the end of the last one, a stronger urge, or the owner. */
  cause: string;
}

/** Bout causes that come from the owner rather than the fish. */
const OWNER_CAUSES = new Set(['tap-fright', 'tap-curious', 'drag', 'game']);

export interface Area {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface FoodEpisode {
  /** When new food entered the water, in page seconds. */
  t0: number;
  /** Seconds until the fish set off to eat, or null if it never did. */
  noticed: number | null;
  /** Seconds until its first bite, or null if it never ate. */
  bite: number | null;
  closed: boolean;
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
  /** Share of the window's samples taken while the tank was dark. */
  nightShare: number;
  /** True when older acts had fallen out of the record, so the figures start later than the window asked. */
  clipped: boolean;
  events: Record<TelemetryEventKind, number>;
  /** Behaviours seen since the record began, in the order first seen. */
  seen: BehaviourId[];
  foodEpisodes: number;
  /** Median seconds from food entering the water to the fish setting off, and to its first bite. */
  noticeMedian: number | null;
  biteMedian: number | null;
  /** Food episodes in which the fish never ate. */
  foodIgnored: number;
  bumpsPerMin: number;
  /** Stretches of two seconds or more in which the fish was asked to swim but did not move. */
  stalls: number;
  /** The repeat rate expected by chance from the same behaviours in shuffled order. */
  repeatChance: number;
  /** The longest run of one short cycle repeated back to back, if it repeated three times or more. */
  cycle: { pattern: BehaviourId[]; times: number } | null;
  /** Share of time in bouts the owner started (taps, drags, games). */
  ownerLed: number;
  /** The behaviour most often cut short by a stronger urge, with counts. */
  cutShort: { id: BehaviourId; cut: number; of: number } | null;
  /** Posture of the still fish while resting, hiding or sulking: shares of level, tilted, nose up and nose down. */
  posture: { level: number; tilted: number; up: number; down: number; samples: number };
  circlesPerMin: number;
  /** Share of samples taken while time ran at normal speed. */
  liveShare: number;
  /** Turns through the depth, a minute. */
  flipsPerMin: number;
  /** Share of the window spent in the back layer, and inside a hole. */
  backShare: number;
  insideShare: number;
  /** Times the fish went into a hole in the window, and its longest stay in seconds. */
  holeVisits: number;
  longestStay: number;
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
  private seenAt = new Map<BehaviourId, number>();
  private episodes: FoodEpisode[] = [];
  private maxPelletId = 0;
  private bumpTimes: number[] = [];
  private lastBumps = -1;
  private stallTimes: number[] = [];
  private stallTimer = 0;
  private stalled = false;
  private prev: { x: number; y: number } | null = null;
  private turn = 0;
  private lastHeading: number | null = null;
  private circleTimes: number[] = [];
  private flipTimes: number[] = [];
  private lastFlips = -1;
  /** Whether old bouts have fallen out of the record since the last reset. */
  private boutsDropped = false;

  reset(time: number): void {
    this.startedAt = time;
    this.now = time;
    this.samples = [];
    this.bouts = [];
    this.boutsDropped = false;
    this.bursts = [];
    this.events = [];
    this.current = null;
    this.sampleTimer = 0;
    this.wasBursting = false;
    this.seenAt = new Map();
    this.episodes = [];
    this.bumpTimes = [];
    this.lastBumps = -1;
    this.stallTimes = [];
    this.stallTimer = 0;
    this.stalled = false;
    this.prev = null;
    this.turn = 0;
    this.lastHeading = null;
    this.circleTimes = [];
    this.flipTimes = [];
    this.lastFlips = -1;
  }

  /** Called each frame with the ids of the pellets in the water, to time reactions to food. */
  pellets(time: number, ids: number[]): void {
    const open = this.episodes.length && !this.episodes[this.episodes.length - 1].closed ? this.episodes[this.episodes.length - 1] : null;
    let newest = 0;
    for (const id of ids) if (id > newest) newest = id;
    if (newest > this.maxPelletId) {
      this.maxPelletId = newest;
      if (!open) {
        this.episodes.push({ t0: time, noticed: null, bite: null, closed: false });
        if (this.episodes.length > 60) this.episodes.shift();
      }
    }
    const current = this.episodes[this.episodes.length - 1];
    if (current && !current.closed && (!ids.length || time - current.t0 > 90)) current.closed = true;
  }

  /**
   * Called once per frame after the body has moved. `want` is the speed the
   * brain asked for, `cause` what started the current behaviour, and `speed`
   * the client's time speed.
   */
  frame(dt: number, time: number, behaviour: BehaviourId, body: FishBody, area: Area, night: boolean, want = 0, cause = 'done', speed = 1): void {
    this.now = time;
    this.lastLength = body.length;
    // Full turns of the heading within a bout: a fish turning circles reads as a machine.
    const heading = body.heading ?? 0;
    // A turn through the depth mirrors the heading at once; that is not part of a circle.
    const flips = body.flips ?? 0;
    if (this.lastFlips >= 0 && flips !== this.lastFlips) {
      for (let i = this.lastFlips; i < flips; i++) this.flipTimes.push(time);
      if (this.flipTimes.length > 2000) this.flipTimes.splice(0, this.flipTimes.length - 2000);
      this.turn = 0;
      this.lastHeading = heading;
    }
    this.lastFlips = flips;
    if (body.flipping) {
      // Mid-turn the heading is mirrored, which is not part of a circle.
      this.lastHeading = heading;
      this.turn = 0;
    }
    if (this.lastHeading !== null) {
      let d = heading - this.lastHeading;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.turn += d;
      if (Math.abs(this.turn) >= Math.PI * 2) {
        this.circleTimes.push(time);
        if (this.circleTimes.length > 1000) this.circleTimes.shift();
        this.turn -= Math.sign(this.turn) * Math.PI * 2;
      }
    }
    this.lastHeading = heading;
    if (!this.seenAt.has(behaviour)) this.seenAt.set(behaviour, time);
    const episode = this.episodes[this.episodes.length - 1];
    if (episode && !episode.closed && episode.noticed === null && behaviour === 'eat') episode.noticed = time - episode.t0;
    const bumps = body.bumps ?? 0;
    if (this.lastBumps >= 0) for (let i = this.lastBumps; i < bumps; i++) this.bumpTimes.push(time);
    if (this.bumpTimes.length > 2000) this.bumpTimes.splice(0, this.bumpTimes.length - 2000);
    this.lastBumps = bumps;
    // A stall: the brain asks for half its cruising speed or more, and the head barely moves for two seconds.
    const cruise = body.cruise ?? 10;
    if (this.prev && want >= cruise * 0.5) {
      const moved = Math.hypot(body.x - this.prev.x, body.y - this.prev.y);
      this.stallTimer = moved < want * 0.15 * dt ? this.stallTimer + dt : 0;
    } else this.stallTimer = 0;
    if (this.stallTimer >= 2 && !this.stalled) {
      this.stalled = true;
      this.stallTimes.push(time);
    }
    if (this.stallTimer === 0) this.stalled = false;
    this.prev = { x: body.x, y: body.y };
    if (!this.current || this.current.id !== behaviour) {
      if (this.current) {
        this.current.end = time;
        this.bouts.push(this.current);
        if (this.bouts.length > MAX_BOUTS) {
          this.bouts.splice(0, this.bouts.length - MAX_BOUTS);
          this.boutsDropped = true;
        }
      }
      this.current = { id: behaviour, start: time, end: time, cause };
      this.turn = 0;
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
      let pose: Pose = 0;
      const cruise = body.cruise ?? 10;
      if (body.speed < cruise * 0.1 && (behaviour === 'rest' || behaviour === 'hide' || behaviour === 'sulk')) {
        const sin = Math.sin(heading);
        const pitch = Math.asin(Math.min(1, Math.abs(sin)));
        pose = pitch < Math.PI / 9 ? 1 : pitch < Math.PI / 4 ? 2 : sin < 0 ? 3 : 4;
      }
      this.samples.push({
        t: time,
        b: behaviour,
        pose,
        live: speed === 1,
        x: body.x,
        y: body.y,
        fx: Math.min(0.9999, Math.max(0, (body.x - area.left) / w)),
        fy: Math.min(0.9999, Math.max(0, (body.y - area.top) / h)),
        v: body.speed,
        night,
        z: body.z ?? 0,
      });
      if (this.samples.length > MAX_SAMPLES) this.samples.splice(0, this.samples.length - MAX_SAMPLES);
    }
  }

  event(kind: TelemetryEventKind, time = this.now): void {
    if (kind === 'ate') {
      const e = this.episodes[this.episodes.length - 1];
      if (e && !e.closed && e.bite === null) e.bite = time - e.t0;
    }
    this.events.push({ t: time, kind });
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
  }

  /** The creature's clock at the last frame, in page seconds. */
  get clock(): number {
    return this.now;
  }

  /** Where the fish was over the last seconds, one entry every two seconds, oldest first. */
  trail(seconds = 20): string[] {
    const from = this.now - seconds;
    const out: string[] = [];
    let last = -Infinity;
    for (const x of this.samples) {
      if (x.t < from || x.t - last < 2) continue;
      last = x.t;
      out.push(`T-${Math.round(this.now - x.t)}S ${x.b.toUpperCase()} ${x.fx.toFixed(2)},${x.fy.toFixed(2)}`);
    }
    return out;
  }

  /**
   * An ethogram: for the behaviours that took at least 2% of the window, one row
   * each, with a cell per column set when the behaviour held at least half of it.
   */
  timeline(windowSec: number, columns: number): { rows: { id: BehaviourId; cells: boolean[] }[]; secondsPerCell: number } {
    const from = Math.max(this.startedAt, this.now - windowSec);
    const span = Math.max(1, this.now - from);
    const per = span / columns;
    const samples = this.samples.filter((x) => x.t >= from);
    const counts = new Map<BehaviourId, number>();
    for (const x of samples) counts.set(x.b, (counts.get(x.b) ?? 0) + 1);
    const ids = [...counts.entries()]
      .filter(([, n]) => n / Math.max(1, samples.length) >= 0.02)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 7)
      .map(([id]) => id);
    const rows = ids.map((id) => ({ id, cells: new Array(columns).fill(false) as boolean[] }));
    for (let c = 0; c < columns; c++) {
      const t0 = from + c * per;
      const inCell = samples.filter((x) => x.t >= t0 && x.t < t0 + per);
      if (!inCell.length) continue;
      for (const row of rows) row.cells[c] = inCell.filter((x) => x.b === row.id).length * 2 >= inCell.length;
    }
    return { rows, secondsPerCell: per };
  }

  /** Seconds observed since the last reset. */
  get observed(): number {
    return Math.max(0, this.now - this.startedAt);
  }

  /**
   * Statistics over the last `windowSec` seconds, or the whole record when omitted.
   * The record keeps the last 600 acts, so a window reaching further back starts
   * where the kept acts start. Figures drawn from position samples (where it
   * swam, posture, speed) cover at most the last twenty minutes.
   */
  stats(windowSec?: number): BehaviourStats {
    const asked = windowSec === undefined ? this.startedAt : Math.max(this.startedAt, this.now - windowSec);
    const kept = this.boutsDropped && this.bouts.length ? this.bouts[0].start : -Infinity;
    const from = Math.max(asked, kept);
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

    const events = { startled: 0, curious: 0, ignored: 0, ate: 0, refused: 0, surfaced: 0, popped: 0, burst: 0, nudged: 0, rode: 0, built: 0, leapt: 0 } as Record<TelemetryEventKind, number>;
    for (const e of this.events) if (e.t >= from) events[e.kind] += 1;

    const median = (v: number[]): number | null => {
      if (!v.length) return null;
      const sorted = [...v].sort((a, b) => a - b);
      const m = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
    };
    // The repeat rate a random order of the same behaviours would give, with no behaviour following itself.
    const repeatChance = shuffledRepeatRate(seq);
    const cycle = longestCycle(seq.slice(-40));
    let ownerTime = 0;
    for (const b of bouts) if (OWNER_CAUSES.has(b.cause)) ownerTime += Math.max(0, b.end - Math.max(b.start, from));
    const cutCounts = new Map<BehaviourId, { cut: number; of: number }>();
    for (let i = 0; i + 1 < bouts.length; i++) {
      const b = bouts[i];
      if (b.end < from) continue;
      const c = cutCounts.get(b.id) ?? { cut: 0, of: 0 };
      c.of += 1;
      if (bouts[i + 1].cause !== 'done') c.cut += 1;
      cutCounts.set(b.id, c);
    }
    let cutShort: BehaviourStats['cutShort'] = null;
    for (const [id, c] of cutCounts) if (c.of >= 4 && (!cutShort || c.cut / c.of > cutShort.cut / cutShort.of)) cutShort = { id, ...c };
    const still = samples.filter((x) => x.pose > 0 && !x.night);
    const share = (p: Pose) => (still.length ? still.filter((x) => x.pose === p).length / still.length : 0);
    const circles = this.circleTimes.filter((t) => t >= from).length;

    // Depth: time at the back, inside a hole, and the visits to holes.
    const backShare = samples.length ? samples.filter((x) => x.z >= 0.5 && x.z <= 1.02).length / samples.length : 0;
    const insideShare = samples.length ? samples.filter((x) => x.z > 1.15).length / samples.length : 0;
    let holeVisits = 0;
    let stay = 0;
    let longestStay = 0;
    for (let i = 0; i < samples.length; i++) {
      const inside = samples[i].z > 1.15;
      if (inside && (i === 0 || samples[i - 1].z <= 1.15)) holeVisits += 1;
      stay = inside ? stay + SAMPLE_EVERY : 0;
      longestStay = Math.max(longestStay, stay);
    }
    const flipCount = this.flipTimes.filter((t) => t >= from).length;

    const eps = this.episodes.filter((e) => e.t0 >= from);
    const noticeMedian = median(eps.filter((e) => e.noticed !== null).map((e) => e.noticed as number));
    const biteMedian = median(eps.filter((e) => e.bite !== null).map((e) => e.bite as number));

    return {
      repeatChance,
      cycle,
      ownerLed: ownerTime / total,
      cutShort,
      posture: { level: share(1), tilted: share(2), up: share(3), down: share(4), samples: still.length },
      circlesPerMin: (circles / span) * 60,
      liveShare: samples.length ? samples.filter((x) => x.live).length / samples.length : 1,
      flipsPerMin: (flipCount / span) * 60,
      backShare,
      insideShare,
      holeVisits,
      longestStay,
      seen: [...this.seenAt.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id),
      foodEpisodes: eps.length,
      noticeMedian,
      biteMedian,
      foodIgnored: eps.filter((e) => e.closed && e.bite === null).length,
      bumpsPerMin: (this.bumpTimes.filter((t) => t >= from).length / span) * 60,
      stalls: this.stallTimes.filter((t) => t >= from).length,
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
      nightShare: samples.length ? nights.length / samples.length : 0,
      clipped: kept > asked,
      events,
    };
  }
}

/** The repeat rate of three-step sequences in shuffled orders of the same bouts, averaged over a fixed set of shuffles. */
export const shuffledRepeatRate = (seq: string[], shuffles = 20): number => {
  if (seq.length < 5) return 0;
  let seed = 12345;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  let sum = 0;
  let runs = 0;
  for (let k = 0; k < shuffles; k++) {
    const pool = [...seq];
    const out: string[] = [];
    // Draw without putting a behaviour after itself, as real bouts never do.
    while (pool.length) {
      const options = pool.map((_, i) => i).filter((i) => pool[i] !== out[out.length - 1]);
      const pickFrom = options.length ? options : pool.map((_, i) => i);
      const i = pickFrom[Math.floor(rand() * pickFrom.length)];
      out.push(pool[i]);
      pool.splice(i, 1);
    }
    const seen = new Set<string>();
    let repeats = 0;
    let n = 0;
    for (let i = 0; i + 2 < out.length; i++) {
      const key = `${out[i]}>${out[i + 1]}>${out[i + 2]}`;
      n += 1;
      if (seen.has(key)) repeats += 1;
      seen.add(key);
    }
    if (n) {
      sum += repeats / n;
      runs += 1;
    }
  }
  return runs ? sum / runs : 0;
};

/** The longest stretch where a cycle of two to six behaviours repeats back to back. */
export const longestCycle = <T extends string>(seq: T[]): { pattern: T[]; times: number } | null => {
  let best: { pattern: T[]; times: number } | null = null;
  for (let p = 2; p <= 6; p++) {
    let run = 0;
    for (let i = p; i < seq.length; i++) {
      run = seq[i] === seq[i - p] ? run + 1 : 0;
      const times = Math.floor((run + p) / p);
      if (times >= 3 && (!best || times > best.times)) best = { pattern: seq.slice(i - p + 1, i + 1), times };
    }
  }
  return best;
};
