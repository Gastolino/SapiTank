/**
 * The movement page (theatre.html): the owner's own fish played through fixed scenarios by the
 * game's own code, frame by frame, so a movement that looks wrong can be stopped on, slowed,
 * stepped through and traced to the rule that made it. Two generations of the movement code play
 * side by side on the same scenario and take: the one the site runs, the latest, and every one in
 * between (src/lab/theatreGens.json), each taken out of git by scripts/theatre-gens.mjs. Every run
 * starts from the same save with the same dice, so a take replays exactly and a note made on it
 * points at the same frame for whoever reads it. A developer's page: not linked from the game or
 * the site, built apart.
 */
import { paletteFor } from '../render/palette';
import type { RGB } from '../render/palette';
import { SCENARIOS } from './scenarios';
import type { Scenario } from './scenarios';
import type { Rec, Run } from './theatreEngine';
import GENS from './theatreGens.json';

const FPS = 60;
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


// ------------------------------------------------------------ generations

interface Gen {
  id: string;
  sha: string;
  title: string;
  note: string;
  zoomOut: boolean;
}
type Engine = typeof import('./theatreEngine');
const OLD = import.meta.glob('../../lab-gens/*/src/lab/theatreEngine.ts') as Record<string, () => Promise<Engine>>;
const gens = (GENS as Gen[]).filter((g) => g.sha === 'HEAD' || OLD[`../../lab-gens/${g.id}/src/lab/theatreEngine.ts`]);
const genOf = (id: string): Gen | null => gens.find((g) => g.id === id) ?? null;
const engineFor = (g: Gen): Promise<Engine> => (g.sha === 'HEAD' ? import('./theatreEngine') : OLD[`../../lab-gens/${g.id}/src/lab/theatreEngine.ts`]());
const genLabel = (g: Gen | null): string => (g ? `${g.title} (${g.sha === 'HEAD' ? 'latest' : g.sha})` : 'none');

// ------------------------------------------------------------ notes

interface Note {
  scenario: string;
  shape: string;
  take: number;
  /** The generations on the left and on the right when the note was made. */
  gens: string;
  t: number;
  frame: number;
  note: string;
  /** What each fish was doing at that frame, so the note can be traced without replaying it. */
  at: string;
}

interface Verdict {
  verdict: '' | 'right' | 'off' | 'wrong';
  note: string;
}

const STORE = 'aquarimo.theatre.v2';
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

interface Pane {
  side: 'left' | 'right';
  gen: Gen | null;
  run: Run | null;
  box: HTMLElement;
  select: HTMLSelectElement;
  note: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  pic: HTMLCanvasElement;
  pctx: CanvasRenderingContext2D;
  image: ImageData | null;
  line: HTMLCanvasElement;
  lctx: CanvasRenderingContext2D;
  why: HTMLElement;
  whyTitle: HTMLElement;
}

const makePane = (side: 'left' | 'right'): Pane => {
  const canvas = $<HTMLCanvasElement>(`tank-${side}`);
  const line = $<HTMLCanvasElement>(`timeline-${side}`);
  const pic = document.createElement('canvas');
  return {
    side,
    gen: null,
    run: null,
    box: $(`pane-${side}`),
    select: $<HTMLSelectElement>(`gen-${side}`),
    note: $(`gen-note-${side}`),
    canvas,
    ctx: canvas.getContext('2d')!,
    pic,
    pctx: pic.getContext('2d')!,
    image: null,
    line,
    lctx: line.getContext('2d')!,
    why: $(`why-${side}`),
    whyTitle: $(`why-title-${side}`),
  };
};
const panes = [makePane('left'), makePane('right')];
const live = (): Pane[] => panes.filter((p) => p.run);

const ui = {
  scenario: $<HTMLSelectElement>('scenario'),
  shape: $<HTMLSelectElement>('shape'),
  watch: $('watch'),
  take: $('take'),
  play: $<HTMLButtonElement>('play'),
  speed: $<HTMLSelectElement>('speed'),
  clock: $('clock'),
  notes: $('notes'),
  markBox: $('mark-box'),
  markText: $<HTMLTextAreaElement>('mark-text'),
  markAt: $('mark-at'),
  verdictNote: $<HTMLTextAreaElement>('verdict-note'),
  exportBox: $<HTMLTextAreaElement>('export'),
  storeNote: $('store-note'),
  loading: $('loading'),
};

const OVERLAYS = ['close', 'target', 'path', 'sim', 'drawn', 'heading', 'walls', 'finger'] as const;
type Overlay = (typeof OVERLAYS)[number];
const show: Record<Overlay, boolean> = { close: false, target: true, path: true, sim: false, drawn: false, heading: false, walls: false, finger: true };

/** What is being played: the scenario, the screen, the take, and where the playhead is. */
const at = { scenario: SCENARIOS[0] as Scenario, shape: 'phone' as 'phone' | 'computer', take: 1 };
let head = 0;
let playing = true;
let speed = 1;
let lastTick = 0;
let startToken = 0;
/** Both sides laid out as the latest lays out the tank, so the fish swims alike and only the drawing differs. */
let sameTank = false;

for (const sc of SCENARIOS) {
  const o = document.createElement('option');
  o.value = sc.id;
  o.textContent = sc.title;
  ui.scenario.append(o);
}
for (const p of panes) {
  if (p.side === 'right') {
    const none = document.createElement('option');
    none.value = '';
    none.textContent = 'Nothing beside it';
    p.select.append(none);
  }
  for (const g of gens) {
    const o = document.createElement('option');
    o.value = g.id;
    o.textContent = `${g.title}${g.sha === 'HEAD' ? '' : ` (${g.sha})`}`;
    p.select.append(o);
  }
}

const scenarioOf = (id: string): Scenario => SCENARIOS.find((x) => x.id === id) ?? SCENARIOS[0];
const total = (): number => Math.round(at.scenario.seconds * FPS);
const verdictKey = (): string => `${at.scenario.id}|${at.shape}|${at.take}|${panes[0].gen?.id ?? ''}|${panes[1].gen?.id ?? ''}${sameTank ? '|same' : ''}`;
const gensText = (): string => `left ${genLabel(panes[0].gen)}${panes[1].gen ? `, right ${genLabel(panes[1].gen)}` : ''}${sameTank ? ', same tank' : ''}`;

/** Starts the scenario afresh in every pane, each with its generation's own code. */
const start = async (sc: Scenario, shape: 'phone' | 'computer', take: number): Promise<void> => {
  const token = ++startToken;
  at.scenario = sc;
  at.shape = shape;
  at.take = take;
  head = 0;
  playing = true;
  ui.scenario.value = sc.id;
  ui.shape.value = shape;
  ui.take.textContent = String(take);
  ui.watch.textContent = sc.watch;
  ui.loading.hidden = false;
  for (const p of panes) {
    p.run = null;
    p.select.value = p.gen?.id ?? '';
    p.note.textContent = p.gen ? p.gen.note : '';
    p.box.hidden = !p.gen;
    $(`why-box-${p.side}`).hidden = !p.gen;
    p.line.hidden = !p.gen;
  }
  document.body.classList.toggle('single', !panes[1].gen);
  const made = await Promise.all(
    panes.map(async (p) => {
      if (!p.gen) return null;
      const engine = await engineFor(p.gen);
      return engine.createRun(sc.id, shape, take, sameTank || p.gen.zoomOut);
    }),
  );
  if (token !== startToken) return;
  panes.forEach((p, i) => {
    p.run = made[i];
    if (!p.run) return;
    p.run.step();
    p.pic.width = p.run.g.w;
    p.pic.height = p.run.g.h;
    p.image = p.pctx.createImageData(p.run.g.w, p.run.g.h);
    p.whyTitle.textContent = `${p.side.toUpperCase()}: ${genLabel(p.gen)}`;
  });
  ui.loading.hidden = true;
  const v = store.verdicts[verdictKey()];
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

/** A pane's frame: the tank's picture, then what the page lays over it. */
const drawPane = (p: Pane, f: number): void => {
  const run = p.run;
  if (!run || !p.image) return;
  f = Math.min(f, run.recs.length - 1);
  const rec = run.recs[f];
  const pal = paletteFor(rec.night, 0, 0);
  const ink = pack(pal.ink);
  const paper = pack(pal.paper);
  const out = new Uint32Array(p.image.data.buffer);
  const bits = run.frames[f];
  for (let i = 0; i < out.length; i++) out[i] = bits[i >> 3] & (1 << (i & 7)) ? ink : paper;
  p.pctx.putImageData(p.image, 0, 0);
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
  if (p.canvas.width !== vw * K || p.canvas.height !== vh * K) {
    p.canvas.width = vw * K;
    p.canvas.height = vh * K;
  }
  const c = p.ctx;
  c.imageSmoothingEnabled = false;
  c.drawImage(p.pic, ox, oy, vw, vh, 0, 0, p.canvas.width, p.canvas.height);
  const X = (x: number) => (x - ox) * K;
  const Y = (y: number) => (y - oy) * K;
  const lw = Math.max(1, K * 0.4);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (show.walls) {
    c.strokeStyle = 'rgba(255,255,255,0.35)';
    c.setLineDash([K * 2, K * 2]);
    c.lineWidth = lw * 0.6;
    c.strokeRect(X(g.left), Y(g.surfaceY), (g.right - g.left) * K, (g.gravelY - g.surfaceY) * K);
    c.setLineDash([]);
  }
  if (show.path) {
    c.fillStyle = '#ff9a3c';
    for (let k = Math.max(0, f - 180); k < f; k += 4) {
      const q = run.recs[k];
      c.globalAlpha = 0.15 + 0.6 * ((k - (f - 180)) / 180);
      c.beginPath();
      c.arc(X(q.hx), Y(q.hy), lw * 0.9, 0, Math.PI * 2);
      c.fill();
    }
    c.globalAlpha = 1;
  }
  const spine = (arr: Float32Array | null, colour: string, width: number) => {
    if (!arr || arr.length < 4) return;
    c.strokeStyle = colour;
    c.lineWidth = width;
    c.beginPath();
    c.moveTo(X(arr[0]), Y(arr[1]));
    for (let i = 2; i < arr.length; i += 2) c.lineTo(X(arr[i]), Y(arr[i + 1]));
    c.stroke();
    c.fillStyle = colour;
    c.beginPath();
    c.arc(X(arr[0]), Y(arr[1]), width * 1.6, 0, Math.PI * 2);
    c.fill();
  };
  if (show.sim) spine(rec.sim, '#4fd1ff', lw);
  if (show.drawn) spine(rec.drawn, '#ff5fa2', lw);
  if (show.heading) {
    c.strokeStyle = '#ffef7a';
    c.lineWidth = lw;
    c.beginPath();
    c.moveTo(X(rec.hx), Y(rec.hy));
    c.lineTo(X(rec.hx + Math.cos(rec.heading) * 14), Y(rec.hy + Math.sin(rec.heading) * 14));
    c.stroke();
  }
  if (show.target && rec.cmd) {
    c.strokeStyle = '#ff9a3c';
    c.lineWidth = lw;
    c.setLineDash([K * 1.5, K * 1.5]);
    c.beginPath();
    c.moveTo(X(rec.hx), Y(rec.hy));
    c.lineTo(X(rec.cmd.tx), Y(rec.cmd.ty));
    c.stroke();
    c.setLineDash([]);
    const r0 = K * 2.2;
    c.beginPath();
    c.moveTo(X(rec.cmd.tx) - r0, Y(rec.cmd.ty));
    c.lineTo(X(rec.cmd.tx) + r0, Y(rec.cmd.ty));
    c.moveTo(X(rec.cmd.tx), Y(rec.cmd.ty) - r0);
    c.lineTo(X(rec.cmd.tx), Y(rec.cmd.ty) + r0);
    c.stroke();
  }
  if (show.finger && rec.pointer) {
    c.strokeStyle = '#77dd77';
    c.lineWidth = lw;
    c.beginPath();
    c.arc(X(rec.pointer.x), Y(rec.pointer.y), K * (rec.pointer.hover ? 2 : 4), 0, Math.PI * 2);
    c.stroke();
  }
  p.why.innerHTML = explain(run, f);
  drawTimeline(p, f);
};

const esc = (s: string): string => s.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]!);

/** What the fish is doing at frame f and why, in words. */
const explain = (run: Run, f: number): string => {
  const rec = run.recs[f];
  const lines: string[] = [];
  const dec = rec.dec >= 0 ? run.decisions[rec.dec] : null;
  lines.push(`<b>DOING</b> ${esc(BEHAVIOUR[rec.beh] ?? rec.beh)}${rec.den ? ` <span class="dim">(hole: ${rec.den})</span>` : ''} <span class="dim">since ${fmt(run.recs[rec.since].t)}</span>`);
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
  const rules = [...new Set(rec.rules ?? [])];
  lines.push(`<b>BODY</b>`);
  for (const r of rules) lines.push(`&nbsp;&nbsp;${esc(RULE[r] ?? r)}`);
  if (!rules.length) lines.push(`&nbsp;&nbsp;<span class="dim">${rec.rules ? 'steering toward the target' : 'this generation does not name its rules'}</span>`);
  const pitch = Math.atan2(Math.sin(rec.heading), Math.abs(Math.cos(rec.heading))) * -DEG;
  const layer = rec.z > 1 ? `inside a hole (${rec.z.toFixed(2)})` : rec.z >= 0.5 ? `back layer (${rec.z.toFixed(2)})` : `front layer (${rec.z.toFixed(2)})`;
  lines.push(
    `<span class="dim">speed ${rec.speed.toFixed(1)} of a cruise of ${rec.cruise.toFixed(1)} px/s; nose ${pitch >= 0 ? 'up' : 'down'} ${Math.abs(pitch).toFixed(0)}°; ${layer}; ` +
      `view ${rec.squash >= 0.99 ? 'side-on' : rec.squash <= 0.2 ? 'end-on' : `turned (${rec.squash.toFixed(2)})`}; spine bent ${rec.fold.toFixed(0)}° at most from the heading; posture held ${Math.round(rec.pose * 100)}%</span>`,
  );
  if (rec.events.length) lines.push(`<b>YOU</b> ${esc(rec.events.join(', '))}`);
  return lines.map((l) => `<div>${l}</div>`).join('');
};

/** A pane's run along the bottom: what it was doing (colour), turns (white ticks), crossings (blue ticks), the speed and the spine's bend, notes and the playhead. */
const drawTimeline = (p: Pane, f: number): void => {
  const run = p.run!;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(200, p.line.clientWidth);
  const h = 62;
  if (p.line.width !== Math.round(w * dpr)) {
    p.line.width = Math.round(w * dpr);
    p.line.height = Math.round(h * dpr);
  }
  const c = p.lctx;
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
    c.fillRect(xOf(k), 0, Math.max(1, xOf(e) - xOf(k)), 14);
    if (xOf(e) - xOf(k) > 44) {
      c.fillStyle = '#0e0a16';
      c.font = '10px ui-monospace, monospace';
      c.fillText(recs[k].beh, xOf(k) + 3, 11);
    }
    k = e;
  }
  const graph = (val: (r: Rec) => number, colour: string) => {
    c.strokeStyle = colour;
    c.lineWidth = 1;
    c.beginPath();
    recs.forEach((r, k) => {
      const y = 60 - Math.min(1, Math.max(0, val(r))) * 38;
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
      c.fillRect(xOf(k), 14, 1.5, 9);
    }
    if ((recs[k].z >= 0.5) !== (recs[k - 1].z >= 0.5) || (recs[k].z > 1) !== (recs[k - 1].z > 1)) {
      c.fillStyle = '#5aa9e6';
      c.fillRect(xOf(k), 23, 1.5, 7);
    }
    if (recs[k].events.length) {
      c.fillStyle = '#77dd77';
      c.fillRect(xOf(k) - 1, 14, 3, 16);
    }
  }
  for (const nt of store.notes) {
    if (nt.scenario !== at.scenario.id || nt.shape !== at.shape || nt.take !== at.take) continue;
    c.fillStyle = '#ffd75f';
    c.beginPath();
    c.moveTo(xOf(nt.frame) - 4, h);
    c.lineTo(xOf(nt.frame) + 4, h);
    c.lineTo(xOf(nt.frame), h - 7);
    c.fill();
  }
  if (!run.done) {
    c.fillStyle = 'rgba(255,255,255,0.06)';
    c.fillRect(xOf(recs.length), 0, w - xOf(recs.length), h);
  }
  c.fillStyle = '#ffffff';
  c.fillRect(xOf(f) - 0.75, 0, 1.5, h);
};

/** The last frame every pane has recorded. */
const recorded = (): number => Math.min(...live().map((p) => p.run!.recs.length)) - 1;

/** Records ahead of the playhead in the time left this frame, and as far as the playhead has gone, a frame a pane in turn. */
const record = (budgetMs: number): void => {
  const t0 = performance.now();
  for (;;) {
    const behind = live().filter((p) => !p.run!.done);
    if (!behind.length) return;
    const needed = behind.some((p) => p.run!.recs.length <= Math.ceil(head));
    if (!needed && performance.now() - t0 >= budgetMs) return;
    for (const p of behind) p.run!.step();
  }
};

const drawAll = (): void => {
  if (!live().length) return;
  const f = Math.max(0, Math.min(Math.floor(head), recorded()));
  for (const p of live()) drawPane(p, f);
  const done = live().every((p) => p.run!.done);
  ui.clock.textContent = `${fmt(f / FPS)} of ${fmt(at.scenario.seconds)}   frame ${f + 1}${done ? '' : `   (recorded to ${fmt((recorded() + 1) / FPS)})`}`;
};

const tick = (now: number): void => {
  const dt = lastTick ? Math.min(0.1, (now - lastTick) / 1000) : 0;
  lastTick = now;
  if (live().length) {
    if (playing) {
      head += dt * FPS * speed;
      if (head >= total() - 1) {
        head = total() - 1;
        playing = false;
      }
    }
    record(6);
    head = Math.min(head, Math.max(0, recorded()));
    drawAll();
  }
  ui.play.textContent = playing ? 'Pause' : 'Play';
  requestAnimationFrame(tick);
};

const seek = (frame: number): void => {
  head = Math.max(0, Math.min(total() - 1, frame));
  // Far ahead of what is recorded, record up to it now.
  while (live().some((p) => !p.run!.done && p.run!.recs.length <= head)) for (const p of live()) p.run!.step();
  head = Math.min(head, Math.max(0, recorded()));
};

// ------------------------------------------------------------ controls

ui.scenario.addEventListener('change', () => {
  const sc = scenarioOf(ui.scenario.value);
  void start(sc, sc.shape ?? 'phone', 1);
});
ui.shape.addEventListener('change', () => void start(at.scenario, ui.shape.value as 'phone' | 'computer', at.take));
for (const p of panes) {
  p.select.addEventListener('change', () => {
    p.gen = genOf(p.select.value);
    void start(at.scenario, at.shape, at.take);
  });
}
const sameBox = $<HTMLInputElement>('same-tank');
sameBox.addEventListener('change', () => {
  sameTank = sameBox.checked;
  void start(at.scenario, at.shape, at.take);
});
$('another').addEventListener('click', () => void start(at.scenario, at.shape, at.take + 1));
$('first').addEventListener('click', () => void start(at.scenario, at.shape, 1));
ui.play.addEventListener('click', () => {
  if (!playing && head >= total() - 1) head = 0;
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
for (const p of panes) {
  const scrub = (e: PointerEvent) => {
    const r = p.line.getBoundingClientRect();
    playing = false;
    seek(Math.round(((e.clientX - r.left) / r.width) * total()));
  };
  p.line.addEventListener('pointerdown', (e) => {
    p.line.setPointerCapture(e.pointerId);
    scrub(e);
  });
  p.line.addEventListener('pointermove', (e) => {
    if (e.buttons) scrub(e);
  });
}
document.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.key === ' ') {
    e.preventDefault();
    ui.play.click();
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    playing = false;
    seek(Math.floor(head) + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? FPS : 1));
  }
});

const snapshot = (rec: Rec): string =>
  `${rec.beh}${rec.den ? `/${rec.den}` : ''}; ${[...new Set(rec.rules ?? [])].join(' ')}; speed ${rec.speed.toFixed(1)}/${rec.cruise.toFixed(1)}; z ${rec.z.toFixed(2)}; view ${rec.squash.toFixed(2)}; bend ${rec.fold.toFixed(0)}`;

// Marking a moment: the page stops on the frame and keeps the note with what each fish was doing there.
let markFrame = 0;
$('mark').addEventListener('click', () => {
  if (!live().length) return;
  playing = false;
  markFrame = Math.max(0, Math.min(Math.floor(head), recorded()));
  ui.markAt.textContent = `At ${fmt(markFrame / FPS)}, frame ${markFrame + 1}. Say which side you mean if it is only one of them.`;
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
  store.notes.push({
    scenario: at.scenario.id,
    shape: at.shape,
    take: at.take,
    gens: gensText(),
    t: Math.round((markFrame / FPS) * 100) / 100,
    frame: markFrame,
    note: text,
    at: live()
      .map((p) => `${p.side}: ${snapshot(p.run!.recs[Math.min(markFrame, p.run!.recs.length - 1)])}`)
      .join(' | '),
  });
  ui.markBox.hidden = true;
  persist();
});
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-verdict]')) {
  b.addEventListener('click', () => {
    const v = (store.verdicts[verdictKey()] ??= { verdict: '', note: '' });
    v.verdict = v.verdict === b.dataset.verdict ? '' : (b.dataset.verdict as Verdict['verdict']);
    for (const o of document.querySelectorAll<HTMLButtonElement>('[data-verdict]')) o.classList.toggle('on', v.verdict === o.dataset.verdict);
    persist();
  });
}
ui.verdictNote.addEventListener('input', () => {
  (store.verdicts[verdictKey()] ??= { verdict: '', note: '' }).note = ui.verdictNote.value;
  persist();
});

function renderNotes(): void {
  ui.storeNote.hidden = storeWorks;
  const mine = store.notes.map((n, i) => ({ n, i })).filter(({ n }) => n.scenario === at.scenario.id && n.shape === at.shape && n.take === at.take);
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
    const small = document.createElement('div');
    small.className = 'dim';
    small.textContent = n.gens;
    text.append(small);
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
  const groups = new Map<string, string[]>();
  const add = (k: string, line: string) => {
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(line);
  };
  for (const [k, v] of Object.entries(store.verdicts)) {
    if (!v.verdict && !v.note) continue;
    const [id, shape, take, left, right, same] = k.split('|');
    const g = `${scenarioOf(id).title} [${id}, ${shape}, take ${take}]`;
    add(g, `  left ${genLabel(genOf(left))}${right ? `, right ${genLabel(genOf(right))}` : ''}${same ? ', same tank' : ''}: ${v.verdict ? v.verdict.toUpperCase() : ''}${v.note ? ` ${v.note}` : ''}`);
  }
  for (const n of [...store.notes].sort((a, b) => a.frame - b.frame)) {
    const g = `${scenarioOf(n.scenario).title} [${n.scenario}, ${n.shape}, take ${n.take}]`;
    add(g, `  ${fmt(n.t)} (frame ${n.frame + 1}), ${n.gens}: ${n.note}\n      [${n.at}]`);
  }
  for (const [g, ls] of groups) lines.push(g, ...ls, '');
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

// For checks from a script: the runs and a way to step them.
(window as unknown as { theatre: unknown }).theatre = {
  get panes() {
    return panes.map((p) => ({ gen: p.gen?.id ?? null, run: p.run }));
  },
  setSameTank: (v: boolean) => {
    sameTank = v;
    sameBox.checked = v;
  },
  start: (id: string, shape: 'phone' | 'computer' = 'phone', take = 1, left?: string, right?: string | null) => {
    if (left !== undefined) panes[0].gen = genOf(left);
    if (right !== undefined) panes[1].gen = right ? genOf(right) : null;
    return start(scenarioOf(id), shape, take);
  },
  seek,
  get head() {
    return head;
  },
  pause: () => (playing = false),
  scenarios: SCENARIOS.map((s) => s.id),
  gens: gens.map((g) => g.id),
};

panes[0].gen = gens[0] ?? null;
panes[1].gen = gens[gens.length - 1] ?? null;
void start(SCENARIOS[0], 'phone', 1);
requestAnimationFrame(tick);
