/**
 * The parameters of the fish's view model: how the drawing shows a turn through
 * the depth and a swim toward or away from the viewer. Everything the lab page
 * (fishlab.html) puts on a slider is here, with its default, so a hand-tuned set
 * can be dropped in without hunting through files. The game reads `VIEW`; the
 * lab changes it in place with `setViewParams`.
 *
 * Nothing here moves the fish. The stepped views and their times are also the
 * bookkeeping of the body's turn (body.ts), so the defaults there are the values
 * the swimming was measured with.
 */
import { BACK_SCALE } from '../tank/geom';

export interface ViewParams {
  /**
   * The stepped views of a turn through the depth, as how side-on the fish is at each, from
   * side-on (1) down to end-on. A fish turning steps through them to the last, mirrors its
   * heading there, and steps back. The approach view is quantised to the same steps.
   */
  views: number[];
  /** A squash at or under this draws the fish end-on (its face or its tail), not its side. */
  endOn: number;
  /** Seconds each stepped view of a turn holds: base, plus this much a pixel of body length, capped; and for a startled fish. */
  stepBase: number;
  stepPerPx: number;
  stepMax: number;
  stepFast: number;
  /**
   * The tank's depth from the front glass to the back, as a share of its inner width in
   * front-layer pixels, so a change of z becomes a distance the approach angle can be honest about.
   */
  depthSpan: number;
  /** How much of that depth speed the tilt answers to: the approach angle is atan(gain x depth speed / planar speed). */
  approachGain: number;
  /** Seconds over which the speeds the approach is read from are smoothed. */
  approachSmooth: number;
  /** Seconds a quantised approach view holds before it may change, so it does not flicker between steps. */
  approachHold: number;
  /** Whether the approach view is quantised to the stepped views (true) or drawn at its own angle. */
  stepped: boolean;
  /**
   * How the drawn size follows the depth: in steps with a margin, or eased without steps. The
   * steps, with no lag, are what the swimming was measured with: the body mirrors a turn about the
   * point where its pivot is drawn at this scale, so an eased scale moves the body by a pixel or
   * two at a turn (see docs/DESIGN.md, "The view model").
   */
  sizeMode: 'smooth' | 'steps';
  /** Seconds the size change trails the depth, so the tilt is seen before the fish grows or shrinks. */
  sizeLag: number;
  /** The rate, per second, at which the eased size closes on its target. */
  sizeRate: number;
  /** The stepped sizes and the depths they switch at going deeper (up) and coming forward (down). */
  sizeSteps: number[];
  sizeUp: number[];
  sizeDown: number[];
  /** The eye narrows with the body as the fish turns: by this share of the body's squash, and never under this. */
  eyeGain: number;
  eyeMin: number;
  /**
   * Perspective along the body as it turns or tilts into the depth: the viewer's distance in body
   * lengths, so the nearer end is drawn larger and the farther end smaller (0 turns it off).
   */
  perspective: number;
  /** See Directional.foreshorten; this is the base set's. */
  foreshorten: number;
  /**
   * The parameters that differ by the way the fish crosses: the fields above apply to a crossing to
   * the back (and to a fish at rest), these to a crossing to the front, toward the viewer.
   */
  front: Directional;
}

/** The parameters a crossing has its own set of, one way and the other. */
export interface Directional {
  approachGain: number;
  approachSmooth: number;
  approachHold: number;
  stepped: boolean;
  sizeMode: 'smooth' | 'steps';
  sizeLag: number;
  sizeRate: number;
  perspective: number;
  /**
   * How much of the view's foreshortening the drawn body takes along its length: 1 is the full
   * cosine of the yaw, which flattens a fish into a short wedge; less keeps the body longer and
   * leaves the perspective to tell the near end from the far. The view itself (which end shows,
   * when the end-on drawing takes over) still follows the full yaw.
   */
  foreshorten: number;
}
export const DIRECTIONAL_KEYS = ['approachGain', 'approachSmooth', 'approachHold', 'stepped', 'sizeMode', 'sizeLag', 'sizeRate', 'perspective', 'foreshorten'] as const;

/** The squash the body is drawn at for a view's squash and a share of foreshortening to take. */
export const bodySquash = (squash: number, foreshorten: number): number => 1 - (1 - squash) * Math.min(1, Math.max(0, foreshorten));

/** The parameters in force for a crossing one way: the front's own for a fish coming toward the viewer, the base set otherwise. */
export const directional = (p: Readonly<ViewParams>, toward: boolean): Readonly<Directional> => (toward ? p.front : p);

export const DEFAULT_VIEW: Readonly<ViewParams> = Object.freeze({
  views: [1, 0.89, 0.58, 0.15],
  endOn: 0.3,
  stepBase: 0.055,
  stepPerPx: 0.0011,
  stepMax: 0.12,
  stepFast: 0.035,
  depthSpan: 0.45,
  approachGain: 0.35,
  approachSmooth: 0.12,
  approachHold: 0.12,
  stepped: true,
  sizeMode: 'steps' as const,
  sizeLag: 0,
  sizeRate: 3.5,
  sizeSteps: [1, 0.91, BACK_SCALE],
  sizeUp: [0.37, 0.7],
  sizeDown: [0.29, 0.62],
  eyeGain: 0.26,
  eyeMin: 0.86,
  perspective: 2,
  foreshorten: 1,
  // The front's set as the owner tuned it in the lab on 7 December 2026: a fish coming toward the
  // viewer keeps almost all its length, with a strong perspective and a quick size.
  front: { approachGain: 0.25, approachSmooth: 0.12, approachHold: 0.12, stepped: true, sizeMode: 'steps' as const, sizeLag: 0, sizeRate: 13.3, perspective: 1.7, foreshorten: 0.14 },
});

/** The parameters in force. The game and the lab read this one object; `setViewParams` changes it in place. */
export const VIEW: ViewParams = cloneView(DEFAULT_VIEW);

function cloneView(p: Readonly<ViewParams>): ViewParams {
  return { ...p, views: [...p.views], sizeSteps: [...p.sizeSteps], sizeUp: [...p.sizeUp], sizeDown: [...p.sizeDown], front: { ...p.front } };
}

/** Applies a set of parameters in place, so every module holding `VIEW` sees them. */
export const setViewParams = (p: Readonly<ViewParams>): void => {
  const c = cloneView(p);
  for (const k of Object.keys(VIEW) as (keyof ViewParams)[]) {
    // The front's set stays the same object, filled afresh, so a control holding it keeps hold of it.
    if (k === 'front') Object.assign(VIEW.front, c.front);
    else (VIEW as unknown as Record<string, unknown>)[k] = c[k];
  }
};

/** Puts the defaults back. */
export const resetViewParams = (): void => setViewParams(DEFAULT_VIEW);

const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
const nums = (v: unknown, lo: number, hi: number, n: [number, number]): number[] | null => {
  if (!Array.isArray(v) || v.length < n[0] || v.length > n[1]) return null;
  const out: number[] = [];
  for (const x of v) {
    const k = num(x, lo, hi);
    if (k === null) return null;
    out.push(k);
  }
  return out;
};

/**
 * Reads a set of parameters from an object such as JSON gives, as code reads anything a hand
 * wrote: every number finite and in range, the views descending from 1, the sizes descending
 * from 1 with one more size than thresholds. Missing fields take the defaults; anything
 * wrong returns the reason instead.
 */
export const parseViewParams = (raw: unknown): { ok: true; params: ViewParams } | { ok: false; error: string } => {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'not an object' };
  const o = raw as Record<string, unknown>;
  const p = cloneView(DEFAULT_VIEW);
  const take = (key: keyof ViewParams, lo: number, hi: number): string | null => {
    if (o[key] === undefined) return null;
    const v = num(o[key], lo, hi);
    if (v === null) return `${key} must be a number from ${lo} to ${hi}`;
    (p as unknown as Record<string, number>)[key] = v;
    return null;
  };
  const errors: string[] = [];
  if (o.views !== undefined) {
    const v = nums(o.views, 0.05, 1, [2, 8]);
    if (!v || v[0] !== 1 || v.some((x, i) => i > 0 && x >= v[i - 1])) errors.push('views must be 2 to 8 numbers descending from 1');
    else p.views = v;
  }
  for (const [k, lo, hi] of [
    ['endOn', 0.05, 0.95],
    ['stepBase', 0, 1],
    ['stepPerPx', 0, 0.01],
    ['stepMax', 0.01, 2],
    ['stepFast', 0.01, 1],
    ['depthSpan', 0.05, 3],
    ['approachGain', 0, 4],
    ['approachSmooth', 0, 2],
    ['approachHold', 0, 2],
    ['sizeLag', 0, 3],
    ['sizeRate', 0.1, 60],
    ['eyeGain', 0, 1],
    ['eyeMin', 0.1, 1],
    ['perspective', 0, 12],
    ['foreshorten', 0, 1],
  ] as [keyof ViewParams, number, number][]) {
    const e = take(k, lo, hi);
    if (e) errors.push(e);
  }
  if (o.stepped !== undefined) {
    if (typeof o.stepped !== 'boolean') errors.push('stepped must be true or false');
    else p.stepped = o.stepped;
  }
  if (o.sizeMode !== undefined) {
    if (o.sizeMode !== 'smooth' && o.sizeMode !== 'steps') errors.push('sizeMode must be smooth or steps');
    else p.sizeMode = o.sizeMode;
  }
  if (o.sizeSteps !== undefined || o.sizeUp !== undefined || o.sizeDown !== undefined) {
    const steps = nums(o.sizeSteps ?? p.sizeSteps, 0.3, 1, [2, 6]);
    const up = nums(o.sizeUp ?? p.sizeUp, 0, 1, [1, 5]);
    const down = nums(o.sizeDown ?? p.sizeDown, 0, 1, [1, 5]);
    if (!steps || steps[0] !== 1 || steps.some((x, i) => i > 0 && x >= steps[i - 1])) errors.push('sizeSteps must be 2 to 6 numbers descending from 1');
    else if (!up || !down || up.length !== steps.length - 1 || down.length !== steps.length - 1) errors.push('sizeUp and sizeDown need one depth for each step after the first');
    else if (up.some((x, i) => x <= down[i]) || up.some((x, i) => i > 0 && x <= up[i - 1])) errors.push('each sizeUp must lie above its sizeDown, and the steps in order');
    else {
      p.sizeSteps = steps;
      p.sizeUp = up;
      p.sizeDown = down;
    }
  }
  if (o.front !== undefined) {
    if (!o.front || typeof o.front !== 'object') errors.push('front must be an object');
    else {
      const f = o.front as Record<string, unknown>;
      for (const [k, lo, hi] of [
        ['approachGain', 0, 4],
        ['approachSmooth', 0, 2],
        ['approachHold', 0, 2],
        ['sizeLag', 0, 3],
        ['sizeRate', 0.1, 60],
        ['perspective', 0, 12],
        ['foreshorten', 0, 1],
      ] as [keyof Directional, number, number][]) {
        if (f[k] === undefined) continue;
        const v = num(f[k], lo, hi);
        if (v === null) errors.push(`front.${k} must be a number from ${lo} to ${hi}`);
        else (p.front as unknown as Record<string, number>)[k] = v;
      }
      if (f.stepped !== undefined) {
        if (typeof f.stepped !== 'boolean') errors.push('front.stepped must be true or false');
        else p.front.stepped = f.stepped;
      }
      if (f.sizeMode !== undefined) {
        if (f.sizeMode !== 'smooth' && f.sizeMode !== 'steps') errors.push('front.sizeMode must be smooth or steps');
        else p.front.sizeMode = f.sizeMode;
      }
    }
  }
  if (p.endOn >= p.views[0]) errors.push('endOn must lie under the side-on view');
  if (p.eyeMin > 1) errors.push('eyeMin must not pass 1');
  if (errors.length) return { ok: false, error: errors.join('; ') };
  return { ok: true, params: p };
};

/** The parameters as JSON, for the lab's readout and for handing a set over. */
export const viewParamsJson = (p: Readonly<ViewParams> = VIEW): string => JSON.stringify(p, null, 2);
