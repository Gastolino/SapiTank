/**
 * The movement page (theatre.html): the owner's own fish played through fixed scenarios by the
 * game's own code, frame by frame, so a movement that looks wrong can be stopped on, slowed,
 * stepped through and traced to the rule that made it. Every run starts from the same save with
 * the same dice, so a take replays exactly and a note made on it points at the same frame for
 * whoever reads it. A developer's page: not linked from the game or the site, built apart.
 *
 * Each frame of a run is kept as a one-bit picture of the tank and a record of what the fish was
 * doing and why: the behaviour, why it was chosen, what it asked of the body, which of the body's
 * rules moved it, and its spine as simulated and as drawn.
 */
import { Creature } from '../creature/creature';
import type { MoveCommand } from '../creature/body';
import type { Decision } from '../creature/brain';
import { TankScene } from '../tank/scene';
import { makeGeom } from '../tank/geom';
import type { TankGeom } from '../tank/geom';
import { BOTTLE_Z, drawBottleOver } from '../tank/bottle';
import { INK, Raster } from '../render/raster';
import { paletteFor } from '../render/palette';
import type { RGB } from '../render/palette';
import { advance, nightness } from '../world/world';
import { bottleOf } from '../world/bottle';
import { migrate } from '../world/save';
import { lengthFor, stageFor, tankTier } from '../world/biology';
import type { WorldState } from '../world/types';
import { angleDiff } from '../util/math';
import { THEATRE_SAVE } from './theatreSave';
import { SCENARIOS, setHour } from './scenarios';
import type { Scenario, ScenarioCtx } from './scenarios';

const FPS = 60;
const DT = 1 / FPS;
const DEG = 180 / Math.PI;

// ------------------------------------------------------------ explanations

const BEHAVIOUR: Record<string, string> = {
  cruise: 'cruising: swimming about the tank with no errand',
  rest: 'resting: finding a quiet place and hanging there',
  investigate: 'investigating something that caught its interest',
  forage: 'foraging: working along the gravel for food',
  eat: 'going for food it has seen',
  beg: 'begging at the glass at a feeding time it has learnt',
  hide: 'hiding: making for cover',
  greet: 'greeting you at the front glass',
  follow: 'following your finger',
  bubbles: 'playing in the bubbles',
  patrol: 'patrolling the glass',
  sulk: 'sulking in a corner',
  surface: 'going up to the surface',
  startle: 'startled: darting away',
  play: 'playing a game',
  ask: 'asking you for something by the "?" button',
  dash: 'a burst of energy: dashing and turning sharply',
  chase: 'chasing the cursor',
  snail: 'watching a snail',
  ride: 'riding the bubble stream',
  carry: 'carrying a speck of gravel to its mound',
  leap: 'leaping out of the water',
  toy: 'playing with a toy',
  bottle: 'going to the bottle',
  dead: 'dead',
};

const TRIGGER: Record<string, string> = {
  done: 'what it was doing before ran its course, so it rolled for something new',
  better: 'something else scored well above what it was doing (half as much again and more), so it switched',
  'tap-fright': 'a tap on the glass frightened it',
  'tap-curious': 'a tap on the glass made it curious',
  drag: 'a finger was dragged through the water',
  game: 'a game started',
  'food-found': 'it noticed food',
  death: 'it died',
  wish: 'it is answering something you offered',
  speck: 'it picked up a speck of gravel',
};

const RULE: Record<string, string> = {
  turning: 'TURNING THROUGH THE DEPTH: the body is shown in stepped views, end-on at the middle, and mirrored about its pivot.',
  'turn-start': 'TURN STARTS: the target lies behind its snout, so it turns round through the depth.',
  'carry-on': 'CARRIES ON: the target is behind it, but it turned round less than three quarters of a body length and five seconds ago, so it keeps its way before turning again.',
  'back-to-spot': 'FINS BACKWARDS: it is just past its spot, so it backs to it rather than turning round.',
  'back-asked': 'FINS BACKWARDS: the behaviour asked it to back away while facing the target.',
  hold: 'HOLDS STILL: the fins brake it where it is and it levels out, to show you something.',
  nose: 'NOSES IN: the whole body tilts about its middle, tail up, and the snout settles onto the spot.',
  slant: 'GOES ON A SLANT: the target is steeply above or below, so it climbs or sinks on a slant instead of pointing at it.',
  'fin-lift': 'RISES OR SINKS ON ITS FINS: the target is steeper than it may point, so the fins lift or lower it.',
  hover: 'HOVERS: it is at its spot with no speed asked, so it levels out facing the way it was going.',
  wall: 'SOFT WALLS: it is near the glass, the surface or the floor, and the walls bend its heading away.',
  'turn-limited': 'TURN RATE LIMIT: it wants to point further round than it may turn in a frame; the head turns only as it moves, on a curve no tighter than about a third of its length.',
  brake: 'BRAKES: the target is inside its turning circle, so it slows rather than orbit it.',
  burst: 'BURST: a few beats of the tail.',
  coast: 'GLIDES: coasting between bursts, slowing.',
  fins: 'FINS ONLY: no speed asked, the pectoral fins hold it nearly still.',
  straighten: 'STRAIGHTENS: slow or halted, the body straightens about its middle.',
  unfold: 'UNFOLDS: the body was folded past a right angle, so it straightens even while moving.',
  level: 'LEVELS OUT: halted, the whole fish tilts about its middle toward level.',
  carried: 'CARRIED: the bubble stream lifts the whole fish.',
  limp: 'LIMP: the body has no control.',
  air: 'IN THE AIR: the head follows its arc and the body is held stiff.',
};

const COLOURS: Record<string, string> = {
  cruise: '#5aa9e6', rest: '#7a8a74', investigate: '#c792ea', forage: '#c3a76b', eat: '#ff9a3c', beg: '#ffcc66',
  hide: '#8e6c8a', greet: '#77dd77', follow: '#4fd1c5', bubbles: '#9ad0ff', patrol: '#b0b0ff', sulk: '#6b6b8a',
  surface: '#80c0ff', startle: '#ff5f5f', play: '#ffd75f', ask: '#ffa6d9', dash: '#ff7f50', chase: '#40e0d0',
  snail: '#d4a5a5', ride: '#87ceeb', carry: '#a0855b', leap: '#ffef7a', toy: '#f6c177', bottle: '#e0b0ff', dead: '#444',
};

// ------------------------------------------------------------ a run

interface Rec {
  t: number;
  beh: string;
  den: string | null;
  /** Index of the decision behind the behaviour, in the run's list. */
  dec: number;
  /** The frame the behaviour began. */
  since: number;
  rules: string[];
  cmd: MoveCommand | null;
  hx: number;
  hy: number;
  heading: number;
  speed: number;
  cruise: number;
  z: number;
  face: number;
  flipping: boolean;
  holding: boolean;
  length: number;
  sim: Float32Array;
  drawn: Float32Array | null;
  pose: number;
  squash: number;
  eyes: string;
  fold: number;
  night: number;
  pointer: { x: number; y: number; hover: boolean } | null;
  events: string[];
}

interface Layout {
  g: TankGeom;
  /** Device pixels a tank pixel takes on the screen this tank is laid out for. */
  scale: number;
}

/** The tank laid out as the game lays it out on a phone held upright or on a computer's window. */
const layout = (s: WorldState, shape: 'phone' | 'computer'): Layout => {
  const [cw, ch, dpr] = shape === 'phone' ? [1170, 2532, 3] : [2880, 1800, 2];
  const short = Math.min(cw, ch);
  const len = s.fish ? lengthFor(s.fish.growth) : 0;
  const view = Math.max(tankTier(s).short, Math.min(Math.floor(short / 2), Math.ceil((len * 3) / 30) * 30));
  const scale = Math.max(1, Math.round(short / view));
  const tw = Math.ceil(cw / scale);
  const th = Math.ceil(ch / scale);
  // Room for the toolbar and the status bar, about as the game keeps it.
  const bottom = Math.ceil(((shape === 'phone' ? 64 : 44) * dpr) / scale);
  const top = Math.ceil(((shape === 'phone' ? 54 : 30) * dpr) / scale);
  return { g: makeGeom(tw, th, bottom, top), scale };
};

const seeded = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

class Run {
  readonly s: WorldState;
  readonly g: TankGeom;
  readonly scale: number;
  readonly scene = new TankScene();
  readonly creature = new Creature();
  readonly r: Raster;
  readonly total: number;
  readonly frames: Uint8Array[] = [];
  readonly recs: Rec[] = [];
  readonly decisions: Decision[] = [];
  private readonly random: () => number;
  private drawAtBack = false;
  private behindBottle = false;
  private nextEvent = 0;
  private lastBeh = '';
  private behSince = 0;

  constructor(
    readonly sc: Scenario,
    readonly shape: 'phone' | 'computer',
    readonly take: number,
  ) {
    this.random = seeded(1000 + take * 7919);
    const s = migrate(JSON.parse(JSON.stringify(THEATRE_SAVE)) as WorldState);
    if (s.fish && sc.growth !== undefined) {
      s.fish.growth = sc.growth;
      s.fish.stage = stageFor(sc.growth);
    }
    setHour(s, sc.hour);
    this.s = s;
    const l = layout(s, shape);
    this.g = l.g;
    this.scale = l.scale;
    this.r = new Raster(this.g.w, this.g.h);
    this.total = Math.round(sc.seconds * FPS);
    this.withDice(() => {
      this.creature.sync(s, this.g, this.scene);
      sc.setup?.(this.ctx());
    });
  }

  private ctx(): ScenarioCtx {
    return { s: this.s, g: this.g, scene: this.scene, creature: this.creature };
  }

  /** Runs `f` with this run's dice, so every take replays the same whatever else the page does. */
  private withDice<T>(f: () => T): T {
    const before = Math.random;
    Math.random = this.random;
    try {
      return f();
    } finally {
      Math.random = before;
    }
  }

  get done(): boolean {
    return this.recs.length >= this.total;
  }

  /** Simulates and records the next frame. */
  step(): void {
    if (this.done) return;
    this.withDice(() => this.stepInner());
  }

  private stepInner(): void {
    const { s, g, scene, creature: c, sc } = this;
    const f = this.recs.length;
    const t = f * DT;
    const fired: string[] = [];
    const events = sc.events ?? [];
    while (this.nextEvent < events.length && events[this.nextEvent].at <= t + 1e-9) {
      const e = events[this.nextEvent++];
      e.run(this.ctx());
      fired.push(e.label);
    }
    advance(s, DT, { ownerPresent: true });
    c.sync(s, g, scene);
    const pv = sc.pointer?.(t, this.ctx()) ?? null;
    c.update(DT, s, g, scene, pv, null, 1);
    scene.update(DT, s, g);
    this.draw(pv);
    const body = c.body;
    const brain = c.brain;
    const last = brain.decisions[brain.decisions.length - 1];
    if (last && this.decisions[this.decisions.length - 1] !== last) this.decisions.push(last);
    if (brain.current !== this.lastBeh) {
      this.lastBeh = brain.current;
      this.behSince = f;
    }
    const sim = new Float32Array((body?.joints.length ?? 0) * 2);
    let fold = 0;
    if (body) {
      body.joints.forEach((p, i) => {
        sim[2 * i] = p.x;
        sim[2 * i + 1] = p.y;
      });
      for (let i = 1; i < body.joints.length; i++) {
        const a = Math.atan2(body.joints[i - 1].y - body.joints[i].y, body.joints[i - 1].x - body.joints[i].x);
        fold = Math.max(fold, Math.abs(angleDiff(a, body.heading)));
      }
    }
    const dv = c.lastDrawn;
    let drawn: Float32Array | null = null;
    if (dv) {
      drawn = new Float32Array(dv.joints.length * 2);
      dv.joints.forEach((p, i) => {
        drawn![2 * i] = p.x;
        drawn![2 * i + 1] = p.y;
      });
    }
    this.recs.push({
      t,
      beh: brain.current,
      den: brain.den ? brain.den.phase : null,
      dec: this.decisions.length - 1,
      since: this.behSince,
      rules: body ? body.rules.slice() : [],
      cmd: c.lastCmd ? { ...c.lastCmd } : null,
      hx: body?.x ?? 0,
      hy: body?.y ?? 0,
      heading: body?.heading ?? 0,
      speed: body?.speed ?? 0,
      cruise: body?.cruise ?? 1,
      z: body?.z ?? 0,
      face: body?.face ?? 1,
      flipping: !!body?.flipping,
      holding: !!(body as unknown as { holding?: boolean } | null)?.holding,
      length: body?.length ?? 0,
      sim,
      drawn,
      pose: c.postureW,
      squash: c.view.squash,
      eyes: String(c.view.eyes),
      fold: fold * DEG,
      night: nightness(s),
      pointer: pv ? { x: pv.x, y: pv.y, hover: pv.hover } : null,
      events: fired,
    });
  }

  /** The tank drawn as the game draws it, fish between the layers at its depth, then kept as one bit a pixel. */
  private draw(pv: { x: number; y: number } | null): void {
    const { s, g, scene, creature, r } = this;
    const pointAt = pv ? { x: pv.x, y: pv.y } : null;
    const wantBack = creature.depth >= 0.5;
    if (wantBack !== this.drawAtBack && (creature.depth < 0.15 || creature.depth > 0.85 || !creature.overlapsFront(s, g, scene))) this.drawAtBack = wantBack;
    scene.drawBackLayer(r, s, g);
    if (this.drawAtBack) creature.draw(r, s, pointAt);
    scene.drawFrontLayer(r, s, g);
    if (!this.drawAtBack) creature.draw(r, s, pointAt);
    const wantBehind = creature.depth > BOTTLE_Z;
    if (wantBehind !== this.behindBottle && !creature.overlapsBottle(s, g)) this.behindBottle = wantBehind;
    if (!this.drawAtBack && this.behindBottle) drawBottleOver(r, g, bottleOf(s));
    scene.drawForeground(r, s, g);
    if (creature.aboveWater(g)) creature.drawAboveWater(r, s, g, pointAt);
    const bits = new Uint8Array(Math.ceil(r.px.length / 8));
    for (let i = 0; i < r.px.length; i++) if (r.px[i] === INK) bits[i >> 3] |= 1 << (i & 7);
    this.frames.push(bits);
  }
}

// ------------------------------------------------------------ notes

interface Note {
  scenario: string;
  shape: string;
  take: number;
  t: number;
  frame: number;
  note: string;
  /** What the fish was doing at that frame, so the note can be traced without replaying it. */
  at: string;
}

interface Verdict {
  verdict: '' | 'right' | 'off' | 'wrong';
  note: string;
}

const STORE = 'aquarimo.theatre.v1';
const store: { notes: Note[]; verdicts: Record<string, Verdict> } = (() => {
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) return JSON.parse(raw);
  } catch {
    // A page that may not keep anything still works; the notes then last as long as it is open.
  }
  return { notes: [], verdicts: {} };
})();
let storeWorks = true;
const persist = (): void => {
  try {
    localStorage.setItem(STORE, JSON.stringify(store));
  } catch {
    storeWorks = false;
  }
  renderNotes();
};

// ------------------------------------------------------------ page

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const tankCanvas = $<HTMLCanvasElement>('tank');
const tctx = tankCanvas.getContext('2d')!;
const lineCanvas = $<HTMLCanvasElement>('timeline');
const lctx = lineCanvas.getContext('2d')!;
const pic = document.createElement('canvas');
const pctx = pic.getContext('2d')!;
let picImage: ImageData | null = null;

const ui = {
  scenario: $<HTMLSelectElement>('scenario'),
  shape: $<HTMLSelectElement>('shape'),
  watch: $('watch'),
  take: $('take'),
  play: $<HTMLButtonElement>('play'),
  speed: $<HTMLSelectElement>('speed'),
  clock: $('clock'),
  why: $('why'),
  notes: $('notes'),
  markBox: $('mark-box'),
  markText: $<HTMLTextAreaElement>('mark-text'),
  markAt: $('mark-at'),
  verdictNote: $<HTMLTextAreaElement>('verdict-note'),
  exportBox: $<HTMLTextAreaElement>('export'),
  storeNote: $('store-note'),
};

const OVERLAYS = ['close', 'target', 'path', 'sim', 'drawn', 'heading', 'walls', 'finger'] as const;
type Overlay = (typeof OVERLAYS)[number];
const show: Record<Overlay, boolean> = { close: false, target: true, path: true, sim: false, drawn: false, heading: false, walls: false, finger: true };

let run: Run;
let head = 0;
let playing = true;
let speed = 1;
let lastTick = 0;

for (const sc of SCENARIOS) {
  const o = document.createElement('option');
  o.value = sc.id;
  o.textContent = sc.title;
  ui.scenario.append(o);
}

const scenarioOf = (id: string): Scenario => SCENARIOS.find((x) => x.id === id) ?? SCENARIOS[0];
const key = (): string => `${run.sc.id}|${run.shape}|${run.take}`;

const start = (sc: Scenario, shape: 'phone' | 'computer', take: number): void => {
  run = new Run(sc, shape, take);
  head = 0;
  playing = true;
  ui.scenario.value = sc.id;
  ui.shape.value = shape;
  ui.take.textContent = String(take);
  ui.watch.textContent = sc.watch;
  run.step();
  pic.width = run.g.w;
  pic.height = run.g.h;
  picImage = pctx.createImageData(run.g.w, run.g.h);
  const v = store.verdicts[key()];
  ui.verdictNote.value = v?.note ?? '';
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-verdict]')) b.classList.toggle('on', v?.verdict === b.dataset.verdict);
  renderNotes();
};

const pack = (c: RGB): number => (255 << 24) | (Math.round(c[2]) << 16) | (Math.round(c[1]) << 8) | Math.round(c[0]);

const fmt = (t: number): string => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
};

/** The frame on show: the tank's picture, then what the page lays over it. */
const drawFrame = (): void => {
  const f = Math.min(Math.floor(head), run.recs.length - 1);
  if (f < 0 || !picImage) return;
  const rec = run.recs[f];
  const pal = paletteFor(rec.night, 0, 0);
  const ink = pack(pal.ink);
  const paper = pack(pal.paper);
  const out = new Uint32Array(picImage.data.buffer);
  const bits = run.frames[f];
  for (let i = 0; i < out.length; i++) out[i] = bits[i >> 3] & (1 << (i & 7)) ? ink : paper;
  pctx.putImageData(picImage, 0, 0);
  // The whole tank, or a close-up three body lengths wide that follows the middle of the fish.
  const g = run.g;
  let ox = 0;
  let oy = 0;
  let vw = g.w;
  let vh = g.h;
  if (show.close && rec.sim.length >= 4) {
    vw = Math.min(g.w, Math.max(48, Math.round(rec.length * 3)));
    vh = Math.min(g.h, Math.round(vw * 0.8));
    const mid = Math.floor(rec.sim.length / 4) * 2;
    ox = Math.round(Math.max(0, Math.min(g.w - vw, rec.sim[mid] - vw / 2)));
    oy = Math.round(Math.max(0, Math.min(g.h - vh, rec.sim[mid + 1] - vh / 2)));
  }
  const K = Math.max(2, Math.min(8, Math.floor(1400 / Math.max(vw, vh))));
  if (tankCanvas.width !== vw * K || tankCanvas.height !== vh * K) {
    tankCanvas.width = vw * K;
    tankCanvas.height = vh * K;
  }
  tankCanvas.classList.toggle('close', show.close);
  tctx.imageSmoothingEnabled = false;
  tctx.drawImage(pic, ox, oy, vw, vh, 0, 0, tankCanvas.width, tankCanvas.height);
  const X = (x: number) => (x - ox) * K;
  const Y = (y: number) => (y - oy) * K;
  const lw = Math.max(1, K * 0.4);
  tctx.lineCap = 'round';
  tctx.lineJoin = 'round';
  if (show.walls) {
    tctx.strokeStyle = 'rgba(255,255,255,0.35)';
    tctx.setLineDash([K * 2, K * 2]);
    tctx.lineWidth = lw * 0.6;
    tctx.strokeRect(X(g.left), Y(g.surfaceY), (g.right - g.left) * K, (g.gravelY - g.surfaceY) * K);
    tctx.setLineDash([]);
  }
  if (show.path) {
    tctx.fillStyle = '#ff9a3c';
    for (let k = Math.max(0, f - 180); k < f; k += 4) {
      const p = run.recs[k];
      const a = 0.15 + 0.6 * ((k - (f - 180)) / 180);
      tctx.globalAlpha = a;
      tctx.beginPath();
      tctx.arc(X(p.hx), Y(p.hy), lw * 0.9, 0, Math.PI * 2);
      tctx.fill();
    }
    tctx.globalAlpha = 1;
  }
  const spine = (arr: Float32Array | null, colour: string, width: number) => {
    if (!arr || arr.length < 4) return;
    tctx.strokeStyle = colour;
    tctx.lineWidth = width;
    tctx.beginPath();
    tctx.moveTo(X(arr[0]), Y(arr[1]));
    for (let i = 2; i < arr.length; i += 2) tctx.lineTo(X(arr[i]), Y(arr[i + 1]));
    tctx.stroke();
    tctx.fillStyle = colour;
    tctx.beginPath();
    tctx.arc(X(arr[0]), Y(arr[1]), width * 1.6, 0, Math.PI * 2);
    tctx.fill();
  };
  if (show.sim) spine(rec.sim, '#4fd1ff', lw);
  if (show.drawn) spine(rec.drawn, '#ff5fa2', lw);
  if (show.heading) {
    const L = 14;
    tctx.strokeStyle = '#ffef7a';
    tctx.lineWidth = lw;
    tctx.beginPath();
    tctx.moveTo(X(rec.hx), Y(rec.hy));
    tctx.lineTo(X(rec.hx + Math.cos(rec.heading) * L), Y(rec.hy + Math.sin(rec.heading) * L));
    tctx.stroke();
  }
  if (show.target && rec.cmd) {
    tctx.strokeStyle = '#ff9a3c';
    tctx.lineWidth = lw;
    tctx.setLineDash([K * 1.5, K * 1.5]);
    tctx.beginPath();
    tctx.moveTo(X(rec.hx), Y(rec.hy));
    tctx.lineTo(X(rec.cmd.tx), Y(rec.cmd.ty));
    tctx.stroke();
    tctx.setLineDash([]);
    tctx.beginPath();
    const r0 = K * 2.2;
    tctx.moveTo(X(rec.cmd.tx) - r0, Y(rec.cmd.ty));
    tctx.lineTo(X(rec.cmd.tx) + r0, Y(rec.cmd.ty));
    tctx.moveTo(X(rec.cmd.tx), Y(rec.cmd.ty) - r0);
    tctx.lineTo(X(rec.cmd.tx), Y(rec.cmd.ty) + r0);
    tctx.stroke();
  }
  if (show.finger && rec.pointer) {
    tctx.strokeStyle = '#77dd77';
    tctx.lineWidth = lw;
    tctx.beginPath();
    tctx.arc(X(rec.pointer.x), Y(rec.pointer.y), K * (rec.pointer.hover ? 2 : 4), 0, Math.PI * 2);
    tctx.stroke();
  }
  ui.clock.textContent = `${fmt(rec.t)} of ${fmt(run.sc.seconds)}   frame ${f + 1}${run.done ? '' : `   (recorded to ${fmt(run.recs.length / FPS)})`}`;
  ui.why.innerHTML = explain(f);
  drawTimeline(f);
};

const esc = (s: string): string => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

/** What the fish is doing at frame f and why, in words. */
const explain = (f: number): string => {
  const rec = run.recs[f];
  const lines: string[] = [];
  const dec = rec.dec >= 0 ? run.decisions[rec.dec] : null;
  lines.push(`<b>DOING</b> ${esc(BEHAVIOUR[rec.beh] ?? rec.beh)}${rec.den ? ` <span class="dim">(hole: ${rec.den})</span>` : ''}`);
  lines.push(`<span class="dim">since ${fmt(run.recs[rec.since].t)}</span>`);
  if (dec && dec.chosen === rec.beh) {
    const opts = dec.top.map((o) => `${o.id} ${o.score.toFixed(2)}`).join(', ');
    lines.push(`<b>WHY</b> ${esc(TRIGGER[dec.trigger] ?? dec.trigger)}.`);
    if (opts) lines.push(`<span class="dim">options then: ${esc(opts)}${dec.chance < 1 ? `; it rolled ${rec.beh} with a ${Math.round(dec.chance * 100)}% chance` : ''}</span>`);
  } else if (rec.since === 0) lines.push(`<b>WHY</b> <span class="dim">it was doing this when the page opened</span>`);
  if (rec.cmd) {
    const c = rec.cmd;
    const dx = c.tx - rec.hx;
    const dy = c.ty - rec.hy;
    const facing = Math.cos(rec.heading) >= 0 ? 1 : -1;
    const ahead = dx * facing;
    const L = Math.max(1, rec.length);
    const where = `${Math.abs(ahead / L).toFixed(1)} lengths ${ahead >= 0 ? 'ahead' : 'behind'}, ${Math.abs(dy / L).toFixed(1)} ${dy < 0 ? 'above' : 'below'}`;
    const flags = (['free', 'steep', 'stop', 'back', 'hold', 'pin', 'breach'] as const).filter((k) => c[k]).join(', ');
    const extra = [
      c.depth !== undefined ? `to the ${c.depth >= 1.01 ? 'inside of a hole' : c.depth >= 0.5 ? 'back layer' : 'front layer'}` : '',
      c.face !== undefined ? `holding a view ${c.face.toFixed(2)}` : '',
      c.turn && c.turn > 1 ? `tighter turns x${c.turn.toFixed(1)}` : '',
      c.ride !== undefined ? 'riding' : '',
    ].filter(Boolean);
    lines.push(`<b>ASKED</b> go to a point ${where} (orange cross), at ${c.speed.toFixed(1)} px/s${c.urgency > 0.05 ? `, urgency ${c.urgency.toFixed(2)}` : ''}${flags ? `; ${flags}` : ''}${extra.length ? `; ${extra.join('; ')}` : ''}`);
  }
  const rules = [...new Set(rec.rules)];
  lines.push(`<b>BODY</b>`);
  for (const r of rules) lines.push(`&nbsp;&nbsp;${esc(RULE[r] ?? r)}`);
  if (!rules.length) lines.push(`&nbsp;&nbsp;<span class="dim">steering toward the target</span>`);
  const pitch = Math.atan2(Math.sin(rec.heading), Math.abs(Math.cos(rec.heading))) * -DEG;
  const layer = rec.z > 1 ? `inside a hole (${rec.z.toFixed(2)})` : rec.z >= 0.5 ? `back layer (${rec.z.toFixed(2)})` : `front layer (${rec.z.toFixed(2)})`;
  lines.push(
    `<span class="dim">speed ${rec.speed.toFixed(1)} of a cruise of ${rec.cruise.toFixed(1)} px/s; nose ${pitch >= 0 ? 'up' : 'down'} ${Math.abs(pitch).toFixed(0)}°; ${layer}; ` +
      `view ${rec.squash >= 0.99 ? 'side-on' : rec.squash <= 0.2 ? 'end-on' : `turned (${rec.squash.toFixed(2)})`}; spine bent ${rec.fold.toFixed(0)}° at most from the heading; posture held ${Math.round(rec.pose * 100)}%</span>`,
  );
  if (rec.events.length) lines.push(`<b>YOU</b> ${esc(rec.events.join(', '))}`);
  return lines.map((l) => `<div>${l}</div>`).join('');
};

/** The run along the bottom: what it was doing (colour), turns (white ticks), crossings (blue ticks), notes (yellow), the speed (line) and the playhead. */
const drawTimeline = (f: number): void => {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(200, lineCanvas.clientWidth);
  const h = 74;
  if (lineCanvas.width !== Math.round(w * dpr)) {
    lineCanvas.width = Math.round(w * dpr);
    lineCanvas.height = Math.round(h * dpr);
  }
  const c = lctx;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = '#0e0a16';
  c.fillRect(0, 0, w, h);
  const n = run.total;
  const xOf = (k: number) => (k / n) * w;
  const recs = run.recs;
  for (let k = 0; k < recs.length; ) {
    let e = k;
    while (e < recs.length && recs[e].beh === recs[k].beh) e++;
    c.fillStyle = COLOURS[recs[k].beh] ?? '#999';
    c.fillRect(xOf(k), 0, Math.max(1, xOf(e) - xOf(k)), 16);
    if (xOf(e) - xOf(k) > 44) {
      c.fillStyle = '#0e0a16';
      c.font = '10px ui-monospace, monospace';
      c.fillText(recs[k].beh, xOf(k) + 3, 12);
    }
    k = e;
  }
  // Speed against cruise, and the spine's bend.
  const graph = (val: (r: Rec) => number, colour: string) => {
    c.strokeStyle = colour;
    c.lineWidth = 1;
    c.beginPath();
    recs.forEach((r, k) => {
      const y = 70 - Math.min(1, Math.max(0, val(r))) * 46;
      if (k === 0) c.moveTo(xOf(k), y);
      else c.lineTo(xOf(k), y);
    });
    c.stroke();
  };
  graph((r) => r.speed / Math.max(1, r.cruise) / 2, '#4fd1ff');
  graph((r) => r.fold / 180, '#ff5fa2');
  for (let k = 1; k < recs.length; k++) {
    if (recs[k].flipping && !recs[k - 1].flipping) {
      c.fillStyle = '#ffffff';
      c.fillRect(xOf(k), 16, 1.5, 10);
    }
    if ((recs[k].z >= 0.5) !== (recs[k - 1].z >= 0.5) || (recs[k].z > 1) !== (recs[k - 1].z > 1)) {
      c.fillStyle = '#5aa9e6';
      c.fillRect(xOf(k), 26, 1.5, 8);
    }
    if (recs[k].events.length) {
      c.fillStyle = '#77dd77';
      c.fillRect(xOf(k) - 1, 16, 3, 18);
    }
  }
  for (const nt of store.notes) {
    if (nt.scenario !== run.sc.id || nt.shape !== run.shape || nt.take !== run.take) continue;
    c.fillStyle = '#ffd75f';
    c.beginPath();
    c.moveTo(xOf(nt.frame) - 4, 74);
    c.lineTo(xOf(nt.frame) + 4, 74);
    c.lineTo(xOf(nt.frame), 66);
    c.fill();
  }
  if (!run.done) {
    c.fillStyle = 'rgba(255,255,255,0.06)';
    c.fillRect(xOf(recs.length), 0, w - xOf(recs.length), h);
  }
  c.fillStyle = '#ffffff';
  c.fillRect(xOf(f) - 0.75, 0, 1.5, h);
};

/** Records ahead of the playhead in the time left this frame, and as far as the playhead has gone. */
const record = (budgetMs: number): void => {
  const t0 = performance.now();
  while (!run.done && (run.recs.length <= Math.ceil(head) || performance.now() - t0 < budgetMs)) run.step();
};

const tick = (now: number): void => {
  const dt = lastTick ? Math.min(0.1, (now - lastTick) / 1000) : 0;
  lastTick = now;
  if (playing) {
    head += dt * FPS * speed;
    if (head >= run.total - 1) {
      head = run.total - 1;
      playing = false;
    }
  }
  record(6);
  head = Math.min(head, run.recs.length - 1);
  ui.play.textContent = playing ? 'Pause' : 'Play';
  drawFrame();
  requestAnimationFrame(tick);
};

const seek = (frame: number): void => {
  head = Math.max(0, Math.min(run.total - 1, frame));
  // Far ahead of what is recorded, record up to it now.
  while (!run.done && run.recs.length <= head) run.step();
  head = Math.min(head, run.recs.length - 1);
};

// ------------------------------------------------------------ controls

ui.scenario.addEventListener('change', () => {
  const sc = scenarioOf(ui.scenario.value);
  start(sc, sc.shape ?? 'phone', 1);
});
ui.shape.addEventListener('change', () => start(run.sc, ui.shape.value as 'phone' | 'computer', run.take));
$('another').addEventListener('click', () => start(run.sc, run.shape, run.take + 1));
$('first').addEventListener('click', () => start(run.sc, run.shape, 1));
ui.play.addEventListener('click', () => {
  if (!playing && head >= run.total - 1) head = 0;
  playing = !playing;
});
ui.speed.addEventListener('change', () => (speed = Number(ui.speed.value)));
$('restart').addEventListener('click', () => {
  head = 0;
  playing = true;
});
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-step]')) {
  b.addEventListener('click', () => {
    playing = false;
    seek(Math.floor(head) + Number(b.dataset.step));
  });
}
for (const o of OVERLAYS) {
  const box = $<HTMLInputElement>(`ov-${o}`);
  box.checked = show[o];
  box.addEventListener('change', () => (show[o] = box.checked));
}
const scrub = (e: PointerEvent) => {
  const r = lineCanvas.getBoundingClientRect();
  playing = false;
  seek(Math.round(((e.clientX - r.left) / r.width) * run.total));
};
lineCanvas.addEventListener('pointerdown', (e) => {
  lineCanvas.setPointerCapture(e.pointerId);
  scrub(e);
});
lineCanvas.addEventListener('pointermove', (e) => {
  if (e.buttons) scrub(e);
});
document.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'TEXTAREA') return;
  if (e.key === ' ') {
    e.preventDefault();
    ui.play.click();
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    playing = false;
    seek(Math.floor(head) + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? FPS : 1));
  }
});

// Marking a moment: the page stops on the frame and keeps the note with what the fish was doing there.
let markFrame = 0;
$('mark').addEventListener('click', () => {
  playing = false;
  markFrame = Math.floor(head);
  ui.markAt.textContent = `At ${fmt(run.recs[markFrame].t)}, frame ${markFrame + 1}`;
  ui.markText.value = '';
  ui.markBox.hidden = false;
  ui.markText.focus();
});
for (const chip of document.querySelectorAll<HTMLButtonElement>('[data-chip]')) {
  chip.addEventListener('click', () => {
    const v = ui.markText.value.trim();
    ui.markText.value = v ? `${v} ${chip.dataset.chip}` : chip.dataset.chip!;
    ui.markText.focus();
  });
}
$('mark-cancel').addEventListener('click', () => (ui.markBox.hidden = true));
$('mark-save').addEventListener('click', () => {
  const text = ui.markText.value.trim();
  if (!text) return;
  const rec = run.recs[markFrame];
  store.notes.push({
    scenario: run.sc.id,
    shape: run.shape,
    take: run.take,
    t: Math.round(rec.t * 100) / 100,
    frame: markFrame,
    note: text,
    at: `${rec.beh}${rec.den ? `/${rec.den}` : ''}; ${[...new Set(rec.rules)].join(' ')}; speed ${rec.speed.toFixed(1)}/${rec.cruise.toFixed(1)}; z ${rec.z.toFixed(2)}; view ${rec.squash.toFixed(2)}; bend ${rec.fold.toFixed(0)}`,
  });
  ui.markBox.hidden = true;
  persist();
});
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-verdict]')) {
  b.addEventListener('click', () => {
    const v = (store.verdicts[key()] ??= { verdict: '', note: '' });
    v.verdict = v.verdict === b.dataset.verdict ? '' : (b.dataset.verdict as Verdict['verdict']);
    for (const o of document.querySelectorAll<HTMLButtonElement>('[data-verdict]')) o.classList.toggle('on', v.verdict === o.dataset.verdict);
    persist();
  });
}
ui.verdictNote.addEventListener('input', () => {
  (store.verdicts[key()] ??= { verdict: '', note: '' }).note = ui.verdictNote.value;
  persist();
});

function renderNotes(): void {
  if (!run) return;
  ui.storeNote.hidden = storeWorks;
  const mine = store.notes.map((n, i) => ({ n, i })).filter(({ n }) => n.scenario === run.sc.id && n.shape === run.shape && n.take === run.take);
  ui.notes.innerHTML = mine.length ? '' : '<div class="dim">No marked moments in this take yet.</div>';
  for (const { n, i } of mine.sort((a, b) => a.n.frame - b.n.frame)) {
    const row = document.createElement('div');
    row.className = 'noteRow';
    const go = document.createElement('button');
    go.className = 'quiet';
    go.textContent = fmt(n.t);
    go.addEventListener('click', () => {
      playing = false;
      seek(n.frame);
    });
    const text = document.createElement('span');
    text.textContent = n.note;
    const del = document.createElement('button');
    del.className = 'quiet';
    del.textContent = 'x';
    del.title = 'Delete this note';
    del.addEventListener('click', () => {
      store.notes.splice(i, 1);
      persist();
    });
    row.append(go, text, del);
    ui.notes.append(row);
  }
}

$('export-show').addEventListener('click', () => {
  const lines: string[] = ['MOVEMENT NOTES', ''];
  const keys = new Set([...store.notes.map((n) => `${n.scenario}|${n.shape}|${n.take}`), ...Object.keys(store.verdicts).filter((k) => store.verdicts[k].verdict || store.verdicts[k].note)]);
  for (const k of keys) {
    const [id, shape, take] = k.split('|');
    const v = store.verdicts[k];
    lines.push(`${scenarioOf(id).title} [${id}, ${shape}, take ${take}]${v?.verdict ? `: ${v.verdict.toUpperCase()}` : ''}`);
    if (v?.note) lines.push(`  overall: ${v.note}`);
    for (const n of store.notes.filter((x) => `${x.scenario}|${x.shape}|${x.take}` === k).sort((a, b) => a.frame - b.frame)) lines.push(`  ${fmt(n.t)} (frame ${n.frame + 1}): ${n.note}\n      [${n.at}]`);
    lines.push('');
  }
  ui.exportBox.value = lines.join('\n');
  ui.exportBox.hidden = false;
  ui.exportBox.select();
});
$('export-copy').addEventListener('click', async () => {
  $('export-show').click();
  try {
    await navigator.clipboard.writeText(ui.exportBox.value);
    $('export-copy').textContent = 'Copied';
    setTimeout(() => ($('export-copy').textContent = 'Copy'), 1500);
  } catch {
    ui.exportBox.select();
  }
});

// For checks from a script: the run and a way to step it.
(window as unknown as { theatre: unknown }).theatre = {
  get run() {
    return run;
  },
  start: (id: string, shape: 'phone' | 'computer' = 'phone', take = 1) => start(scenarioOf(id), shape, take),
  seek,
  get head() {
    return head;
  },
  pause: () => (playing = false),
  scenarios: SCENARIOS.map((s) => s.id),
};

start(SCENARIOS[0], 'phone', 1);
requestAnimationFrame(tick);
