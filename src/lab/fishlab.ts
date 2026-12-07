/**
 * The fish lab (fishlab.html): one fish drawn large through the game's own view
 * model and renderer, with every parameter of the view on a slider, play buttons
 * for a turn through the depth and a crossing between the layers, and a strip of
 * the last run frame by frame. A developer's page: it is not linked from the game
 * or the site, and nothing in it ships in the game's bundle. It drives the same
 * code the tank draws with (view.ts, fishRender.ts) and reads and writes the same
 * parameter set (viewParams.ts); it reimplements nothing of the drawing.
 */
import { JOINTS, MID_PIVOT } from '../creature/body';
import { drawFish, maxHalfWidth } from '../creature/fishRender';
import type { FishLook, FishView } from '../creature/fishRender';
import { FishViewModel, composeYaw, headingTilt, nearestView, perspectiveScales, projectJoints, restAboveFloor } from '../creature/view';
import type { Eyes } from '../creature/view';
import { DEFAULT_VIEW, VIEW, parseViewParams, setViewParams, viewParamsJson, directional, bodySquash } from '../creature/viewParams';
import type { Directional } from '../creature/viewParams';
import { BACK_SCALE, scaleAt } from '../tank/geom';
import { MOODS, blitToImageData } from '../render/palette';
import { INK, PAPER, Raster } from '../render/raster';
import type { Pt } from '../render/raster';
import { lengthFor, stageFor } from '../world/biology';
import { rollGenome } from '../world/genome';
import { TAU } from '../util/math';

/** The haze at the back layer, as the tank's scene has it (scene.ts); copied so the lab loads no scenery. */
const BACK_HAZE = 0.4;
const W = 200;
const H = 140;
const CX = 100;
const CY = 70;
const RAD = Math.PI / 180;

// ------------------------------------------------------------ state

const S = {
  growth: 22,
  seed: 7,
  /** Degrees, screen sense: 0 right, 90 down, 180 left, 270 up. */
  heading: 0,
  /** The turn's view by hand: how side-on, whether snapped to the stepped views, and which end it shows. */
  turnSquash: 1,
  turnStepped: true,
  turnAway: false,
  /** Degrees, positive nose-on toward the viewer, negative tail-on. */
  approach: 0,
  z: 0,
  tailPhase: 0,
  tailAmp: 0.3,
  finPhase: 0,
  pivot: MID_PIVOT,
  /** Radians of bend along the spine, head to tail. */
  bend: 0,
  /** The floor row the drawn fish rests above; 0 for none. */
  floor: 0,
  zoom: 4,
  /** For the play runs: the tank's inner width the depth is a share of, the planar speed while crossing, and the crossing's seconds. */
  tankWidth: 225,
  speed: 12,
  crossSeconds: 1.6,
  /** Playback speed, 1 real time. */
  playSpeed: 0.5,
  /** Whether the eyes look at the pointer. */
  lookAt: true,
  /**
   * Scrubbing a crossing by hand: how far through a crossing to the back, or to the front, the
   * fish is shown, 0 to 100 per cent of the whole run (the crossing and the settling after it);
   * -1 leaves the view to the other sliders. Moving one puts the other back to -1.
   */
  scrubBack: -1,
  scrubFront: -1,
};
type Key = keyof typeof S;

let time = 0;
let pointer: Pt | null = null;

// ------------------------------------------------------------ the fish

const lookOf = (): FishLook => {
  const stage = stageFor(S.growth);
  return {
    stage,
    form: stage === 'fry' || stage === 'juvenile' ? null : { eyeScale: 1, finScale: 1, tailScale: 1, barbels: 0, blotches: 0, scars: 0 },
    illness: { ich: 0, finrot: 0, swimBladder: 0 },
    health: 1,
    dead: false,
    fade: 0,
    seed: S.seed % 100000,
    gulp: 0,
    genome: rollGenome(S.seed),
    torn: 0,
    fed: 0,
  };
};

/** The spine laid from its head along a heading, bent evenly by `bend`, with joint `pivot` at the centre. */
const layBody = (heading: number, bend: number, pivot: number): Pt[] => {
  const length = lengthFor(S.growth);
  const seg = length / (JOINTS - 1);
  const j: Pt[] = [{ x: 0, y: 0 }];
  for (let i = 1; i < JOINTS; i++) {
    const a = heading + Math.PI + (bend * (i - 0.5)) / (JOINTS - 1);
    j.push({ x: j[i - 1].x + Math.cos(a) * seg, y: j[i - 1].y + Math.sin(a) * seg });
  }
  const p = j[Math.min(JOINTS - 1, Math.max(0, pivot))];
  const dx = CX - p.x;
  const dy = CY - p.y;
  for (const q of j) {
    q.x += dx;
    q.y += dy;
  }
  return j;
};

/** How the fish is drawn this frame, from the sliders or from a run. */
interface Shown {
  /** The perspective in force, body lengths, and the share of foreshortening the body takes. */
  perspective?: number;
  foreshorten?: number;
  /** Whether the approach leads the view, so the drawing is anchored at the head rather than the pivot. */
  approachLed?: boolean;
  /** Whether the fish is moving or turning, which is when the end-on drawing tilts with the heading. */
  moving?: boolean;
  joints: Pt[];
  heading: number;
  squash: number;
  eyes: Eyes;
  scale: number;
  yaw: number;
  approach: number;
  z: number;
  pivot: number;
}

/** The stepped size for a depth, as the view model's steps mode gives it going deeper. */
const steppedScale = (z: number): number => {
  let level = 0;
  for (let i = 0; i < VIEW.sizeUp.length; i++) if (z > VIEW.sizeUp[i]) level = i + 1;
  return VIEW.sizeSteps[Math.min(level, VIEW.sizeSteps.length - 1)];
};

/** The view the sliders describe: the turn's squash and the approach composed as the model composes them. */
const manualView = (): Shown => {
  const heading = S.heading * RAD;
  const turnSq = S.turnStepped ? nearestView(S.turnSquash, VIEW.views) : S.turnSquash;
  const turnYaw = Math.acos(Math.min(1, Math.max(0, turnSq)));
  const approach = S.approach * RAD;
  const flipping = turnSq < 1;
  const sign: 1 | -1 = flipping ? (S.turnAway ? -1 : 1) : approach < 0 ? -1 : 1;
  const yaw = composeYaw(flipping ? 'flip' : 'free', turnYaw, sign, approach);
  const raw = Math.max(0.05, Math.cos(Math.abs(yaw)));
  const squash = VIEW.stepped ? nearestView(raw, VIEW.views) : raw;
  const eyes: Eyes = squash <= VIEW.endOn ? (yaw < 0 ? 'none' : 'front') : 'side';
  const scale = VIEW.sizeMode === 'steps' ? steppedScale(S.z) : scaleAt(S.z);
  return { joints: layBody(heading, S.bend, S.pivot), heading, squash, eyes, scale, yaw, approach, z: S.z, pivot: S.pivot, approachLed: !flipping && approach !== 0 && Math.abs(approach) >= turnYaw };
};

// ------------------------------------------------------------ a run

type PlayKind = 'turn' | 'back' | 'front' | 'both';

/** A run of the view model over a synthetic body: a turn stepped as the body steps it, a crossing at the body's pace, or both. */
class Run {
  readonly model = new FishViewModel();
  t = 0;
  heading: number;
  joints: Pt[];
  z: number;
  vz = 0;
  zEnd: number;
  crossing: boolean;
  turnAt: number | null;
  flipping = false;
  flipAway = false;
  faceStep = 0;
  faceGoal = 0;
  faceTimer = 0;
  face = 1;
  mirrored = 0;
  settle = 0;
  done = false;
  speed = 0;
  readonly frames: Uint8Array[] = [];
  readonly views: number[] = [];

  constructor(readonly kind: PlayKind) {
    this.heading = S.heading * RAD;
    this.joints = layBody(this.heading, S.bend, S.pivot);
    this.crossing = kind !== 'turn';
    this.z = kind === 'front' ? 1 : kind === 'back' ? 0 : S.z;
    this.zEnd = kind === 'front' ? 0 : kind === 'back' ? 1 : S.z;
    if (kind === 'both') {
      this.z = S.z < 0.5 ? 0 : 1;
      this.zEnd = 1 - this.z;
    }
    this.turnAt = kind === 'turn' ? 0 : kind === 'both' ? 0.3 * S.crossSeconds : null;
    this.model.reset(this.z);
  }

  /** Seconds each stepped view holds, as the body has it for this length, without the body's unevenness. */
  private get meanStep(): number {
    return Math.min(VIEW.stepMax, VIEW.stepBase + lengthFor(S.growth) * VIEW.stepPerPx);
  }

  private startFlip(): void {
    this.flipping = true;
    this.flipAway = S.turnAway;
    this.faceGoal = VIEW.views.length - 1;
    this.faceTimer = 0;
  }

  /** As the body's mirror: the joints reflected about the point where the pivot is drawn, the heading with them. */
  private mirror(scale: number): void {
    const head = this.joints[0];
    const pivot = this.joints[Math.min(JOINTS - 1, S.pivot)];
    const px = head.x + (pivot.x - head.x) * scale;
    for (const j of this.joints) j.x = 2 * px - j.x;
    this.heading = Math.atan2(Math.sin(Math.PI - this.heading), Math.cos(Math.PI - this.heading));
    this.mirrored += 1;
  }

  step(dt: number): Shown {
    this.t += dt;
    // The crossing: z at a steady pace, the fish swimming on at the chosen planar speed meanwhile.
    if (this.crossing && this.z !== this.zEnd) {
      const rate = 1 / Math.max(0.05, S.crossSeconds);
      const dz = this.zEnd - this.z;
      const move = Math.sign(dz) * Math.min(Math.abs(dz), rate * dt);
      this.z += move;
      this.vz = move / dt;
      this.speed = S.speed;
    } else {
      this.vz = 0;
      this.speed = this.crossing ? S.speed * Math.max(0, 1 - this.settle) : 0;
    }
    if (this.turnAt !== null && !this.flipping && this.mirrored === 0 && this.t >= this.turnAt) this.startFlip();
    // The turn's steps, as the body steps them: to the last view, mirror, and back to side-on.
    if (this.flipping) {
      this.faceTimer -= dt;
      if (this.faceTimer <= 0 && this.faceStep !== this.faceGoal) {
        this.faceTimer = this.meanStep;
        this.faceStep += this.faceGoal > this.faceStep ? 1 : -1;
        this.face = VIEW.views[this.faceStep];
        const last = VIEW.views.length - 1;
        if (this.faceStep === last && this.faceGoal === last) {
          this.mirror(this.model.scale);
          this.faceGoal = 0;
        } else if (this.faceStep === 0 && this.faceGoal === 0) this.flipping = false;
      }
    }
    this.model.update({
      dt,
      speed: this.speed,
      vz: this.vz,
      z: this.z,
      spanPx: S.tankWidth * VIEW.depthSpan,
      flipping: this.flipping,
      flipAway: this.flipAway,
      face: this.face,
      held: false,
      heldAway: false,
    });
    // Once the turn and the crossing are over, the run settles for most of a second, so the size catches up.
    const turnDone = this.turnAt === null || (this.mirrored > 0 && !this.flipping);
    const crossDone = !this.crossing || this.z === this.zEnd;
    if (turnDone && crossDone) this.settle += dt;
    if (turnDone && crossDone && this.settle > 0.8) this.done = true;
    if (this.t > 12) this.done = true;
    return {
      perspective: this.model.perspective,
      foreshorten: this.model.foreshorten,
      approachLed: this.model.approachLed && !this.flipping,
      moving: this.flipping || this.speed > 0 || (this.crossing && this.z !== this.zEnd),
      joints: this.joints,
      heading: this.heading,
      squash: this.model.squash,
      eyes: this.model.eyes,
      scale: this.model.scale,
      yaw: this.model.yaw,
      approach: this.model.approach,
      z: this.z,
      pivot: S.pivot,
    };
  }
}

let run: Run | null = null;
let lastRun: Run | null = null;

/**
 * The frame of a crossing at a share of its run, from a fresh run stepped there without painting:
 * first counted to its end, then stepped again to the frame, so a slider lands on the same frame
 * the play would have drawn at that moment. Null when no crossing is being scrubbed.
 */
const scrubView = (): { shown: Shown; t: number; frames: number; at: number } | null => {
  const kind: PlayKind | null = S.scrubBack >= 0 ? 'back' : S.scrubFront >= 0 ? 'front' : null;
  if (!kind) return null;
  const share = Math.min(100, Math.max(0, kind === 'back' ? S.scrubBack : S.scrubFront)) / 100;
  const count = new Run(kind);
  let frames = 0;
  while (!count.done && frames < 2000) {
    count.step(1 / 60);
    frames++;
  }
  const at = Math.round(share * Math.max(0, frames - 1));
  const r = new Run(kind);
  let shown = r.step(1 / 60);
  for (let f = 1; f <= at && !r.done; f++) shown = r.step(1 / 60);
  return { shown, t: r.t, frames, at };
};

// ------------------------------------------------------------ drawing

const raster = new Raster(W, H);
const canvas = document.getElementById('fish') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const back = document.createElement('canvas');
back.width = W;
back.height = H;
const bctx = back.getContext('2d')!;
let image = bctx.createImageData(W, H);
const strip = document.getElementById('strip') as HTMLCanvasElement;
const sctx = strip.getContext('2d')!;
const readout = document.getElementById('readout')!;

/** Draws the fish as shown into the raster and the canvas, and tells what was drawn. */
const paint = (shown: Shown, tailPhase: number, finPhase: number, tailAmp: number): void => {
  raster.clear(PAPER);
  const look = lookOf();
  const length = lengthFor(S.growth);
  const segLen = length / (JOINTS - 1);
  const head = shown.joints[0];
  const pivotIndex = Math.min(JOINTS - 1, Math.max(0, shown.pivot));
  const pivot = shown.joints[pivotIndex];
  const scales = perspectiveScales(shown.joints, pivot, shown.heading, shown.yaw, length, shown.perspective ?? directional(VIEW, shown.yaw > 0).perspective);
  const fore = shown.foreshorten ?? directional(VIEW, shown.yaw > 0).foreshorten;
  const anchor = shown.approachLed ? head : pivot;
  const joints = projectJoints(shown.joints, pivot, head, shown.heading, bodySquash(shown.squash, fore), shown.scale, scales, anchor);
  if (S.floor > 0) {
    for (let x = 0; x < W; x += 2) raster.seti(x, S.floor, INK);
    restAboveFloor(joints, segLen * shown.scale, S.floor, maxHalfWidth(length * shown.scale, look.stage));
  }
  const view: FishView = {
    joints,
    scales,
    length: length * shown.scale,
    segLen: segLen * shown.scale,
    baseSegLen: segLen,
    tailAmp,
    tailPhase,
    finPhase,
    squash: shown.squash,
    eyes: shown.eyes,
    haze: BACK_HAZE * Math.min(1, Math.max(0, (1 - shown.scale) / (1 - BACK_SCALE))),
    centre: joints[pivotIndex],
    tilt: shown.moving === false ? 0 : headingTilt(shown.heading),
    yaw: shown.yaw,
  };
  drawFish(raster, view, look, S.lookAt ? pointer : null, time);
  // The pivot, as a single paper dot, so the point the turn keeps still can be seen.
  raster.seti(Math.round(view.centre.x), Math.round(view.centre.y), raster.get(view.centre.x, view.centre.y) === INK ? PAPER : INK);
  blit();
  const deg = (a: number) => `${a >= 0 ? '+' : ''}${(a / RAD).toFixed(0)}°`;
  const at = VIEW.views.indexOf(shown.squash);
  readout.textContent =
    `squash ${shown.squash.toFixed(2)}${at >= 0 ? ` (view ${at + 1} of ${VIEW.views.length})` : ''}  yaw ${deg(shown.yaw)}  approach ${deg(shown.approach)}  eyes ${shown.eyes}\n` +
    `scale ${shown.scale.toFixed(3)}  z ${shown.z.toFixed(2)}  heading ${deg(shown.heading)}  tilt ${deg(headingTilt(shown.heading))}  ${look.stage} ${length.toFixed(0)} px` +
    (run ? `  |  running ${run.kind} t=${run.t.toFixed(2)}s` : scrubNote ? `  |  ${scrubNote}` : lastRun ? `  |  last run: ${lastRun.kind}, ${lastRun.frames.length} frames` : '');
};
/** What the scrub sliders show, for the readout: which crossing, the frame and its time. */
let scrubNote = '';

const blit = (): void => {
  const zoom = Math.max(1, Math.round(S.zoom));
  if (canvas.width !== W * zoom || canvas.height !== H * zoom) {
    canvas.width = W * zoom;
    canvas.height = H * zoom;
  }
  blitToImageData(raster, image, MOODS.day);
  bctx.putImageData(image, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(back, 0, 0, W * zoom, H * zoom);
};

/** The last run under the fish: up to 32 of its frames, evenly spaced, cropped about the centre, in rows. */
const drawStrip = (r: Run): void => {
  const n = Math.min(32, r.frames.length);
  if (!n) return;
  const cw = 100;
  const ch = 80;
  const gap = 4;
  const zoom = 2;
  const perRow = Math.max(1, Math.floor(canvas.width / ((cw + gap) * zoom)));
  const rows = Math.ceil(n / perRow);
  strip.width = perRow * (cw + gap) * zoom;
  strip.height = rows * (ch + gap + 6) * zoom;
  sctx.imageSmoothingEnabled = false;
  const pal = MOODS.day;
  const paper = `rgb(${pal.paper.join(',')})`;
  const ink = `rgb(${pal.ink.join(',')})`;
  sctx.fillStyle = paper;
  sctx.fillRect(0, 0, strip.width, strip.height);
  const tile = document.createElement('canvas');
  tile.width = cw;
  tile.height = ch;
  const tctx = tile.getContext('2d')!;
  const img = tctx.createImageData(cw, ch);
  const crop = new Raster(cw, ch);
  for (let k = 0; k < n; k++) {
    const fi = Math.round((k * (r.frames.length - 1)) / Math.max(1, n - 1));
    const px = r.frames[fi];
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) crop.px[y * cw + x] = px[(y + CY - ch / 2) * W + (x + CX - cw / 2)];
    blitToImageData(crop, img, pal);
    tctx.putImageData(img, 0, 0);
    const col = k % perRow;
    const row = Math.floor(k / perRow);
    const x = col * (cw + gap) * zoom;
    const y = row * (ch + gap + 6) * zoom;
    sctx.drawImage(tile, x, y, cw * zoom, ch * zoom);
    sctx.strokeStyle = '#3a3348';
    sctx.strokeRect(x + 0.5, y + 0.5, cw * zoom - 1, ch * zoom - 1);
    sctx.fillStyle = ink;
    sctx.font = `${5 * zoom}px ui-monospace, monospace`;
    sctx.fillText(`${(fi / 60).toFixed(2)}s  ${r.views[fi]?.toFixed(2) ?? ''}`, x + 2, y + ch * zoom + 5 * zoom);
  }
  document.getElementById('strip-note')!.textContent = `The last run (${r.kind}, ${r.frames.length} frames at 60 a second), ${n} of them here: time and squash under each.`;
};

// ------------------------------------------------------------ the loop

let acc = 0;
let last = performance.now();
const frame = (now: number): void => {
  const real = Math.min(0.1, (now - last) / 1000);
  last = now;
  time += real;
  if (run) {
    acc += real * S.playSpeed;
    while (acc >= 1 / 60 && run && !run.done) {
      acc -= 1 / 60;
      stepRun(run, 1 / 60);
    }
    if (run?.done) finishRun();
  } else {
    S.tailPhase = (S.tailPhase + TAU * 0.9 * real) % TAU;
    S.finPhase = (S.finPhase + TAU * 1.6 * real) % TAU;
    const scrub = scrubView();
    scrubNote = scrub ? `scrubbing: cross to ${S.scrubBack >= 0 ? 'back' : 'front'}, frame ${scrub.at + 1} of ${scrub.frames}, t=${scrub.t.toFixed(2)}s` : '';
    paint(scrub ? scrub.shown : manualView(), S.tailPhase, S.finPhase, S.tailAmp);
    syncOutputs();
  }
  requestAnimationFrame(frame);
};

const stepRun = (r: Run, dt: number): void => {
  const shown = r.step(dt);
  S.tailPhase = (S.tailPhase + TAU * (0.9 + r.speed / 20) * dt) % TAU;
  S.finPhase = (S.finPhase + TAU * (r.speed > 2 ? 1.2 : 3.2) * dt) % TAU;
  paint(shown, S.tailPhase, S.finPhase, Math.min(1, S.tailAmp + r.speed / 40));
  r.frames.push(raster.px.slice());
  r.views.push(shown.squash);
};

const finishRun = (): void => {
  if (!run) return;
  lastRun = run;
  run = null;
  drawStrip(lastRun);
};

const play = (kind: PlayKind): void => {
  run = new Run(kind);
  acc = 0;
};

/** Runs a play to its end at once, for pictures and checks, and draws its strip. */
const runAll = (kind: PlayKind): Run => {
  const r = new Run(kind);
  run = r;
  while (!r.done) stepRun(r, 1 / 60);
  finishRun();
  return r;
};

const stop = (): void => {
  if (run) finishRun();
};

// ------------------------------------------------------------ controls

const el = (id: string) => document.getElementById(id)!;
const jsonBox = el('json') as HTMLTextAreaElement;
const err = el('err');

const fmt = (v: number, step: number): string => (step >= 1 ? v.toFixed(0) : step >= 0.1 ? v.toFixed(1) : step >= 0.01 ? v.toFixed(2) : v.toFixed(3));

interface Ctl {
  refresh: () => void;
}
const ctls: Ctl[] = [];

/** The lab's own state as it started, for the reset buttons. */
const S0 = JSON.parse(JSON.stringify(S)) as typeof S;
/**
 * What a control's getter gives with everything at its defaults: the defaults are put in place for
 * a moment, read through the control's own getter, and the live values put back, so every control
 * has a reset without naming its default twice.
 */
const defaultOf = <T,>(get: () => T): T => {
  const liveView = JSON.parse(viewParamsJson()) as string;
  const liveS = JSON.parse(JSON.stringify(S)) as typeof S;
  setViewParams(DEFAULT_VIEW);
  Object.assign(S, S0);
  const d = get();
  const back = parseViewParams(liveView);
  if (back.ok) setViewParams(back.params);
  Object.assign(S, liveS);
  return d;
};
const resetButton = (parent: HTMLElement, reset: () => void): void => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'reset';
  b.textContent = '↺';
  b.title = 'Back to the default';
  b.addEventListener('click', () => {
    reset();
    onParamsChanged();
  });
  parent.append(b);
};

const slider = (parent: HTMLElement, label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, title = ''): void => {
  const row = document.createElement('div');
  row.className = 'ctl';
  const lab = document.createElement('label');
  lab.textContent = label;
  lab.title = title || label;
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(get());
  input.dataset.label = label;
  const out = document.createElement('output');
  out.textContent = fmt(get(), step);
  input.addEventListener('input', () => {
    set(Number(input.value));
    out.textContent = fmt(get(), step);
    onParamsChanged();
  });
  row.append(lab, input, out);
  resetButton(row, () => set(defaultOf(get)));
  parent.append(row);
  ctls.push({
    refresh: () => {
      input.value = String(get());
      out.textContent = fmt(get(), step);
    },
  });
};

const toggle = (parent: HTMLElement, label: string, get: () => boolean, set: (v: boolean) => void): void => {
  const row = document.createElement('div');
  row.className = 'ctl';
  const lab = document.createElement('label');
  lab.textContent = label;
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = get();
  input.dataset.label = label;
  input.addEventListener('change', () => {
    set(input.checked);
    onParamsChanged();
  });
  row.append(lab, input, document.createElement('span'));
  resetButton(row, () => set(defaultOf(get)));
  parent.append(row);
  ctls.push({ refresh: () => (input.checked = get()) });
};

const choice = (parent: HTMLElement, label: string, options: string[], get: () => string, set: (v: string) => void): void => {
  const row = document.createElement('div');
  row.className = 'ctl';
  const lab = document.createElement('label');
  lab.textContent = label;
  const sel = document.createElement('select');
  sel.dataset.label = label;
  for (const o of options) {
    const opt = document.createElement('option');
    opt.value = o;
    opt.textContent = o;
    sel.append(opt);
  }
  sel.value = get();
  sel.addEventListener('change', () => {
    set(sel.value);
    onParamsChanged();
  });
  row.append(lab, sel, document.createElement('span'));
  resetButton(row, () => set(defaultOf(get)));
  parent.append(row);
  ctls.push({ refresh: () => (sel.value = get()) });
};

const num = (k: Key) => () => S[k] as number;
const setNum = (k: Key) => (v: number) => ((S as unknown as Record<string, number>)[k] = v);

const fishControls = el('fish-controls');
slider(fishControls, 'growth (fry to behemoth)', 0, 60, 1, num('growth'), setNum('growth'), 'Growth points: fry under 6, juvenile to 16, adult to 40, behemoth after');
slider(fishControls, 'genome seed', 0, 9999, 1, num('seed'), setNum('seed'));
slider(fishControls, 'heading (0 right, 90 down)', 0, 360, 1, num('heading'), setNum('heading'), 'Degrees in the screen\'s sense: 0 right, 90 down, 180 left, 270 up');
slider(fishControls, 'spine bend (rad)', -1.2, 1.2, 0.05, num('bend'), setNum('bend'));
slider(fishControls, 'tail amplitude', 0, 1, 0.05, num('tailAmp'), setNum('tailAmp'));
slider(fishControls, 'tail phase (rad)', 0, 6.28, 0.05, num('tailPhase'), setNum('tailPhase'), 'The tail beats on its own; this sets it where it is now');
slider(fishControls, 'drawn pivot (joint)', 0, JOINTS - 1, 1, num('pivot'), setNum('pivot'), 'The joint the turn is drawn about, where an end-on fish is drawn; the game uses 14, or 0 at a hole');
slider(fishControls, 'floor row (0 none)', 0, H - 1, 1, num('floor'), setNum('floor'), 'A gravel line the drawn fish may not lie under');
slider(fishControls, 'zoom', 1, 8, 1, num('zoom'), setNum('zoom'));
toggle(fishControls, 'eyes follow the pointer', () => S.lookAt, (v) => (S.lookAt = v));

const viewControls = el('view-controls');
slider(viewControls, 'turn view (1 side-on)', 0.05, 1, 0.01, num('turnSquash'), setNum('turnSquash'), 'How far the turn through the depth has gone, as how side-on the body is');
toggle(viewControls, 'turn view snapped to steps', () => S.turnStepped, (v) => (S.turnStepped = v));
toggle(viewControls, 'turn shows the tail end', () => S.turnAway, (v) => (S.turnAway = v));
slider(viewControls, 'approach (-90 tail, +90 nose)', -90, 90, 1, num('approach'), setNum('approach'), 'The angle the fish swims toward (+) or away from (-) the viewer');
slider(viewControls, 'depth z (0 front, 1 back)', 0, 1, 0.01, num('z'), setNum('z'));
slider(
  viewControls,
  'scrub: cross to back, % of the run (-1 off)',
  -1,
  100,
  1,
  () => S.scrubBack,
  (v) => {
    S.scrubBack = v;
    if (v >= 0) S.scrubFront = -1;
  },
  'Shows the frame the crossing to the back would draw this far through its run, settling included; the sliders above are not read while this is on',
);
slider(
  viewControls,
  'scrub: cross to front, % of the run (-1 off)',
  -1,
  100,
  1,
  () => S.scrubFront,
  (v) => {
    S.scrubFront = v;
    if (v >= 0) S.scrubBack = -1;
  },
  'Shows the frame the crossing to the front would draw this far through its run, settling included',
);

const playControls = el('play-controls');
slider(playControls, 'playback speed', 0.05, 1, 0.05, num('playSpeed'), setNum('playSpeed'), '1 is real time');
slider(playControls, 'planar speed while crossing (px/s)', 0, 60, 1, num('speed'), setNum('speed'), 'The body\'s speed across the glass during a crossing; a slow crossing tilts further');
slider(playControls, 'crossing seconds', 0.3, 6, 0.1, num('crossSeconds'), setNum('crossSeconds'), 'The body crosses in 1.5 s at cruise and 4.5 s when still');
slider(playControls, 'tank inner width (px)', 100, 400, 1, num('tankWidth'), setNum('tankWidth'), 'The depth span is a share of this');

const paramControls = el('param-controls');
let paramKey = '';
/** The sliders for the parameter set, built again whenever the number of views or sizes changes. */
const buildParamControls = (): void => {
  const key = `${VIEW.views.length}:${VIEW.sizeSteps.length}`;
  if (key === paramKey) return;
  paramKey = key;
  paramControls.replaceChildren();
  ctls.splice(ctls.findIndex((c) => c === paramMark) + 1);
  slider(paramControls, 'number of stepped views', 2, 8, 1, () => VIEW.views.length, (n) => {
    // Views spread evenly in angle from side-on to the last, which is kept.
    const lastYaw = Math.acos(VIEW.views[VIEW.views.length - 1]);
    const v: number[] = [];
    for (let i = 0; i < n; i++) v.push(i === 0 ? 1 : Math.round(Math.cos((lastYaw * i) / (n - 1)) * 100) / 100);
    VIEW.views = v;
  });
  for (let i = 1; i < VIEW.views.length; i++)
    slider(paramControls, `view ${i + 1} squash`, 0.05, 0.99, 0.01, () => VIEW.views[i], (v) => {
      const lo = i + 1 < VIEW.views.length ? VIEW.views[i + 1] + 0.01 : 0.05;
      const hi = VIEW.views[i - 1] - 0.01;
      VIEW.views[i] = Math.min(hi, Math.max(lo, v));
    });
  slider(paramControls, 'end-on at or under', 0.05, 0.95, 0.01, () => VIEW.endOn, (v) => (VIEW.endOn = v), 'A squash at or under this draws the face or the tail end');
  slider(paramControls, 'step seconds: base', 0, 0.5, 0.005, () => VIEW.stepBase, (v) => (VIEW.stepBase = v));
  slider(paramControls, 'step seconds: per px of length', 0, 0.005, 0.0001, () => VIEW.stepPerPx, (v) => (VIEW.stepPerPx = v));
  slider(paramControls, 'step seconds: cap', 0.01, 1, 0.01, () => VIEW.stepMax, (v) => (VIEW.stepMax = v));
  slider(paramControls, 'step seconds: startled', 0.01, 0.5, 0.005, () => VIEW.stepFast, (v) => (VIEW.stepFast = v));
  slider(paramControls, 'depth span (share of width)', 0.05, 2, 0.01, () => VIEW.depthSpan, (v) => (VIEW.depthSpan = v), 'The tank\'s front-to-back depth as a share of its inner width');
  for (const [title, D] of [
    ['CROSSING TO THE BACK (and at rest)', VIEW as Directional],
    ['CROSSING TO THE FRONT (toward you)', VIEW.front],
  ] as [string, Directional][]) {
    const h = document.createElement('div');
    h.className = 'sub';
    h.textContent = title;
    paramControls.append(h);
    slider(paramControls, 'approach gain', 0, 3, 0.01, () => D.approachGain, (v) => (D.approachGain = v), 'atan(gain x depth speed / planar speed)');
    slider(paramControls, 'approach smoothing (s)', 0, 1, 0.01, () => D.approachSmooth, (v) => (D.approachSmooth = v));
    slider(paramControls, 'approach view hold (s)', 0, 1, 0.01, () => D.approachHold, (v) => (D.approachHold = v));
    toggle(paramControls, 'approach snapped to steps', () => D.stepped, (v) => (D.stepped = v));
    choice(paramControls, 'size mode', ['smooth', 'steps'], () => D.sizeMode, (v) => (D.sizeMode = v as 'smooth' | 'steps'));
    slider(paramControls, 'size lag (s)', 0, 2, 0.01, () => D.sizeLag, (v) => (D.sizeLag = v), 'How long the size change trails the depth, so the tilt shows first');
    slider(paramControls, 'size ease rate (/s)', 0.1, 30, 0.1, () => D.sizeRate, (v) => (D.sizeRate = v));
    slider(paramControls, 'perspective (viewer distance, body lengths; 0 off)', 0, 12, 0.1, () => D.perspective, (v) => (D.perspective = v), 'The near end of a turned or tilted body drawn larger, the far end smaller');
    slider(paramControls, 'body foreshortening (share of the view\'s)', 0, 1, 0.01, () => D.foreshorten, (v) => (D.foreshorten = v), '1 flattens the body by the full cosine of the yaw; less keeps it longer and leaves the perspective to show the depth');
  }
  const h2 = document.createElement('div');
  h2.className = 'sub';
  h2.textContent = 'BOTH WAYS';
  paramControls.append(h2);
  for (let i = 1; i < VIEW.sizeSteps.length; i++) {
    slider(paramControls, `size step ${i + 1}`, 0.3, 1, 0.01, () => VIEW.sizeSteps[i], (v) => (VIEW.sizeSteps[i] = v));
    slider(paramControls, `  deeper than (going back)`, 0, 1, 0.01, () => VIEW.sizeUp[i - 1], (v) => (VIEW.sizeUp[i - 1] = v));
    slider(paramControls, `  nearer than (coming forward)`, 0, 1, 0.01, () => VIEW.sizeDown[i - 1], (v) => (VIEW.sizeDown[i - 1] = v));
  }
  slider(paramControls, 'eye narrowing gain', 0, 1, 0.01, () => VIEW.eyeGain, (v) => (VIEW.eyeGain = v), 'How much of the body\'s squash the eye takes');
  slider(paramControls, 'eye narrowing floor', 0.1, 1, 0.01, () => VIEW.eyeMin, (v) => (VIEW.eyeMin = v));
};
/** Marks where the parameter controls start in the refresh list, so they can be rebuilt. */
const paramMark: Ctl = { refresh: () => undefined };
ctls.push(paramMark);
buildParamControls();

let jsonShown = '';
const syncOutputs = (): void => {
  const j = viewParamsJson();
  if (j !== jsonShown && document.activeElement !== jsonBox) {
    jsonShown = j;
    jsonBox.value = j;
  }
};

const onParamsChanged = (): void => {
  buildParamControls();
  for (const c of ctls) c.refresh();
  syncOutputs();
};

const loadJson = (text: string): boolean => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    err.textContent = `Not JSON: ${(e as Error).message}`;
    return false;
  }
  const res = parseViewParams(raw);
  if (!res.ok) {
    err.textContent = res.error;
    return false;
  }
  setViewParams(res.params);
  err.textContent = '';
  jsonShown = '';
  onParamsChanged();
  return true;
};

el('load').addEventListener('click', () => loadJson(jsonBox.value));
el('reset').addEventListener('click', () => {
  setViewParams(DEFAULT_VIEW);
  err.textContent = '';
  jsonShown = '';
  onParamsChanged();
});
el('copy').addEventListener('click', () => {
  void navigator.clipboard?.writeText(viewParamsJson());
});
for (const b of el('play').querySelectorAll<HTMLButtonElement>('button')) {
  b.addEventListener('click', () => {
    const k = b.dataset.play as PlayKind | 'stop';
    if (k === 'stop') stop();
    else play(k);
  });
}
canvas.addEventListener('pointermove', (e) => {
  const rect = canvas.getBoundingClientRect();
  pointer = { x: ((e.clientX - rect.left) / rect.width) * W, y: ((e.clientY - rect.top) / rect.height) * H };
});
canvas.addEventListener('pointerleave', () => (pointer = null));

syncOutputs();
requestAnimationFrame(frame);

// A handle for automated pictures and checks.
(window as unknown as { fishlab: unknown }).fishlab = {
  state: S,
  params: VIEW,
  set: (key: Key, value: number | boolean) => {
    (S as unknown as Record<string, number | boolean>)[key] = value;
    onParamsChanged();
  },
  load: loadJson,
  play,
  runAll,
  stop,
  get running() {
    return !!run;
  },
  get lastRun() {
    return lastRun ? { kind: lastRun.kind, frames: lastRun.frames.length, views: lastRun.views.slice(), mirrored: lastRun.mirrored } : null;
  },
  paint: () => paint(manualView(), S.tailPhase, S.finPhase, S.tailAmp),
};
