/**
 * Draws the fish from its spine. Every pixel of the body is shaded from
 * body-space coordinates (distance along the body, offset across it), so the
 * scales and markings move with the fish instead of shimmering over it.
 */
import { clamp, hash2 } from '../util/math';
import { noise2 } from '../util/noise';
import { INK, PAPER, dither } from '../render/raster';
import type { Pixel, Pt, Raster } from '../render/raster';
import type { Stage } from '../world/constants';
import type { AdultForm, Illness } from '../world/types';
import { JOINTS } from './body';
import type { FishBody } from './body';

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
}

const WIDTH_RATIO: Record<Stage, number> = { fry: 0.17, juvenile: 0.12, adult: 0.1, behemoth: 0.085 };

/** Half-width of the body at a position t along it, as a fraction of the maximum. */
const profile = (t: number, stage: Stage): number => {
  const headBulge = stage === 'fry' ? 1.15 : 1;
  if (t < 0.08) return (0.32 + 0.68 * Math.sin((Math.PI / 2) * (t / 0.08))) * headBulge;
  if (t < 0.22) return headBulge - (headBulge - 1) * ((t - 0.08) / 0.14);
  return 1 - 0.82 * Math.pow((t - 0.22) / 0.78, 1.25);
};

export const maxHalfWidth = (length: number, stage: Stage): number => Math.max(1.4, length * WIDTH_RATIO[stage]);

interface Frame {
  q: Pt[];
  n: Pt[];
  w: number[];
  W: number;
}

/** Joint positions with the swimming wave applied, their normals and half-widths. */
const frameOf = (body: FishBody, stage: Stage): Frame => {
  const W = maxHalfWidth(body.length, stage);
  const q: Pt[] = [];
  const n: Pt[] = [];
  const w: number[] = [];
  const j = body.joints;
  const waves = stage === 'fry' ? 0.8 : stage === 'behemoth' ? 1.4 : 1.1;
  const ampPx = Math.min(W * 1.1, 1.2 + body.length * 0.045) * body.tailAmp;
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
    const off = Math.sin(body.tailPhase - t * waves * Math.PI * 2) * ampPx * Math.pow(t, 1.6);
    q.push({ x: j[i].x + n[i].x * off, y: j[i].y + n[i].y * off });
    w.push(W * profile(t, stage));
  }
  // Recompute normals on the waved spine so the outline follows the wave.
  for (let i = 0; i < JOINTS; i++) {
    const a = q[Math.max(0, i - 1)];
    const b = q[Math.min(JOINTS - 1, i + 1)];
    const tx = a.x - b.x;
    const ty = a.y - b.y;
    const tl = Math.hypot(tx, ty) || 1;
    n[i] = { x: -ty / tl, y: tx / tl };
  }
  return { q, n, w, W };
};

export const drawFish = (r: Raster, body: FishBody, look: FishLook, lookAt: Pt | null, time: number): void => {
  const f = frameOf(body, look.stage);
  const { q, n, w, W } = f;
  const seg = body.segLen;
  const form = look.form;
  const finScale = form?.finScale ?? 1;
  const tailScale = form?.tailScale ?? 1;
  const fade = look.fade;
  const keep = (x: number, y: number) => fade <= 0 || hash2(x, y, 31) >= fade;

  // ---- fins behind the body
  const finrot = look.illness.finrot;
  if (look.stage === 'fry') {
    for (let i = Math.round(JOINTS * 0.35); i < JOINTS; i += 1)
      for (const side of [-1, 1]) {
        const ext = w[i] + 1.3;
        const x = q[i].x + n[i].x * ext * side;
        const y = q[i].y + n[i].y * ext * side;
        if (i % 2 === 0 && keep(Math.round(x), Math.round(y))) r.set(x, y, INK);
      }
  } else {
    // Fin folds run along both edges: rays joined by a membrane edge.
    const start = 0.32;
    const end = 0.9;
    const step = Math.max(1, Math.round(2.6 / Math.max(seg, 0.2)));
    const prevTip: (Pt | null)[] = [null, null];
    for (let i = Math.round(JOINTS * start); i <= Math.round(JOINTS * end); i += step) {
      const t = i / (JOINTS - 1);
      const len = W * 0.55 * finScale * Math.sin((Math.PI * (t - start)) / (end - start)) * (1 - finrot * 0.5);
      const k = Math.min(JOINTS - 1, i + 1);
      const tx = q[k].x - q[i].x;
      const ty = q[k].y - q[i].y;
      const tl = Math.hypot(tx, ty) || 1;
      for (let si = 0; si < 2; si++) {
        const side = si ? 1 : -1;
        if (len < 0.8) {
          prevTip[si] = null;
          continue;
        }
        const ex = q[i].x + n[i].x * w[i] * side;
        const ey = q[i].y + n[i].y * w[i] * side;
        const dx = n[i].x * side + (tx / tl) * 0.9;
        const dy = n[i].y * side + (ty / tl) * 0.9;
        const dl = Math.hypot(dx, dy) || 1;
        const rough = finrot > 0.2 ? 1 - finrot * hash2(i, side, look.seed) : 1;
        const tip = { x: ex + (dx / dl) * len * rough, y: ey + (dy / dl) * len * rough };
        if (keep(Math.round(tip.x), Math.round(tip.y))) {
          r.line(ex, ey, tip.x, tip.y, INK);
          const p = prevTip[si];
          if (p && finrot < 0.4) r.line(p.x, p.y, tip.x, tip.y, INK);
        }
        prevTip[si] = tip;
      }
    }
  }

  // Tail fin: a fan of rays, forked in the middle.
  {
    const end = q[JOINTS - 1];
    const before = q[JOINTS - 4];
    const a = Math.atan2(end.y - before.y, end.x - before.x);
    const rays = look.stage === 'fry' ? 5 : 7;
    const spread = look.stage === 'fry' ? 0.45 : 0.62;
    const baseLen = W * (look.stage === 'fry' ? 1.6 : 1.9) * tailScale;
    let prev: Pt | null = null;
    for (let k = 0; k < rays; k++) {
      const u = (k / (rays - 1)) * 2 - 1;
      const fork = look.stage === 'fry' ? 1 : 0.6 + 0.4 * Math.abs(u);
      const rough = 1 - finrot * 0.7 * (0.4 + 0.6 * hash2(k, 7, look.seed));
      const len = baseLen * fork * rough;
      const ra = a + u * spread;
      const tip = { x: end.x + Math.cos(ra) * len, y: end.y + Math.sin(ra) * len };
      if (keep(Math.round(tip.x), Math.round(tip.y))) {
        r.line(end.x, end.y, tip.x, tip.y, INK);
        if (prev && look.stage !== 'fry' && finrot < 0.4) r.line(prev.x, prev.y, tip.x, tip.y, INK);
      }
      prev = tip;
    }
  }

  // Pectoral fins, paddling.
  if (look.stage !== 'fry') {
    const i = Math.round(JOINTS * 0.19);
    for (const side of [-1, 1]) {
      const ex = q[i].x + n[i].x * w[i] * side;
      const ey = q[i].y + n[i].y * w[i] * side;
      const tail = { x: q[i + 2].x - q[i].x, y: q[i + 2].y - q[i].y };
      const tl = Math.hypot(tail.x, tail.y) || 1;
      const flap = 0.5 + 0.35 * Math.sin(body.finPhase + (side > 0 ? 0 : 1.3));
      for (let k = 0; k < 3; k++) {
        const mix = flap + k * 0.18;
        const dx = n[i].x * side * (1 - mix) + (tail.x / tl) * mix;
        const dy = n[i].y * side * (1 - mix) + (tail.y / tl) * mix;
        const dl = Math.hypot(dx, dy) || 1;
        const len = W * 1.05 * (1 - k * 0.15);
        r.line(ex, ey, ex + (dx / dl) * len, ey + (dy / dl) * len, INK);
      }
    }
  }

  // ---- the body, quad by quad
  const blot = form?.blotches ?? 0;
  const scars = form?.scars ?? 0;
  const ich = look.illness.ich;
  const gillS = 0.2 * body.length;
  const cell = look.stage === 'behemoth' ? 6 : 5;
  for (let i = 0; i < JOINTS - 1; i++) {
    const a = q[i];
    const b = q[i + 1];
    const La = { x: a.x + n[i].x * w[i], y: a.y + n[i].y * w[i] };
    const Ra = { x: a.x - n[i].x * w[i], y: a.y - n[i].y * w[i] };
    const Lb = { x: b.x + n[i + 1].x * w[i + 1], y: b.y + n[i + 1].y * w[i + 1] };
    const Rb = { x: b.x - n[i + 1].x * w[i + 1], y: b.y - n[i + 1].y * w[i + 1] };
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d2 = dx * dx + dy * dy || 1e-6;
    const shade = (x: number, y: number): Pixel | -1 => {
      if (!keep(x, y)) return -1;
      const px = x + 0.5;
      const py = y + 0.5;
      const tau = clamp(((px - a.x) * dx + (py - a.y) * dy) / d2, 0, 1);
      const cx = a.x + dx * tau;
      const cy = a.y + dy * tau;
      const nx = n[i].x + (n[i + 1].x - n[i].x) * tau;
      const ny = n[i].y + (n[i + 1].y - n[i].y) * tau;
      const wv = Math.max(0.6, w[i] + (w[i + 1] - w[i]) * tau);
      const lat = (px - cx) * nx + (py - cy) * ny;
      const v = lat / wv;
      const av = Math.abs(v);
      if (av > 1 - 1.05 / wv) return INK;
      const s = (i + tau) * seg;
      const sa = Math.floor(s);
      const sb = Math.floor(lat + 64);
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

  // Barbels trail from the snout of a fish raised on play.
  if ((form?.barbels ?? 0) > 0.3) {
    const head = q[0];
    for (const side of [-1, 1]) {
      let px = head.x + n[0].x * w[0] * side;
      let py = head.y + n[0].y * w[0] * side;
      for (let k = 1; k <= 6; k++) {
        const jj = q[Math.min(JOINTS - 1, k)];
        const sway = Math.sin(time * 3 + k * 0.8 + side) * 0.6;
        const nx = jj.x + n[Math.min(JOINTS - 1, k)].x * (w[0] + k * 0.6 + sway) * side;
        const ny = jj.y + n[Math.min(JOINTS - 1, k)].y * (w[0] + k * 0.6 + sway) * side;
        r.line(px, py, nx, ny, INK);
        px = nx;
        py = ny;
      }
    }
  }

  // ---- the eye
  const ei = Math.max(1, Math.round(JOINTS * (look.stage === 'fry' ? 0.07 : 0.09)));
  const eye = q[ei];
  const eyeScale = form?.eyeScale ?? 1;
  const re = look.stage === 'fry' ? Math.max(1, W * 0.45) : Math.max(1, W * 0.3 * eyeScale);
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
  if (re < 1.6) {
    r.fillCircle(ex, ey, 1, PAPER);
    r.seti(ex + Math.round(lx), ey + Math.round(ly), INK);
  } else {
    const rr = Math.round(re);
    r.fillCircle(ex, ey, rr + 1, PAPER);
    r.circle(ex, ey, rr, INK);
    r.fillCircle(ex + Math.round(lx), ey + Math.round(ly), Math.max(0, rr - 2), INK);
    if (rr >= 3) r.seti(ex - 1, ey - 1, PAPER);
  }
  if (look.gulp > 0.5) {
    const sn = q[0];
    r.set(sn.x, sn.y, PAPER);
  }
};
