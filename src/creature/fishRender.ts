/**
 * Draws the fish from its spine. Every pixel of the body is shaded from
 * body-space coordinates (distance along the body, offset across it), so the
 * scales and markings move with the fish instead of shimmering over it.
 */
import { clamp, hash2 } from '../util/math';
import { noise2 } from '../util/noise';
import { INK, PAPER, dither, hazeDrops } from '../render/raster';
import type { Pixel, Pt, Raster } from '../render/raster';
import type { Stage } from '../world/constants';
import type { AdultForm, Illness } from '../world/types';
import type { Barbels, DorsalShape, FinBands, Genome, HeadShape, Lateral, Membrane, Pattern, PelvicShape, Scales, TailShape } from '../world/genome';
import { JOINTS } from './body';
import type { FishBody } from './body';
import { VIEW } from './viewParams';

/**
 * The body as it is drawn: its spine already placed for depth and for a turn
 * through the depth. `squash` is how side-on the fish is (1 side-on, small
 * head-on); `eyes` says which eyes show.
 */
export type FishView = Pick<FishBody, 'joints' | 'length' | 'segLen' | 'tailAmp' | 'tailPhase' | 'finPhase'> & {
  squash: number;
  eyes: 'side' | 'front' | 'none';
  /** Segment length at full size: markings and fin rays keep their spacing when the fish is drawn smaller. */
  baseSegLen: number;
  /** Share of ink thinned for depth, 0 to 1, applied in the body's own coordinates so it moves with the fish. */
  haze: number;
  /** The point the fish turns about, where an end-on fish is drawn. */
  centre: Pt;
  /**
   * How far the body's up axis is turned from the screen's, in radians, for the end-on drawing:
   * a fish coming at you nose-up shows its face tilted. Level when left out.
   */
  tilt?: number;
  /**
   * The yaw the fish is drawn at, radians, positive toward the viewer, so a three-quarter view
   * shows which way it goes: toward you, its far eye shows at the snout; away, its tail fin
   * stands over its body. Left out, a three-quarter view shows neither.
   */
  yaw?: number;
  /** How large each joint is drawn under perspective, 1 at the pivot; every joint 1 when left out. */
  scales?: readonly number[];
};

export interface FishLook {
  stage: Stage;
  form: AdultForm | null;
  illness: Illness;
  health: number;
  dead: boolean;
  /** 0 for a whole body, 1 when a dead fish has dissolved. */
  fade: number;
  seed: number;
  /** Mouth open while eating. */
  gulp: number;
  /** The body and fins the fish was born with; null draws the plain fish every fish once was. */
  genome: Genome | null;
  /** How torn the fins are after fin rot, 0 to 1, from a juvenile on. */
  torn: number;
  /** How well fed the body looks, from -1 gaunt to 1 well fed, from a juvenile on. */
  fed: number;
}

/** The genome as it shows at this stage: not at all in a fry, half in a juvenile, wholly in a grown fish. */
interface Shape {
  depth: number;
  back: number;
  belly: number;
  deepest: number;
  tail: TailShape | null;
  tailLength: number;
  dorsal: DorsalShape | null;
  finLength: number;
  /** The face. The eye's size and height and the set of the mouth show half in a juvenile; the eye
   * ring and barbels only from adult size, and lips only on a behemoth. */
  eye: number;
  eyeHeight: number;
  eyeRing: boolean;
  /** How far the snout is turned up (positive) or down, in half-widths of the body. */
  mouthSet: number;
  barbels: Barbels;
  lips: number;
  /** The head's shape, and how far toward it from the round head every fish starts with. */
  head: HeadShape;
  headK: number;
  /** Half-width of the body where the tail fin joins it, as a share of the deepest. */
  tailEnd: number;
  /** Pelvic fins, from adult size; null draws none. */
  pelvic: PelvicShape | null;
  pectoral: number;
  /** The membrane and bands of the fins, from adult size: too fine for a juvenile's small fins. */
  membrane: Membrane;
  finBands: FinBands;
  /** The drawn tail beat: its width and its speed, as factors; half in a juvenile, none in a fry. */
  beat: number;
  beatSpeed: number;
}

const PLAIN = {
  eye: 1,
  eyeHeight: 0,
  eyeRing: false,
  mouthSet: 0,
  barbels: 'none' as Barbels,
  lips: 0,
  head: 'round' as HeadShape,
  headK: 0,
  tailEnd: 0.18,
  pelvic: null,
  pectoral: 1,
  membrane: 'clear' as Membrane,
  finBands: 'none' as FinBands,
  beat: 1,
  beatSpeed: 1,
};

const shapeOf = (look: FishLook): Shape => {
  const g = look.genome;
  const k = !g || look.stage === 'fry' ? 0 : look.stage === 'juvenile' ? 0.5 : 1;
  if (!g || k === 0) return { depth: 1, back: 0, belly: 0, deepest: 0.35, tail: null, tailLength: 1, dorsal: null, finLength: 1, ...PLAIN };
  const adult = k === 1;
  return {
    head: g.head,
    headK: k,
    tailEnd: 0.18 + (0.08 + 0.24 * g.tailBase - 0.18) * k,
    pelvic: adult ? g.pelvic : null,
    pectoral: 1 + (g.pectoral - 1) * k,
    membrane: adult ? g.membrane : 'clear',
    finBands: adult ? g.finBands : 'none',
    beat: 1 + (g.beat - 1) * k,
    // Whole thousandths, so the phase, which the body wraps after a thousand turns, stays smooth.
    beatSpeed: Math.round((1 + (g.beatSpeed - 1) * k) * 1000) / 1000,
    eye: 1 + (g.eye - 1) * k,
    eyeHeight: g.eyeHeight * k,
    eyeRing: adult && g.eyeRing,
    mouthSet: (g.mouth === 'up' ? 0.6 : g.mouth === 'down' ? -0.55 : 0) * k,
    barbels: adult ? g.barbels : 'none',
    lips: look.stage === 'behemoth' ? g.lips : 0,
    depth: 1 + (g.depth - 1) * k,
    back: g.back * k,
    belly: g.belly * k,
    deepest: g.deepest,
    tail: g.tail,
    tailLength: 1 + (g.tailLength - 1) * k,
    dorsal: g.dorsal,
    finLength: 1 + (g.finLength - 1) * k,
  };
};

/**
 * The markings as they show at this stage, as tones from 0 (paper) to 16 (ink): none in a fry,
 * fainter and coarser in a juvenile, and all of them in a grown fish. Scales, the tail spot and
 * spotted fins are too fine for a juvenile and show only from adult size.
 */
interface Marks {
  pattern: Pattern;
  count: number;
  size: number;
  /** The body's tone, and whether it is dark enough to show its marks pale. */
  base: number;
  dark: boolean;
  /** The marks' tone, and how strong they are from 0 to 1. */
  mark: number;
  strength: number;
  scales: Scales;
  lateral: Lateral;
  tailSpot: boolean;
  finSpots: boolean;
}

const marksOf = (look: FishLook): Marks | null => {
  const g = look.genome;
  if (!g || look.stage === 'fry') return null;
  const adult = look.stage !== 'juvenile';
  const tone = g.tone * (adult ? 1 : 0.6);
  const dark = tone > 0.62;
  const base = dark ? Math.round(9 + (3 * (tone - 0.62)) / 0.38) : tone > 0.38 ? Math.round(1 + (3 * (tone - 0.38)) / 0.24) : 0;
  const strength = g.markStrength * (adult ? 1 : 0.6);
  const mark = dark ? clamp(Math.min(base - 7, Math.round(4 - 4 * strength)), 0, 16) : clamp(Math.max(base + 7, Math.round(adult ? 11 + 5 * strength : 10 + 3 * strength)), 0, 16);
  // A juvenile shows only the bold patterns, and few of each mark: mottling, spotted fins and a
  // solid lateral line are too fine for its size.
  const fine = g.pattern === 'mottled' || g.pattern === 'finspots';
  return {
    pattern: adult || !fine ? g.pattern : 'none',
    count: adult ? g.marks : Math.min(g.marks, 4.4),
    size: adult ? g.markSize : Math.max(0.6, g.markSize),
    base,
    dark,
    mark,
    strength,
    scales: adult ? g.scales : 'none',
    lateral: adult || g.lateral !== 'solid' ? g.lateral : 'dotted',
    tailSpot: adult && g.tailSpot,
    finSpots: adult && g.pattern === 'finspots',
  };
};

/** One ray of a fin, from where it leaves the body to its tip; k keys its thinning for depth. */
interface FinRay {
  base: Pt;
  tip: Pt;
  k: number;
}

/** Length of each tail ray, as a factor, by its place across the fan: u from -1 to 1, a = |u|. */
const tailRay = (shape: TailShape | null, a: number, spread: number): number => {
  switch (shape) {
    case 'round':
      return 1 - 0.3 * a * a;
    case 'square':
      return 0.85 / Math.cos(a * spread);
    case 'deepfork':
      return 0.3 + 0.75 * Math.pow(a, 0.9);
    case 'spade':
      return 0.65 + 0.55 * Math.pow(1 - a, 1.5);
    case 'lyre':
      return 0.45 + 1.25 * Math.pow(a, 5);
    case 'veil':
      return 1.35 - 0.15 * a;
    case 'sword':
    case 'forked':
    default:
      return 0.6 + 0.4 * a;
  }
};

/** Height of the dorsal fin at t along the body, as a factor; 0 where there is none. `odd` alternates rays. */
const dorsalAt = (shape: DorsalShape | null, t: number, odd: boolean): number => {
  const bump = (a: number, b: number) => (t > a && t < b ? Math.sin((Math.PI * (t - a)) / (b - a)) : 0);
  switch (shape) {
    case 'round':
      return bump(0.32, 0.72);
    case 'low':
      return 0.6 * bump(0.28, 0.85);
    case 'sail': {
      const u = (t - 0.22) / 0.58;
      return u > 0 && u < 1 ? 1.9 * Math.sin(Math.PI * u) * (1 - 0.5 * u) : 0;
    }
    case 'spiny':
      return 1.1 * bump(0.3, 0.8) * (odd ? 1 : 0.65);
    case 'split':
      return 0.9 * bump(0.28, 0.47) + 0.8 * bump(0.55, 0.78);
    default:
      return bump(0.32, 0.9);
  }
};

const WIDTH_RATIO: Record<Stage, number> = { fry: 0.17, juvenile: 0.12, adult: 0.1, behemoth: 0.085 };

/** Each head's length along the body, the width of the snout's tip, and how quickly it fills out. */
const HEADS: Record<HeadShape, { hl: number; tip: number; pow: number }> = {
  round: { hl: 0.08, tip: 0.32, pow: 1 },
  pointed: { hl: 0.19, tip: 0.1, pow: 0.85 },
  blunt: { hl: 0.05, tip: 0.66, pow: 0.7 },
};

/** Where the eye sits along the body, a little further back behind a long snout. */
const eyeIndex = (stage: Stage, shape: Shape): number =>
  Math.max(1, Math.round(JOINTS * eyeAt(stage, shape)));
const eyeAt = (stage: Stage, shape: Shape): number =>
  stage === 'fry' ? 0.07 : 0.09 + (shape.head === 'pointed' ? 0.035 : shape.head === 'blunt' ? -0.01 : 0) * shape.headK;

/** Half-width of the body at a position t along it, as a fraction of the maximum. */
const profile = (t: number, stage: Stage, shape: Shape): number => {
  const headBulge = stage === 'fry' ? 1.15 : 1;
  const snout = (h: { hl: number; tip: number; pow: number }) => (h.tip + (1 - h.tip) * Math.sin((Math.PI / 2) * (t / h.hl)) ** h.pow) * headBulge;
  if (t < 0.22) {
    const round = t < 0.08 ? snout(HEADS.round) : headBulge - (headBulge - 1) * ((t - 0.08) / 0.14);
    if (!shape.headK || shape.head === 'round') return round;
    const h = HEADS[shape.head];
    return round + ((t < h.hl ? snout(h) : 1) - round) * shape.headK;
  }
  return 1 - (1 - shape.tailEnd) * Math.pow((t - 0.22) / 0.78, 1.25);
};

export const maxHalfWidth = (length: number, stage: Stage): number => Math.max(1.4, length * WIDTH_RATIO[stage]);

interface Frame {
  q: Pt[];
  n: Pt[];
  /** Half-widths toward +n and toward -n. */
  wp: number[];
  wm: number[];
  W: number;
  /** Which side of the spine is the back, +1 or -1 along the normal: the side facing up. */
  backSide: 1 | -1;
}

/** Joint positions with the swimming wave applied, their normals, and the half-widths of back and belly. */
const frameOf = (body: FishView, stage: Stage, shape: Shape, fed = 0): Frame => {
  const W = maxHalfWidth(body.length, stage);
  const q: Pt[] = [];
  const n: Pt[] = [];
  const w: number[] = [];
  const j = body.joints;
  const waves = stage === 'fry' ? 0.8 : stage === 'behemoth' ? 1.4 : 1.1;
  // Each fish beats its tail its own way: wider or narrower, quicker or slower, in the drawing only.
  const ampPx = Math.min(W * 1.1, 1.2 + body.length * 0.045) * body.tailAmp * shape.beat;
  const phase = body.tailPhase * shape.beatSpeed;
  for (let i = 0; i < JOINTS; i++) {
    const a = j[Math.max(0, i - 1)];
    const b = j[Math.min(JOINTS - 1, i + 1)];
    const tx = a.x - b.x;
    const ty = a.y - b.y;
    const tl = Math.hypot(tx, ty) || 1;
    n.push({ x: -ty / tl, y: tx / tl });
  }
  for (let i = 0; i < JOINTS; i++) {
    const t = i / (JOINTS - 1);
    const off = Math.sin(phase - t * waves * Math.PI * 2) * ampPx * Math.pow(t, 1.6);
    q.push({ x: j[i].x + n[i].x * off, y: j[i].y + n[i].y * off });
    w.push(W * shape.depth * profile(t, stage, shape) * (body.scales?.[i] ?? 1));
  }
  // Recompute normals on the waved spine so the outline follows the wave.
  const normals = (to: number): void => {
    for (let i = 0; i < to; i++) {
      const a = q[Math.max(0, i - 1)];
      const b = q[Math.min(JOINTS - 1, i + 1)];
      const tx = a.x - b.x;
      const ty = a.y - b.y;
      const tl = Math.hypot(tx, ty) || 1;
      n[i] = { x: -ty / tl, y: tx / tl };
    }
  };
  normals(JOINTS);
  // The back is the side that faces up, whichever way the fish faces; behind the head it arches by
  // the genome's back, and the belly hangs by its belly, deepest about where the genome says.
  const mid = n[Math.round(JOINTS * 0.4)];
  const backSide: 1 | -1 = mid.y > 0 ? -1 : 1;
  // The set of the mouth turns the snout up toward the back or down toward the belly.
  if (shape.mouthSet) {
    const reach = Math.ceil((JOINTS - 1) * 0.2);
    for (let i = 0; i < reach; i++) {
      const k = shape.mouthSet * W * shape.depth * (1 - i / reach) ** 2 * backSide;
      q[i] = { x: q[i].x + n[i].x * k, y: q[i].y + n[i].y * k };
    }
    normals(reach + 1);
  }
  const arch = (t: number, at: number) => (t < 0.08 ? 0 : Math.exp(-(((t - at) / 0.24) ** 2)));
  // A well-fed fish fills out at the belly; a gaunt one's belly sinks and its back thins.
  const gut = (t: number, wide: number) => Math.exp(-(((t - 0.45) / wide) ** 2));
  const wb = w.map((v, i) => v * (1 + 0.45 * shape.back * arch(i / (JOINTS - 1), shape.deepest)) * (1 + 0.1 * fed * gut(i / (JOINTS - 1), 0.3)));
  const wl = w.map(
    (v, i) => v * (1 + 0.5 * shape.belly * arch(i / (JOINTS - 1), shape.deepest + 0.08)) * (1 + (fed > 0 ? 0.3 : 0.42) * fed * gut(i / (JOINTS - 1), 0.2)),
  );
  return { q, n, wp: backSide > 0 ? wb : wl, wm: backSide > 0 ? wl : wb, W, backSide };
};

/**
 * A fish seen end-on, from the front or from behind, at the middle of a turn
 * through the depth, swimming straight at you or away, or in the mouth of a
 * hole: an oval with its fins, and both eyes when it faces you. The oval stands
 * up the body's own up axis, so a fish coming at you nose-up shows its face
 * tilted by its heading (`view.tilt`); level, every pixel is as it always was.
 */
const drawEndOn = (r: Raster, view: FishView, look: FishLook, lookAt: Pt | null): void => {
  const W = maxHalfWidth(view.length, look.stage);
  const shape = shapeOf(look);
  const c = view.centre;
  // End-on, the end shown is the near one: the face coming at you stands larger, the tail end going away smaller.
  const near = view.scales ? ((view.yaw ?? 0) < 0 ? view.scales[view.scales.length - 1] : view.scales[0]) : 1;
  const rx = Math.max(1.5, 0.55 * W * near, 0.5 * view.length * view.squash);
  const ry = Math.max(1.5, W * shape.depth * near);
  const t = Math.round(view.haze * 16);
  const ink = (x: number, y: number): Pixel => (hazeDrops(x, y, t) ? PAPER : INK);
  const cx = Math.round(c.x);
  const cy = Math.round(c.y);
  const tilt = view.tilt ?? 0;
  const level = Math.abs(tilt) < 0.02;
  const cs = Math.cos(tilt);
  const sn = Math.sin(tilt);
  /** A point in the drawing's own frame (x across the face, y down it) placed on the screen. */
  const at = (x: number, y: number): Pt => (level ? { x: cx + x, y: cy + y } : { x: cx + x * cs - y * sn, y: cy + x * sn + y * cs });
  const dot = (x: number, y: number, v: Pixel): void => {
    const p = at(x, y);
    r.seti(Math.round(p.x), Math.round(p.y), v);
  };
  // Dorsal and ventral fins stand up and down from the oval.
  const fin = Math.max(1, Math.round(0.55 * W * (look.form?.finScale ?? 1) * shape.finLength));
  const top = Math.round(cy - ry) - cy;
  const bottom = Math.round(cy + ry) - cy;
  for (let k = 1; k <= fin; k++) {
    const up = at(0, top - k);
    dot(0, top - k, ink(Math.round(up.x), Math.round(up.y) - top));
    if (look.stage !== 'fry') {
      const dn = at(0, bottom + k);
      dot(0, bottom + k, ink(Math.round(dn.x), Math.round(dn.y) - bottom));
    }
  }
  // The pectoral fins paddle out to either side.
  const flap = Math.sin(view.finPhase) > 0 ? 1 : 0;
  const spread = Math.max(2, Math.round(W * 0.7));
  for (const side of [-1, 1]) {
    const a = at(side * rx, ry * 0.2);
    const b = at(side * (rx + spread + flap), ry * 0.2 + Math.max(1, Math.round(W * 0.35)) + flap);
    r.line(a.x, a.y, b.x, b.y, INK);
  }
  // A thin rim and a sparse stipple inside, so the face stays open rather than a solid lozenge.
  const grain = W >= 4 ? 1 : 2;
  const fill = (x: number, y: number, u: number, v: number): Pixel => (u * u + v * v > 0.62 ? ink(x, y) : dither(x + 1, y + 2, grain) ? ink(x, y) : PAPER);
  if (level) r.ellipseFn(cx, cy, rx, ry, fill);
  else {
    // The oval turned by the tilt: each pixel's centre taken back into the drawing's frame.
    const reach = Math.ceil(Math.max(rx, ry) + 1);
    for (let y = cy - reach; y <= cy + reach; y++)
      for (let x = cx - reach; x <= cx + reach; x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const u = (dx * cs + dy * sn) / Math.max(rx, 0.5);
        const v = (-dx * sn + dy * cs) / Math.max(ry, 0.5);
        if (u * u + v * v <= 1) r.seti(x, y, fill(x, y, u, v));
      }
  }
  if (view.eyes === 'none') {
    // From behind, the tail fin shows edge-on over the body: one thin line standing straight up the
    // screen, swaying left and right with the tail's beat as the fish swims away, forked at its ends.
    const tl = Math.round(ry * 1.3);
    const sway = Math.round(Math.sin(view.tailPhase) * Math.max(1, ry * 0.45) * Math.min(1, view.tailAmp / 0.3 + 0.2));
    const x = cx + sway;
    // A clear edge either side of the line, so it reads over the body's shading.
    for (let y = cy - tl; y <= cy + tl; y++) {
      r.seti(x - 1, y, PAPER);
      r.seti(x + 1, y, PAPER);
    }
    r.line(x, cy - tl, x, cy + tl, INK);
    r.seti(x - 1, cy - tl - 1, INK);
    r.seti(x + 1, cy - tl - 1, INK);
    r.seti(x - 1, cy + tl + 1, INK);
    r.seti(x + 1, cy + tl + 1, INK);
    return;
  }
  if (look.dead) return;
  // From the front, an eye on each side of the head: a small half-moon bump standing just proud of
  // the head's outline, drawn only where it lies outside the head, with a pupil looking where the
  // fish looks.
  const eyeDy = Math.round(cy - ry * (0.25 + 0.3 * shape.eyeHeight)) - cy;
  const re = Math.max(1, Math.round(W * 0.22 * (look.form?.eyeScale ?? 1) * shape.eye));
  const ex = rx - 0.5;
  for (const side of [-1, 1]) {
    const e = at(side * ex, eyeDy);
    if (W < 4) {
      // A small fish gets one pixel standing out of the outline on each side.
      const o = at(side * (rx + 0.5), eyeDy);
      r.seti(Math.round(o.x), Math.round(o.y), INK);
      continue;
    }
    const reach = re + 1;
    const ox = Math.round(e.x);
    const oy = Math.round(e.y);
    for (let y = oy - reach; y <= oy + reach; y++)
      for (let x = ox - reach; x <= ox + reach; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const d = Math.hypot(px - e.x, py - e.y);
        if (d > re) continue;
        // Back into the drawing's frame: inside the head the bump is not drawn.
        const dx = px - cx;
        const dy = py - cy;
        const u = (dx * cs + dy * sn) / Math.max(rx, 0.5);
        const v = (-dx * sn + dy * cs) / Math.max(ry, 0.5);
        if (u * u + v * v <= 1) continue;
        r.seti(x, y, d > re - 0.6 ? INK : PAPER);
      }
    // The pupil sits in the bump, drawn toward whatever the fish looks at.
    if (re >= 2) {
      const sx = ox + side * Math.max(1, Math.round(re * 0.5)) + (lookAt ? Math.sign(lookAt.x - ox) : 0) * (re >= 3 ? 1 : 0);
      const sy = oy + (lookAt ? Math.sign(lookAt.y - oy) : 0) * (re >= 3 ? 1 : 0);
      r.seti(sx, sy, INK);
    }
  }
};

const mod = (a: number, m: number): number => ((a % m) + m) % m;

/**
 * Shades a marked body: the outline, the gill arc, the pattern in the marks' tone over the body's
 * tone, the lateral line, the scales and the tail spot, each pixel from where it lies on the body
 * (s along it at full size, v across it from -1 to 1), so the markings move with the fish. Lines
 * drawn over the markings take the colour that contrasts with what lies beneath them.
 */
const markedShader = (
  m: Marks,
  look: FishLook,
  shape: Shape,
  f: Frame,
  body: FishView,
  gillS: number,
): ((s: number, v: number, lat: number, wv: number, sa: number, sb: number) => Pixel) => {
  const { wp, wm, W, backSide } = f;
  const seg = body.baseSegLen;
  const kscale = body.segLen / Math.max(1e-6, seg);
  const Lf = seg * (JOINTS - 1);
  const Wf = W / kscale;
  const eyeS = (eyeIndex(look.stage, shape) / (JOINTS - 1)) * Lf;
  const trunk0 = gillS + 1;
  const trunk1 = Lf * 0.93;
  const iTS = Math.round((JOINTS - 1) * 0.77);
  const spotS = 0.77 * Lf;
  const spotR = Math.max(1.5, 0.72 * Math.min(wp[iTS], wm[iTS]));
  const adult = look.stage !== 'juvenile';
  const big = look.stage === 'behemoth';
  const cell = m.scales === 'coarse' ? (big ? 9 : 7) : m.scales === 'diamond' ? (big ? 7 : 6) : big ? 6 : 5;
  // Small marks need a strong tone to read at all.
  const strong = m.dark ? (m.mark <= 2 ? 0 : 2) : m.mark >= 13.5 ? 16 : 13;
  const solid = m.dark ? 0 : 16;
  const patterned = m.pattern !== 'none' && m.pattern !== 'finspots';
  const seed = look.seed;
  const ich = look.illness.ich;
  const scars = look.form?.scars ?? 0;
  const blot = look.form?.blotches ?? 0;
  const ink = (sa: number, sb: number, tone: number): Pixel => (dither(sa, sb, tone) ? INK : PAPER);

  /** The tone of the pattern where d runs from -1 at the belly to 1 at the back and y is across at full size, toward the back; -1 off it. */
  const patternAt = (s: number, d: number, y: number): number => {
    switch (m.pattern) {
      case 'bars': {
        if (s < trunk0 || s > trunk1 || Math.abs(d) > 0.97) return -1;
        const n = clamp(Math.round(m.count), 2, 8);
        const ph = ((s - trunk0) / (trunk1 - trunk0)) * n;
        return ph - Math.floor(ph) < 0.26 + 0.3 * m.size ? m.mark : -1;
      }
      case 'stripes': {
        if (s < eyeS + Wf * 0.4 || s > trunk1) return -1;
        const n = m.count < 4.5 ? 1 : m.count < 7 ? 2 : 3;
        const half = (0.12 + 0.12 * m.size) * (n === 1 ? 1.4 : n === 3 ? 0.8 : 1);
        const centres = n === 1 ? [0.08] : n === 2 ? [0.45, -0.3] : [0.58, 0.02, -0.55];
        for (const c of centres) if (Math.abs(d - c) < half) return m.mark;
        return -1;
      }
      case 'spots': {
        if (s < trunk0 || s > Lf * 0.9) return -1;
        // Each spot sits in a cell of its own, so spots never run together; on a big fish they grow
        // with it. They are solid, since a dithered spot reads as a speck; faint ones are smaller.
        const cs = Math.max(3.6 + 4.4 * m.size, Wf * (0.6 + 0.7 * m.size));
        const ci = Math.floor(s / cs);
        const cj = Math.floor((y + 64) / cs);
        if (hash2(ci, cj, seed + 11) > 0.2 + 0.06 * m.count) return -1;
        const jx = (hash2(ci, cj, seed + 12) - 0.5) * cs * 0.25;
        const jy = (hash2(ci, cj, seed + 13) - 0.5) * cs * 0.25;
        const rr = cs * (0.22 + 0.08 * m.strength) + 0.45;
        return Math.hypot(s - (ci + 0.5) * cs - jx, y + 64 - (cj + 0.5) * cs - jy) < rr ? solid : -1;
      }
      case 'saddle': {
        if (s < gillS || s > trunk1) return -1;
        const n = clamp(Math.round(m.count / 2), 1, 4);
        const ph = ((s - gillS) / (trunk1 - gillS)) * n;
        const fr = ph - Math.floor(ph);
        if (fr < 0.12 || fr > 0.72) return -1;
        return d > 1 - (0.9 + 0.7 * m.size) * Math.sin((Math.PI * (fr - 0.12)) / 0.6) ? (m.dark ? Math.min(m.mark, 4) : Math.max(m.mark, 10)) : -1;
      }
      case 'eyebar': {
        const w = Math.max(1, Wf * (0.22 + 0.2 * m.size));
        if (Math.abs(s - eyeS) < w) return strong;
        // With many marks, a second bar behind the gills, as a clownfish wears.
        if (m.count > 5.5 && Math.abs(s - gillS - Wf * 0.9) < w * 0.9) return strong;
        return -1;
      }
      case 'bellyline':
        if (s < gillS || s > trunk1) return -1;
        return d < -0.45 + 0.25 * m.size && d > -0.8 ? m.mark : -1;
      case 'mottled': {
        if (s < gillS * 0.6) return -1;
        const sc = Math.max(2.6 + 2 * m.size, Wf * (0.35 + 0.3 * m.size));
        return noise2(s / sc, (y + 64) / (sc * 0.8), seed + 21) > 0.62 - 0.05 * m.count ? m.mark : -1;
      }
      default:
        return -1;
    }
  };

  return (s, v, lat, wv, sa, sb) => {
    const av = Math.abs(v);
    if (av > 1 - 1.05 / wv) return INK;
    // On a dark body a pale rim inside the outline keeps the fish's edge readable.
    if (m.dark && av > 1 - 2.1 / wv) return PAPER;
    const y = (lat * backSide) / kscale;
    const pt = patternAt(s, v * backSide, y);
    const ground = pt >= 0 ? pt : m.base;
    const contrast: Pixel = ground >= 8 ? PAPER : INK;
    // Gill arc behind the head.
    if (Math.abs(s - gillS - (1 - v * v) * W * 0.45) < 0.55) return contrast;
    if (ich > 0.15) {
      const ci = Math.floor(s / 3);
      const cj = Math.floor(sb / 3);
      if (hash2(ci, cj, seed + 5) < ich * 0.35) return sa - ci * 3 === 1 && sb - cj * 3 === 1 ? INK : PAPER;
    }
    if (scars > 0.2 && s > gillS) {
      // A scar: a short slash in the colour that shows against what lies under it, edged with the other.
      const k = Math.floor(s / 9);
      if (hash2(k, 3, seed) < scars * 0.6) {
        // Shallower than the scales' diagonals, and set in a clear band of skin, so it never reads as a scale.
        const ds = s - (k + 0.5) * 9;
        const off = y - (hash2(k, 4, seed) - 0.5) * Wf - ds * (hash2(k, 6, seed) < 0.5 ? 0.4 : -0.4);
        if (Math.abs(ds) < 3.6 && Math.abs(off) < 2.1) return Math.abs(off) < 0.6 ? contrast : contrast === INK ? PAPER : INK;
      }
    }
    if (blot > 0.1 && noise2(s / 6, v * 1.6 + seed * 0.001, seed) > 0.55 - blot * 0.3) return ink(sa, sb, m.dark ? Math.max(0, m.base - 7) : 10);
    if (m.tailSpot) {
      const dd = Math.hypot((s - spotS) * kscale, lat);
      if (dd < spotR * 0.7) return m.dark ? PAPER : INK;
      if (dd < spotR + 0.8) return m.dark ? INK : PAPER;
    }
    if (m.lateral !== 'none' && Math.abs(lat) < 0.5 && s > gillS && s < trunk1 && (m.lateral === 'solid' || sa % 2 === 0)) return contrast;
    // The marks cover the scales, so they read as whole shapes.
    if (pt >= 0) return ink(sa, sb, pt);
    if (m.scales !== 'none' && s > trunk0 && av < 0.92) {
      // Between marks the scales are dotted, so the ground stays light and the marks stand out.
      if ((mod(sa + sb, cell) === 0 || mod(sa - sb, cell) === 0) && (!patterned || (sa & 1) === 0)) return contrast;
      // Diamond scales shade every other scale, like a harlequin's coat.
      if (m.scales === 'diamond' && ((Math.floor((sa + sb) / cell) + Math.floor((sa - sb) / cell)) & 1) === 0)
        return ink(sa, sb, m.dark ? m.base - 5 : m.base + 4);
    }
    if (adult && !m.dark && av > 0.7 && s > gillS) return ink(sa, sb, Math.max(4, m.base + 2));
    return ink(sa, sb, m.base);
  };
};

export const drawFish = (r: Raster, body: FishView, look: FishLook, lookAt: Pt | null, time: number): void => {
  const squash = body.squash;
  if (squash <= VIEW.endOn && !look.dead) {
    drawEndOn(r, body, look, lookAt);
    return;
  }
  const shape = shapeOf(look);
  const f = frameOf(body, look.stage, shape, look.stage === 'fry' ? 0 : clamp(look.fed, -1, 1));
  const { q, n, wp, wm, W, backSide } = f;
  /** Half-width toward one side of the spine: +1 along the normal, -1 against it. */
  const wd = (i: number, side: number): number => (side > 0 ? wp[i] : wm[i]);
  // Markings and fin spacing use the full-size segment, so they do not shift as the fish changes depth.
  const seg = body.baseSegLen;
  const hz = Math.round(body.haze * 16);
  /** A line of a fin, thinned for depth by its own pixel count from the root, so the thinning travels with it. */
  const ray = (x0: number, y0: number, x1: number, y1: number, k: number): void => {
    if (!hz) return r.line(x0, y0, x1, y1, INK);
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let i = 0; i <= steps; i++) if (((i * 5 + k) & 15) >= hz) r.set(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, INK);
  };
  const form = look.form;
  const finrot = look.illness.finrot;
  const torn = look.stage === 'fry' ? 0 : clamp(look.torn, 0, 1);
  const mk = marksOf(look);
  /**
   * A fin from its rays: each ray, the membrane edge from tip to tip unless the fin is spiny or
   * bare, and the spots of a fish whose fins are spotted, set between the rays so they show.
   */
  const drawFin = (whole: FinRay[], kind: 'fold' | 'spiny' | 'bare', salt: number): void => {
    // Fins torn by fin rot keep their notches until they mend: some rays stop short, and the
    // membrane is gone beside them. Which rays is fixed for the fish, so the tears stay put.
    const cut = whole.map((f) => kind !== 'bare' && torn > 0 && hash2(f.k, salt, look.seed + 17) < torn * 0.5);
    const rays = whole.map((f, idx) => {
      if (!cut[idx]) return f;
      const m = 0.35 + 0.3 * hash2(f.k, salt, look.seed + 18);
      return { ...f, tip: { x: f.base.x + (f.tip.x - f.base.x) * m, y: f.base.y + (f.tip.y - f.base.y) * m } };
    });
    let prev: FinRay | null = null;
    const kept = rays.map((f) => keep(Math.round(f.tip.x), Math.round(f.tip.y)));
    rays.forEach((f, idx) => {
      if (kept[idx]) {
        ray(f.base.x, f.base.y, f.tip.x, f.tip.y, f.k);
        if (prev && finrot < 0.4 && kind === 'fold' && !cut[idx] && !cut[idx - 1]) ray(prev.tip.x, prev.tip.y, f.tip.x, f.tip.y, f.k + 3);
      }
      prev = f;
    });
    if (kind === 'bare') return;
    const bands = shape.finBands === 'band' ? [0.55] : shape.finBands === 'bands' ? [0.38, 0.72] : shape.finBands === 'edge' ? [0.8] : [];
    const along = (f: FinRay, m: number): Pt => ({ x: f.base.x + (f.tip.x - f.base.x) * m, y: f.base.y + (f.tip.y - f.base.y) * m });
    for (let idx = 1; idx < rays.length; idx++) {
      if (!kept[idx] || !kept[idx - 1]) continue;
      const a = rays[idx - 1];
      const b = rays[idx];
      const short = Math.min(Math.hypot(a.tip.x - a.base.x, a.tip.y - a.base.y), Math.hypot(b.tip.x - b.base.x, b.tip.y - b.base.y));
      if (short < 3) continue;
      // A dotted membrane: a dotted ray between each pair of rays, which moves with the fin.
      if (shape.membrane === 'dotted') {
        const p0 = along(a, 0.5);
        const p1 = along(b, 0.5);
        const q0 = { x: (a.base.x + b.base.x) / 2, y: (a.base.y + b.base.y) / 2 };
        const q1 = { x: (a.tip.x + b.tip.x) / 2, y: (a.tip.y + b.tip.y) / 2 };
        if (Math.hypot(p0.x - p1.x, p0.y - p1.y) >= 1.6) dots(q0.x, q0.y, q1.x, q1.y, b.k + 7);
      }
      for (const m of bands) {
        const pa = along(a, m);
        const pb = along(b, m);
        ray(pa.x, pa.y, pb.x, pb.y, b.k + 9);
      }
      if (!mk?.finSpots) continue;
      const m = idx % 2 ? 0.42 : 0.74;
      const pa = along(a, m);
      const pb = along(b, m);
      if (Math.hypot(pa.x - pb.x, pa.y - pb.y) < 2.2) continue;
      const cx = (pa.x + pb.x) / 2;
      const cy = (pa.y + pb.y) / 2;
      ray(cx, cy, cx, cy, b.k + 5);
    }
  };
  /** Every other pixel of a line, thinned for depth like a ray. */
  const dots = (x0: number, y0: number, x1: number, y1: number, k: number): void => {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let i = 1; i < steps; i += 2) if (!hz || ((i * 5 + k) & 15) >= hz) r.set(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, INK);
  };
  const finScale = form?.finScale ?? 1;
  const tailScale = form?.tailScale ?? 1;
  const fade = look.fade;
  const keep = (x: number, y: number) => fade <= 0 || hash2(x, y, 31) >= fade;

  // ---- fins behind the body
  if (look.stage === 'fry') {
    for (let i = Math.round(JOINTS * 0.35); i < JOINTS; i += 1)
      for (const side of [-1, 1]) {
        const ext = wd(i, side) + 1.3;
        const x = q[i].x + n[i].x * ext * side;
        const y = q[i].y + n[i].y * ext * side;
        if (i % 2 === 0 && keep(Math.round(x), Math.round(y))) r.set(x, y, INK);
      }
  } else {
    // The dorsal fin along the back, shaped by the genome, and the anal fin along the belly behind it:
    // rays joined by a membrane edge, except where the dorsal fin is spiny. A plain fish has the same
    // long fold on both edges.
    const step = Math.max(1, Math.round(2.6 / Math.max(seg, 0.2)));
    const spiny = shape.dorsal === 'spiny';
    const runs: { rays: FinRay[]; spiny: boolean; salt: number }[] = [];
    const open: (FinRay[] | null)[] = [null, null];
    let odd = false;
    for (let i = Math.round(JOINTS * 0.2); i <= Math.round(JOINTS * 0.92); i += step) {
      const t = i / (JOINTS - 1);
      odd = !odd;
      const dorsal = dorsalAt(shape.dorsal, t, odd);
      const anal = shape.dorsal === null ? dorsal : 0.8 * (t > 0.55 && t < 0.9 ? Math.sin((Math.PI * (t - 0.55)) / 0.35) : 0);
      const k = Math.min(JOINTS - 1, i + 1);
      const tx = q[k].x - q[i].x;
      const ty = q[k].y - q[i].y;
      const tl = Math.hypot(tx, ty) || 1;
      for (let si = 0; si < 2; si++) {
        const side = si ? 1 : -1;
        const len = W * 0.55 * finScale * shape.finLength * (side === backSide ? dorsal : anal) * (1 - finrot * 0.5);
        if (len < 0.8) {
          open[si] = null;
          continue;
        }
        const ex = q[i].x + n[i].x * wd(i, side) * side;
        const ey = q[i].y + n[i].y * wd(i, side) * side;
        const dx = n[i].x * side + (tx / tl) * 0.9;
        const dy = n[i].y * side + (ty / tl) * 0.9;
        const dl = Math.hypot(dx, dy) || 1;
        const rough = finrot > 0.2 ? 1 - finrot * hash2(i, side, look.seed) : 1;
        let run = open[si];
        if (!run) {
          run = [];
          open[si] = run;
          runs.push({ rays: run, spiny: spiny && side === backSide, salt: si + 1 });
        }
        run.push({ base: { x: ex, y: ey }, tip: { x: ex + (dx / dl) * len * rough, y: ey + (dy / dl) * len * rough }, k: i });
      }
    }
    for (const run of runs) drawFin(run.rays, run.spiny ? 'spiny' : 'fold', run.salt);
  }

  // Which way a fish turned part way through the depth goes: toward the viewer or away, or neither known.
  const toward = squash < 0.98 && (body.yaw ?? 0) > 0;
  const away = squash < 0.98 && (body.yaw ?? 0) < 0;
  // Tail fin: a fan of rays, forked in the middle. Behind the body, unless the fish goes away from the
  // viewer, when the tail is the nearer end and stands over the body.
  const drawTail = (): void => {
    const end = q[JOINTS - 1];
    const before = q[JOINTS - 4];
    const a = Math.atan2(end.y - before.y, end.x - before.x);
    const fancy = shape.tail === 'veil' || shape.tail === 'lyre';
    const rays = look.stage === 'fry' ? 5 : fancy ? 9 : 7;
    const spread = look.stage === 'fry' ? 0.45 : shape.tail === 'veil' ? 0.85 : 0.62;
    // Head-on, the tail fin hides behind the body; only its tips show above and below.
    const baseLen = W * (look.stage === 'fry' ? 1.6 : 1.9) * tailScale * shape.tailLength * (squash < 0.35 ? 0.55 : 1) * (body.scales?.[JOINTS - 1] ?? 1);
    const en = n[JOINTS - 1];
    const fan: FinRay[] = [];
    for (let k = 0; k < rays; k++) {
      const u = (k / (rays - 1)) * 2 - 1;
      const ra = a + u * spread;
      let fork = look.stage === 'fry' ? 1 : tailRay(shape.tail, Math.abs(u), spread);
      // A swordtail's lowest ray runs out long below the fan.
      if (shape.tail === 'sword' && Math.abs(u) === 1 && Math.sign((Math.cos(ra) - Math.cos(a)) * en.x + (Math.sin(ra) - Math.sin(a)) * en.y) !== backSide) fork *= 1.9 / Math.max(1, tailScale);
      const rough = 1 - finrot * 0.7 * (0.4 + 0.6 * hash2(k, 7, look.seed));
      const len = baseLen * fork * rough;
      // Seen from the front the tail fin is edge-on, so it narrows with the body.
      fan.push({ base: end, tip: { x: end.x + Math.cos(ra) * len * squash, y: end.y + Math.sin(ra) * len }, k: k * 7 });
    }
    drawFin(fan, look.stage === 'fry' ? 'bare' : 'fold', 5);
  };
  if (!away) drawTail();

  // The pectoral fin, paddling low on the flank: seen side-on it shows below the belly, never on the back.
  // A plain fish, drawn the same top and bottom, keeps one on each edge.
  if (look.stage !== 'fry') {
    const i = Math.round(JOINTS * 0.19);
    for (const side of look.genome ? [-backSide] : [-1, 1]) {
      const ex = q[i].x + n[i].x * wd(i, side) * side;
      const ey = q[i].y + n[i].y * wd(i, side) * side;
      const tail = { x: q[i + 2].x - q[i].x, y: q[i + 2].y - q[i].y };
      const tl = Math.hypot(tail.x, tail.y) || 1;
      const flap = 0.5 + 0.35 * Math.sin(body.finPhase + (side > 0 ? 0 : 1.3));
      for (let k = 0; k < 3; k++) {
        const mix = flap + k * 0.18;
        const dx = n[i].x * side * (1 - mix) + (tail.x / tl) * mix;
        const dy = n[i].y * side * (1 - mix) + (tail.y / tl) * mix;
        const dl = Math.hypot(dx, dy) || 1;
        const len = W * 1.05 * shape.pectoral * (1 - k * 0.15);
        ray(ex, ey, ex + (dx / dl) * len * (0.4 + 0.6 * squash), ey + (dy / dl) * len, k * 5 + (side > 0 ? 1 : 9));
      }
    }
  }

  // The pelvic fins under the belly behind the pectoral: a small paddle, or long feelers that trail and sway.
  if (shape.pelvic) {
    const i = Math.round(JOINTS * (shape.pelvic === 'feelers' ? 0.3 : 0.34));
    const side = -backSide;
    const ex = q[i].x + n[i].x * wd(i, side) * side;
    const ey = q[i].y + n[i].y * wd(i, side) * side;
    const tx = q[i + 2].x - q[i].x;
    const ty = q[i + 2].y - q[i].y;
    const tl = Math.hypot(tx, ty) || 1;
    const back = { x: tx / tl, y: ty / tl };
    const out = { x: n[i].x * side, y: n[i].y * side };
    if (shape.pelvic === 'small') {
      const len = W * 0.6 * Math.sqrt(finScale);
      const flap = 0.15 * Math.sin(body.finPhase + 2);
      const tips = [0.45 + flap, 0.75 + flap].map((mix) => {
        const dx = out.x * (1 - mix) + back.x * mix;
        const dy = out.y * (1 - mix) + back.y * mix;
        const dl = Math.hypot(dx, dy) || 1;
        return { x: ex + (dx / dl) * len, y: ey + (dy / dl) * len };
      });
      for (const [k, t] of tips.entries()) ray(ex, ey, t.x, t.y, k * 4 + 2);
      ray(tips[0].x, tips[0].y, tips[1].x, tips[1].y, 11);
    } else {
      const len = W * (2.2 + 0.8 * shape.finLength) * Math.sqrt(finScale);
      let prev = { x: ex, y: ey };
      for (let k = 1; k <= 7; k++) {
        const u = k / 7;
        const sway = Math.sin(time * 2.2 + k * 0.7) * (0.3 + 0.05 * len) * u;
        const a = len * 0.85 * u;
        const d = len * 0.42 * Math.sin(Math.PI * 0.5 * Math.min(1, u * 1.8)) + sway;
        const p = { x: ex + back.x * a + out.x * d, y: ey + back.y * a + out.y * d };
        ray(prev.x, prev.y, p.x, p.y, k * 3 + 1);
        prev = p;
      }
    }
  }

  // ---- the body, quad by quad
  const blot = form?.blotches ?? 0;
  const scars = form?.scars ?? 0;
  const ich = look.illness.ich;
  // The gill arc sits a fifth of the way back, measured at full size like the markings.
  const gillS = 0.2 * body.baseSegLen * (JOINTS - 1);
  const cell = look.stage === 'behemoth' ? 6 : 5;
  const shadeMarked = mk ? markedShader(mk, look, shape, f, body, gillS) : null;
  for (let i = 0; i < JOINTS - 1; i++) {
    const a = q[i];
    const b = q[i + 1];
    const La = { x: a.x + n[i].x * wp[i], y: a.y + n[i].y * wp[i] };
    const Ra = { x: a.x - n[i].x * wm[i], y: a.y - n[i].y * wm[i] };
    const Lb = { x: b.x + n[i + 1].x * wp[i + 1], y: b.y + n[i + 1].y * wp[i + 1] };
    const Rb = { x: b.x - n[i + 1].x * wm[i + 1], y: b.y - n[i + 1].y * wm[i + 1] };
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d2 = dx * dx + dy * dy || 1e-6;
    const shade = (x: number, y: number): Pixel | -1 => {
      const v0 = shadeRaw(x, y);
      if (v0 !== INK || !hz) return v0;
      // Depth thins the ink in the body's own coordinates, so the pattern swims with the fish.
      return hazeDrops(lastSa, lastSb, hz) ? PAPER : INK;
    };
    let lastSa = 0;
    let lastSb = 0;
    const shadeRaw = (x: number, y: number): Pixel | -1 => {
      if (!keep(x, y)) return -1;
      const px = x + 0.5;
      const py = y + 0.5;
      const tau = clamp(((px - a.x) * dx + (py - a.y) * dy) / d2, 0, 1);
      const cx = a.x + dx * tau;
      const cy = a.y + dy * tau;
      const nx = n[i].x + (n[i + 1].x - n[i].x) * tau;
      const ny = n[i].y + (n[i + 1].y - n[i].y) * tau;
      const lat = (px - cx) * nx + (py - cy) * ny;
      const wa = lat >= 0 ? wp : wm;
      const wv = Math.max(0.6, wa[i] + (wa[i + 1] - wa[i]) * tau);
      const v = lat / wv;
      const av = Math.abs(v);
      const s = (i + tau) * seg;
      const sa = Math.floor(s);
      if (shadeMarked) {
        // Marked in body space toward the back, so the markings look the same facing either way.
        lastSa = sa;
        lastSb = Math.floor(lat * backSide + 64);
        return shadeMarked(s, v, lat, wv, sa, lastSb);
      }
      const sb = Math.floor(lat + 64);
      lastSa = sa;
      lastSb = sb;
      if (av > 1 - 1.05 / wv) return INK;
      // Gill arc behind the head.
      if (look.stage !== 'fry' && Math.abs(s - gillS - (1 - v * v) * W * 0.45) < 0.55) return INK;
      if (ich > 0.15) {
        const ci = Math.floor(s / 3);
        const cj = Math.floor((lat + 64) / 3);
        if (hash2(ci, cj, look.seed + 5) < ich * 0.35) {
          const lx = Math.floor(s) - ci * 3;
          const ly = Math.floor(lat + 64) - cj * 3;
          if (lx === 1 && ly === 1) return INK;
          return PAPER;
        }
      }
      if (scars > 0.2) {
        const k = Math.floor(s / 9);
        if (hash2(k, 3, look.seed) < scars * 0.6 && Math.abs((s % 9) - (lat + 4)) < 0.5) return PAPER;
      }
      if (blot > 0.1 && noise2(s / 6, v * 1.6 + look.seed * 0.001, look.seed) > 0.55 - blot * 0.3)
        return dither(sa, sb, 10) ? INK : PAPER;
      switch (look.stage) {
        case 'fry':
          if (Math.abs(lat) < 0.5 && sa % 2 === 0) return INK;
          return dither(sa, sb, 1) ? INK : PAPER;
        case 'juvenile':
          if (Math.abs(lat) < 0.5 && sa % 2 === 0) return INK;
          if (Math.floor(s / 5) % 2 === 0 && s > gillS + 2) return dither(sa, sb, 6) ? INK : PAPER;
          return PAPER;
        default: {
          if (Math.abs(lat) < 0.5 && sa % 2 === 0) return INK;
          if (s > gillS + 1 && av < 0.92) {
            const p = (((sa + sb) % cell) + cell) % cell;
            const m = (((sa - sb) % cell) + cell) % cell;
            if (p === 0 || m === 0) return INK;
          }
          if (s < gillS) return PAPER;
          if (av > 0.7) return dither(sa, sb, 4) ? INK : PAPER;
          return PAPER;
        }
      }
    };
    r.triangle(La, Lb, Rb, shade);
    r.triangle(La, Rb, Ra, shade);
  }

  // ---- the face
  /** A point a share t along the spine and lat across it, toward the back. */
  const at = (t: number, lat: number): Pt => {
    const x = clamp(t, 0, 1) * (JOINTS - 1);
    const i = Math.min(JOINTS - 2, Math.floor(x));
    const u = x - i;
    const k = lat * backSide;
    return {
      x: q[i].x + (q[i + 1].x - q[i].x) * u + (n[i].x + (n[i + 1].x - n[i].x) * u) * k,
      y: q[i].y + (q[i + 1].y - q[i].y) * u + (n[i].y + (n[i + 1].y - n[i].y) * u) * k,
    };
  };
  const grown = look.stage === 'adult' || look.stage === 'behemoth';
  const len = body.length;
  if (look.genome && grown && fade <= 0.6) {
    // The mouth: a short gape back from the snout, slanting with the set of the mouth.
    const gape = (shape.mouthSet > 0 ? -0.38 : shape.mouthSet < 0 ? 0.16 : -0.1) * W;
    const jaw = (W * 0.7) / len;
    const lipColour: Pixel = mk?.dark ? PAPER : INK;
    if (shape.lips > 0.35) {
      // Thick lips on a behemoth: a full, rounded mouth at the tip of the snout.
      const lr = 0.6 + shape.lips * W * 0.13;
      const tip = at(0.004, 0);
      r.fillCircle(tip.x, tip.y, lr, INK);
      const g0 = at(0, 0);
      const g1 = at(jaw * 0.5, gape * 0.5);
      r.line(g0.x, g0.y, g1.x, g1.y, PAPER);
    }
    const m0 = at(0.006, 0);
    const m1 = at(jaw, gape);
    r.line(m0.x, m0.y, m1.x, m1.y, lipColour);
  }
  // Barbels hang from the mouth, swaying as the fish swims; play grows them longer, and a fish
  // raised on play grows a short pair even when its genome gave it none.
  const playBarbels = form?.barbels ?? 0;
  const barbels: Barbels = !grown ? 'none' : shape.barbels !== 'none' ? shape.barbels : playBarbels > 0.3 ? 'stub' : 'none';
  if (barbels !== 'none' && fade <= 0.6) {
    const grow = 1 + 0.6 * playBarbels;
    const fl = Math.hypot(q[0].x - q[2].x, q[0].y - q[2].y) || 1;
    const fwd = { x: (q[0].x - q[2].x) / fl, y: (q[0].y - q[2].y) / fl };
    const down = { x: -n[1].x * backSide, y: -n[1].y * backSide };
    const chin = at(0.02, -0.25 * W);
    const lip = at(0.004, 0.05 * W);
    const hang = (from: Pt, length: number, trail: boolean, phase: number): void => {
      let prev = from;
      for (let k = 1; k <= 6; k++) {
        const u = k / 6;
        const sway = Math.sin(time * 3 + k * 0.8 + phase) * (0.4 + 0.06 * length) * u;
        // A barbel reaches forward a little and hangs down and back; a whisker trails back along the flank.
        const along = trail ? length * (0.25 * Math.sin(Math.PI * u) - 0.6 * u) : length * (0.25 * Math.sin(Math.PI * u * 0.9) - 0.45 * u * u);
        const drop = (trail ? length * 0.55 * Math.sin(Math.PI * 0.5 * Math.min(1, u * 1.6)) : length * 0.8 * u) + sway;
        const p = { x: from.x + fwd.x * along + down.x * drop, y: from.y + fwd.y * along + down.y * drop };
        ray(prev.x, prev.y, p.x, p.y, k * 3 + phase);
        prev = p;
      }
    };
    if (barbels === 'stub') hang(chin, W * 1.1 * grow, false, 0);
    if (barbels === 'long') hang(chin, W * 2.2 * grow, false, 0);
    if (barbels === 'double') {
      hang(lip, W * 1.0 * grow, false, 1);
      hang(chin, W * 2.2 * grow, false, 0);
    }
    if (barbels === 'whisker') hang(lip, W * 3.2 * grow, true, 2);
  }

  // ---- the eye, set high or low on the head and kept inside it
  const ei = eyeIndex(look.stage, shape);
  const eyeScale = form?.eyeScale ?? 1;
  const re = (look.stage === 'fry' ? Math.max(1, W * 0.45) : Math.max(1, Math.min(W * 0.3 * eyeScale * shape.eye, W * shape.depth * 0.66))) * (body.scales?.[ei] ?? 1);
  const eyeSide = shape.eyeHeight >= 0 ? backSide : -backSide;
  const room = wd(ei, eyeSide);
  const eyeOff = eyeSide * Math.min(Math.abs(shape.eyeHeight) * room * 0.5, Math.max(0, room - re - 1.2));
  const eye = { x: q[ei].x + n[ei].x * eyeOff, y: q[ei].y + n[ei].y * eyeOff };
  const ex = Math.round(eye.x);
  const ey = Math.round(eye.y);
  if (fade > 0.6) return;
  if (look.dead) {
    const k = Math.max(1, Math.round(re));
    r.fillCircle(ex, ey, k + 1, PAPER);
    r.line(ex - k, ey - k, ex + k, ey + k, INK);
    r.line(ex - k, ey + k, ex + k, ey - k, INK);
    return;
  }
  let lx = 0;
  let ly = 0;
  if (lookAt) {
    const dx = lookAt.x - eye.x;
    const dy = lookAt.y - eye.y;
    const dl = Math.hypot(dx, dy) || 1;
    lx = (dx / dl) * Math.min(1, re * 0.45);
    ly = (dy / dl) * Math.min(1, re * 0.45);
  }
  if (body.eyes === 'none') return;
  // From the front both eyes show, one on each side of the head.
  const spots = body.eyes === 'front' ? [ex - Math.max(1, Math.round(W * 0.55)), ex + Math.max(1, Math.round(W * 0.55))] : [ex];
  // Turned part way through the depth, the eye is seen from an angle: an oval, narrowed across
  // the body by the body's own share (eyeGain of it, never under eyeMin), its ring and its pupil with it.
  const sq = body.eyes === 'side' ? clamp(1 - (1 - squash) * VIEW.eyeGain, VIEW.eyeMin, 1) : 1;
  const oval = (cx: number, cy: number, rad: number, v: Pixel) => {
    if (rad <= 0) return;
    if (sq >= 0.98) r.fillCircle(cx, cy, rad, v);
    else r.ellipseFn(cx + 0.5, cy + 0.5, Math.max(0.6, rad * sq) + 0.4, rad + 0.4, () => v);
  };
  for (const sx of spots) {
    if (shape.eyeRing && body.eyes === 'side') {
      // A ring round the eye, a pixel or two out from it.
      const ring = re < 1.6 ? 2 : Math.round(re) + 2;
      if (sq >= 0.98) {
        r.fillCircle(sx, ey, ring, PAPER);
        r.circle(sx, ey, ring, INK);
      } else {
        oval(sx, ey, ring, INK);
        oval(sx, ey, ring - 1, PAPER);
      }
    }
    if (re < 1.6 || body.eyes === 'front') {
      r.fillCircle(sx, ey, 1, PAPER);
      r.seti(sx + Math.round(lx * sq), ey + Math.round(ly), INK);
    } else {
      const rr = Math.round(re);
      if (sq >= 0.98) {
        r.fillCircle(sx, ey, rr + 1, PAPER);
        r.circle(sx, ey, rr, INK);
      } else {
        oval(sx, ey, rr + 1, PAPER);
        oval(sx, ey, rr, INK);
        oval(sx, ey, rr - 1, PAPER);
      }
      oval(sx + Math.round(lx * sq), ey + Math.round(ly), Math.max(0, rr - 2), INK);
      if (rr >= 3 && sq >= 0.98) r.seti(sx - 1, ey - 1, PAPER);
    }
  }
  // Coming toward the viewer, the far eye shows at the front of the head, as a dark point beside the snout.
  if (toward && body.eyes === 'side' && W >= 3 && fade <= 0.6) {
    const far = { x: q[1].x + n[1].x * eyeOff, y: q[1].y + n[1].y * eyeOff };
    r.set(far.x, far.y, PAPER);
  }
  if (look.gulp > 0.5) {
    const sn = q[0];
    r.set(sn.x, sn.y, PAPER);
  }
  if (away) drawTail();
};
