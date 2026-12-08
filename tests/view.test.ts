import { afterEach, describe, expect, it } from 'vitest';
import { angleDiff } from '../src/util/math';
import { FishViewModel, POSTURE_CAP, approachAngle, composeYaw, headingTilt, holdPosture, nearestView, perspectiveScales, postureCap, projectJoints, restAboveFloor } from '../src/creature/view';
import { DEFAULT_VIEW, VIEW, parseViewParams, resetViewParams, setViewParams, viewParamsJson } from '../src/creature/viewParams';
import { FishBody, JOINTS, MID_PIVOT } from '../src/creature/body';
import type { Bounds, MoveCommand } from '../src/creature/body';
import { drawFish, maxHalfWidth } from '../src/creature/fishRender';
import type { FishLook, FishView } from '../src/creature/fishRender';
import { INK, PAPER, Raster } from '../src/render/raster';
import type { Pt } from '../src/render/raster';
import { BACK_SCALE, scaleAt } from '../src/tank/geom';
import { lengthFor } from '../src/world/biology';

/**
 * The fish's view model: how the drawing shows a turn through the depth and a swim toward
 * or away from the viewer. These guard what the owner asked for: a turn foreshortens along
 * the body's own heading, an approach points the fish the way it goes, the floor rule holds
 * on the drawn joints after the projection, and a parameter set loads only when it is sound.
 */
afterEach(() => resetViewParams());

/** A straight spine of n joints from a head, along a heading, a segment apart. */
const spine = (head: Pt, heading: number, segLen: number, n = JOINTS): Pt[] => {
  const j: Pt[] = [];
  for (let i = 0; i < n; i++) j.push({ x: head.x - Math.cos(heading) * segLen * i, y: head.y - Math.sin(heading) * segLen * i });
  return j;
};

describe('the projection', () => {
  it('foreshortens a turn along the heading, not along the screen, so a fish on a diagonal keeps its line', () => {
    const h = Math.PI / 4;
    const head = { x: 100, y: 60 };
    const j = spine(head, h, 2);
    const pivot = j[MID_PIVOT];
    const out = projectJoints(j, pivot, head, h, 0.3, 1);
    const ux = Math.cos(h);
    const uy = Math.sin(h);
    for (let i = 0; i < JOINTS; i++) {
      const along = (j[i].x - pivot.x) * ux + (j[i].y - pivot.y) * uy;
      const alongOut = (out[i].x - pivot.x) * ux + (out[i].y - pivot.y) * uy;
      const acrossOut = -(out[i].x - pivot.x) * uy + (out[i].y - pivot.y) * ux;
      // The component along the body is compressed to the squash; across it nothing moves.
      expect(alongOut).toBeCloseTo(along * 0.3, 6);
      expect(acrossOut).toBeCloseTo(0, 6);
    }
    // The drawn body still lies on its own diagonal; a screen-x squeeze would have bent it toward the vertical.
    const a = Math.atan2(out[0].y - out[JOINTS - 1].y, out[0].x - out[JOINTS - 1].x);
    expect(a).toBeCloseTo(h, 6);
    const screenSqueeze = j.map((p) => ({ x: pivot.x + (p.x - pivot.x) * 0.3, y: p.y }));
    const b = Math.atan2(screenSqueeze[0].y - screenSqueeze[JOINTS - 1].y, screenSqueeze[0].x - screenSqueeze[JOINTS - 1].x);
    expect(Math.abs(b - h)).toBeGreaterThan(0.4);
  });

  it('keeps the bend across the body, keeps the pivot where it is drawn, and shrinks toward the head for depth', () => {
    const h = -0.6;
    const head = { x: 80, y: 90 };
    const j = spine(head, h, 1.5);
    // A tail swung across the body by three pixels.
    const nx = -Math.sin(h);
    const ny = Math.cos(h);
    for (let i = 20; i < JOINTS; i++) {
      j[i].x += nx * 3;
      j[i].y += ny * 3;
    }
    const pivot = j[MID_PIVOT];
    const out = projectJoints(j, pivot, head, h, 0.15, 1);
    const across = (p: Pt) => (p.x - pivot.x) * nx + (p.y - pivot.y) * ny;
    expect(across(out[30])).toBeCloseTo(3, 6);
    expect(out[MID_PIVOT].x).toBeCloseTo(pivot.x, 9);
    expect(out[MID_PIVOT].y).toBeCloseTo(pivot.y, 9);
    // At the back, every drawn joint lies toward the head by the scale, the head itself unmoved.
    const deep = projectJoints(j, pivot, head, h, 1, BACK_SCALE);
    expect(deep[0]).toEqual(head);
    expect(Math.hypot(deep[39].x - head.x, deep[39].y - head.y)).toBeCloseTo(Math.hypot(j[39].x - head.x, j[39].y - head.y) * BACK_SCALE, 6);
    // Level, the projection is the old squeeze along the screen.
    const level = spine(head, Math.PI, 2);
    const lp = level[MID_PIVOT];
    const got = projectJoints(level, lp, head, Math.PI, 0.62, 0.91);
    for (let i = 0; i < JOINTS; i++) {
      const xs = lp.x + (level[i].x - lp.x) * 0.62;
      expect(got[i].x).toBeCloseTo(head.x + (xs - head.x) * 0.91, 9);
      expect(got[i].y).toBeCloseTo(head.y + (level[i].y - head.y) * 0.91, 9);
    }
  });

  it('keeps the drawn fish above the floor of its layer after the projection, whatever the heading', () => {
    const floor = 100;
    for (const h of [0.9, -0.9, Math.PI - 0.9, Math.PI + 0.9, 0.3, 1.1])
      for (const sq of [1, 0.62, 0.3])
        for (const scale of [1, BACK_SCALE]) {
          const head = { x: 100, y: 97 };
          const L = lengthFor(22);
          const seg = L / (JOINTS - 1);
          const j = spine(head, h, seg);
          const pivot = j[MID_PIVOT];
          const out = projectJoints(j, pivot, head, h, sq, scale);
          const half = maxHalfWidth(L * scale, 'adult');
          restAboveFloor(out, seg * scale, floor, half);
          for (let i = 0; i < JOINTS; i++) expect(out[i].y).toBeLessThanOrEqual(floor - 1 - Math.min(half + 1, i * seg * scale) + 1e-9);
          // Still a chain: no segment longer than it was.
          for (let i = 1; i < JOINTS; i++) expect(Math.hypot(out[i].x - out[i - 1].x, out[i].y - out[i - 1].y)).toBeLessThanOrEqual(seg * scale + 1e-6);
        }
  });

  it('tilts the end-on drawing with the heading, the same for either facing', () => {
    expect(headingTilt(0)).toBeCloseTo(0, 9);
    expect(headingTilt(Math.PI)).toBeCloseTo(0, 9);
    expect(headingTilt(-Math.PI / 4)).toBeCloseTo(-Math.PI / 4, 9);
    // Facing left and climbing, the back leans toward the upper right: the mirror image of facing right and climbing.
    expect(headingTilt(Math.PI + Math.PI / 4)).toBeCloseTo(Math.PI / 4, 9);
    expect(headingTilt(Math.PI - Math.PI / 4)).toBeCloseTo(-Math.PI / 4, 9);
    expect(headingTilt(Math.PI / 3)).toBeCloseTo(Math.PI / 3, 9);
  });
});

/** Where the ink lies in a raster: its count and its bounding box. */
const inkOf = (r: Raster) => {
  let n = 0;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let y = 0; y < r.h; y++)
    for (let x = 0; x < r.w; x++)
      if (r.px[y * r.w + x] === INK) {
        n++;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  return { n, x0, x1, y0, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 };
};

const look = (): FishLook => ({ stage: 'adult', form: null, illness: { ich: 0, finrot: 0, swimBladder: 0 }, health: 1, dead: false, fade: 0, seed: 5, gulp: 0, genome: null, torn: 0, fed: 0 });

describe('the end-on drawing', () => {
  it('stands up the body\'s own axis: level it is tall, tilted it leans, and from behind the tail shows instead of eyes', () => {
    const L = lengthFor(22);
    const body = new FishBody(60, 40, L, 0, 7);
    const base = (tilt: number, eyes: FishView['eyes']): FishView => ({
      joints: body.joints,
      length: L,
      segLen: body.segLen,
      baseSegLen: body.segLen,
      tailAmp: 0,
      tailPhase: 0,
      finPhase: 0,
      squash: 0.15,
      eyes,
      haze: 0,
      centre: { x: 60, y: 40 },
      tilt,
    });
    const r = new Raster(120, 80);
    r.clear(PAPER);
    drawFish(r, base(0, 'front'), look(), null, 0);
    const level = inkOf(r);
    r.clear(PAPER);
    drawFish(r, base(Math.PI / 2, 'front'), look(), null, 0);
    const turned = inkOf(r);
    // Level the fins stand above and below; turned a right angle they lie to the sides.
    expect(level.h).toBeGreaterThan(level.w);
    expect(turned.w).toBeGreaterThan(turned.h);
    expect(Math.abs(turned.w - level.h)).toBeLessThanOrEqual(2);
    r.clear(PAPER);
    drawFish(r, base(Math.PI / 4, 'front'), look(), null, 0);
    const diag = inkOf(r);
    expect(Math.abs(diag.w - diag.h)).toBeLessThanOrEqual(2);
    // Seen from behind there are no eyes: no paper inside the oval where the eyes would be.
    r.clear(PAPER);
    drawFish(r, base(0, 'front'), look(), null, 0);
    const eyed = inkOf(r);
    r.clear(PAPER);
    drawFish(r, base(0, 'none'), look(), null, 0);
    const behind = inkOf(r);
    expect(behind.n).not.toBe(eyed.n);
  });

  it('takes over at the parameter set\'s end-on squash', () => {
    const L = lengthFor(22);
    const body = new FishBody(60, 40, L, 0, 7);
    const view = (squash: number): FishView => ({
      joints: body.joints,
      length: L,
      segLen: body.segLen,
      baseSegLen: body.segLen,
      tailAmp: 0,
      tailPhase: 0,
      finPhase: 0,
      squash,
      eyes: 'front',
      haze: 0,
      centre: body.joints[MID_PIVOT],
    });
    const r = new Raster(120, 80);
    const box = (sq: number) => {
      r.clear(PAPER);
      drawFish(r, view(sq), look(), null, 0);
      return { ...inkOf(r), px: r.px.slice() };
    };
    // At 0.62 the side is drawn: the body trails from the head at x 60 to the left, so its ink is not centred on the pivot.
    const side = box(0.62);
    expect(Math.abs((side.x0 + side.x1) / 2 - body.joints[MID_PIVOT].x)).toBeGreaterThan(6);
    // With the end-on squash raised over it, the same view draws the fish end-on: an oval centred on the pivot.
    setViewParams({ ...DEFAULT_VIEW, endOn: 0.65 });
    const end = box(0.62);
    expect(Math.abs((end.x0 + end.x1) / 2 - body.joints[MID_PIVOT].x)).toBeLessThanOrEqual(1);
    expect(end.px).not.toEqual(side.px);
  });
});

describe('the approach view', () => {
  const inputs = (vz: number, speed: number, dt = 1 / 60) => ({ dt, speed, vz, z: 0.5, spanPx: 100, flipping: false, flipAway: false, face: 1, held: false, heldAway: false });

  it('points the fish the way it goes: toward the viewer coming forward, its tail going back, side-on across', () => {
    expect(approachAngle(-0.5, 0, 100, 1)).toBeCloseTo(Math.PI / 2, 9);
    expect(approachAngle(0.5, 0, 100, 1)).toBeCloseTo(-Math.PI / 2, 9);
    expect(Math.abs(approachAngle(0, 20, 100, 1))).toBe(0);
    expect(Math.abs(approachAngle(0, 0, 100, 1))).toBe(0);
    // The angle is honest to the distances: half the depth span a second against the same planar speed is 45 degrees.
    expect(approachAngle(-0.5, 50, 100, 1)).toBeCloseTo(Math.PI / 4, 9);
    const m = new FishViewModel();
    m.reset(0.5);
    for (let f = 0; f < 60; f++) m.update(inputs(-0.6, 2));
    expect(m.yaw).toBeGreaterThan(1.2);
    expect(m.eyes).toBe('front');
    expect(m.squash).toBeLessThanOrEqual(VIEW.endOn);
    expect(m.away).toBe(false);
    m.reset(0.5);
    for (let f = 0; f < 60; f++) m.update(inputs(0.6, 2));
    expect(m.yaw).toBeLessThan(-1.2);
    expect(m.eyes).toBe('none');
    expect(m.away).toBe(true);
    m.reset(0.5);
    for (let f = 0; f < 60; f++) m.update(inputs(0, 20));
    expect(m.squash).toBe(1);
    expect(m.eyes).toBe('side');
  });

  it('is quantised to the stepped views, holding each a moment, and may be drawn at its own angle instead', () => {
    expect(nearestView(0.95, VIEW.views)).toBe(1);
    expect(nearestView(0.5, VIEW.views)).toBe(VIEW.views[1]);
    expect(nearestView(0.2, VIEW.views)).toBe(0.15);
    const m = new FishViewModel();
    m.reset(0.5);
    // A cruise-speed crossing to the back: about 60 degrees with the default gain, the three-quarter view.
    for (let f = 0; f < 120; f++) m.update({ ...inputs(0.67, 17), spanPx: 101 });
    expect(VIEW.views).toContain(m.squash);
    expect(m.squash).toBe(VIEW.views[1]);
    // Views change no faster than the hold.
    m.reset(0.5);
    const seen: number[] = [];
    for (let f = 0; f < 120; f++) {
      m.update(inputs(f < 60 ? -0.6 : 0, f < 60 ? 2 : 20));
      seen.push(m.squash);
    }
    let runs = 0;
    for (let i = 1; i < seen.length; i++) if (seen[i] !== seen[i - 1]) runs++;
    expect(runs).toBeLessThanOrEqual(6);
    setViewParams({ ...DEFAULT_VIEW, stepped: false });
    m.reset(0.5);
    for (let f = 0; f < 120; f++) m.update({ ...inputs(0.67, 17), spanPx: 101 });
    expect(VIEW.views).not.toContain(m.squash);
    expect(m.squash).toBeCloseTo(Math.cos(Math.abs(m.yaw)), 6);
  });

  it('lets the turn win while the body turns, so the mirror at the last step is always hidden end-on', () => {
    for (const away of [false, true])
      for (const approach of [-1.2, 0, 1.2]) {
        const sign = away ? -1 : 1;
        const yaw = composeYaw('flip', Math.acos(0.15), sign as 1 | -1, approach);
        expect(Math.cos(Math.abs(yaw))).toBeLessThanOrEqual(0.15 + 1e-9);
        expect(Math.sign(yaw)).toBe(sign);
      }
    // Free, the larger of the approach and the body's own view, the approach's way.
    expect(composeYaw('free', 0, 1, 0.7)).toBeCloseTo(0.7, 9);
    expect(composeYaw('free', 1, -1, -0.2)).toBeCloseTo(-1, 9);
    // Held at a hole, the held view, the way the hole says.
    expect(composeYaw('held', Math.acos(0.15), -1, 1.5)).toBeCloseTo(-Math.acos(0.15), 9);
    const m = new FishViewModel();
    m.reset(0.2);
    for (let f = 0; f < 30; f++) m.update({ dt: 1 / 60, speed: 1, vz: -0.6, z: 0.2, spanPx: 100, flipping: false, flipAway: false, face: 1, held: false, heldAway: false });
    expect(m.eyes).toBe('front');
    // The body turns away and reaches its last step: the drawing is end-on from behind, whatever the approach said.
    m.update({ dt: 1 / 60, speed: 1, vz: -0.6, z: 0.2, spanPx: 100, flipping: true, flipAway: true, face: 0.15, held: false, heldAway: false });
    expect(m.squash).toBeLessThanOrEqual(VIEW.endOn);
    expect(m.eyes).toBe('none');
  });

  it('changes the drawn size after the tilt, eased without steps, or in steps with a margin', () => {
    const m = new FishViewModel();
    const cross = (model: FishViewModel, seconds: number) => {
      const out: { t: number; squash: number; scale: number }[] = [];
      let z = 0;
      for (let f = 0; f < seconds * 60; f++) {
        const vz = z < 1 ? 1 / 1.5 : 0;
        z = Math.min(1, z + vz / 60);
        model.update({ dt: 1 / 60, speed: 17, vz, z, spanPx: 101, flipping: false, flipAway: false, face: 1, held: false, heldAway: false });
        out.push({ t: f / 60, squash: model.squash, scale: model.scale });
      }
      return out;
    };
    setViewParams({ ...DEFAULT_VIEW, sizeMode: 'smooth', sizeLag: 0.25 });
    m.reset(0);
    const smooth = cross(m, 4);
    const tilted = smooth.find((s) => s.squash < 1)!;
    const shrunk = smooth.find((s) => s.scale < 0.99)!;
    expect(tilted.t).toBeLessThan(shrunk.t);
    expect(smooth[smooth.length - 1].scale).toBeCloseTo(BACK_SCALE, 3);
    // Eased: many sizes on the way, each a hair from the last.
    const sizes = new Set(smooth.map((s) => Math.round(s.scale * 1000)));
    expect(sizes.size).toBeGreaterThan(20);
    for (let i = 1; i < smooth.length; i++) expect(Math.abs(smooth[i].scale - smooth[i - 1].scale)).toBeLessThan(0.01);
    resetViewParams();
    expect(VIEW.sizeMode).toBe('steps');
    m.reset(0);
    const stepped = cross(m, 4);
    expect(new Set(stepped.map((s) => s.scale))).toEqual(new Set([1, 0.91, BACK_SCALE]));
    const firstStep = stepped.find((s) => s.scale < 1)!;
    expect(stepped.find((s) => s.squash < 1)!.t).toBeLessThan(firstStep.t);
    // The step comes once the lagged depth passes the threshold, so after the tilt and not before.
    expect(firstStep.t).toBeGreaterThanOrEqual(0.37 * 1.5 - 0.01);
    // Back at the front the size comes back, with its margin: no flicker about the threshold.
    m.reset(1);
    let z = 1;
    const seen: number[] = [];
    for (let f = 0; f < 240; f++) {
      z = Math.max(0, z - 0.3 / 60);
      m.update({ dt: 1 / 60, speed: 3, vz: z > 0 ? -0.3 : 0, z, spanPx: 101, flipping: false, flipAway: false, face: 1, held: false, heldAway: false });
      seen.push(m.scale);
    }
    let changes = 0;
    for (let i = 1; i < seen.length; i++) if (seen[i] !== seen[i - 1]) changes++;
    expect(changes).toBe(2);
    expect(seen[seen.length - 1]).toBe(1);
  });

  it('holds its size through a turn and, eased, while a view is held, and reads the depth\'s scale at rest', () => {
    setViewParams({ ...DEFAULT_VIEW, sizeMode: 'smooth', sizeLag: 0.25 });
    const m = new FishViewModel();
    m.reset(0.5);
    expect(m.scale).toBeCloseTo(scaleAt(0.5), 9);
    const before = m.scale;
    for (let f = 0; f < 30; f++) m.update({ dt: 1 / 60, speed: 0, vz: 0.5, z: 0.5 + (f * 0.5) / 60, spanPx: 100, flipping: true, flipAway: false, face: 0.62, held: false, heldAway: false });
    expect(m.scale).toBe(before);
    for (let f = 0; f < 30; f++) m.update({ dt: 1 / 60, speed: 0, vz: 0, z: 0.75, spanPx: 100, flipping: false, flipAway: false, face: 0.15, held: true, heldAway: true });
    expect(m.scale).toBe(before);
    expect(m.eyes).toBe('none');
  });
});

describe('the parameter set', () => {
  it('loads a sound set, fills gaps with the defaults, and refuses a broken one with its reason', () => {
    const round = parseViewParams(JSON.parse(viewParamsJson(DEFAULT_VIEW)));
    expect(round.ok).toBe(true);
    if (round.ok) expect(round.params).toEqual(DEFAULT_VIEW);
    const partial = parseViewParams({ approachGain: 0.5, views: [1, 0.5, 0.2] });
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.params.approachGain).toBe(0.5);
      expect(partial.params.views).toEqual([1, 0.5, 0.2]);
      expect(partial.params.sizeLag).toBe(DEFAULT_VIEW.sizeLag);
    }
    for (const [bad, word] of [
      [{ views: [0.9, 0.5] }, 'views'],
      [{ views: [1, 0.5, 0.6] }, 'views'],
      [{ views: [1] }, 'views'],
      [{ endOn: 2 }, 'endOn'],
      [{ approachGain: 'lots' }, 'approachGain'],
      [{ sizeMode: 'bouncy' }, 'sizeMode'],
      [{ sizeSteps: [1, 0.9], sizeUp: [0.5, 0.7], sizeDown: [0.3] }, 'sizeUp'],
      [{ sizeSteps: [1, 0.9], sizeUp: [0.2], sizeDown: [0.3] }, 'sizeUp'],
      [{ stepped: 'yes' }, 'stepped'],
      [{ views: [1, 0.5], endOn: 0.99 }, 'endOn'],
      [null, 'object'],
    ] as [unknown, string][]) {
      const res = parseViewParams(bad);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error).toContain(word);
    }
  });

  it('is read live by the body and the renderer, so a set handed over is the one the turn steps through', () => {
    const g = { left: 2, right: 222 };
    const b: Bounds = { left: g.left + 6, right: g.right - 6, top: 12, bottom: 120, glassLeft: g.left + 1, glassRight: g.right - 1 };
    const turn = () => {
      const body = new FishBody(b.right - 2, 60, lengthFor(22), 0, 7);
      const cmd: MoveCommand = { tx: body.x - 80, ty: body.y, speed: body.cruise, arrive: 12, urgency: 0.1, steep: false, wander: 0, free: true, depth: 0 };
      const faces = new Set<number>();
      let turned: 1 | -1 | 0 = 0;
      for (let f = 0; f < 240; f++) {
        body.update(1 / 60, cmd, b, f / 60);
        if (body.flipping) faces.add(body.face);
        // The way it faces as its first turn ends.
        if (!turned && body.flips === 1 && !body.flipping) turned = body.facing;
      }
      return { faces, turned, flips: body.flips };
    };
    const plain = turn();
    expect([...plain.faces].sort()).toEqual(DEFAULT_VIEW.views.slice(1).sort());
    expect(plain.turned).toBe(-1);
    setViewParams({ ...DEFAULT_VIEW, views: [1, 0.8, 0.5, 0.25, 0.1] });
    const five = turn();
    expect([...five.faces].sort()).toEqual([0.1, 0.25, 0.5, 0.8].sort());
    expect(five.turned).toBe(-1);
    resetViewParams();
    expect(VIEW).toEqual(DEFAULT_VIEW);
  });
});

describe('perspective along the body', () => {
  const h = 0.3;
  const head = { x: 100, y: 60 };
  const j = Array.from({ length: JOINTS }, (_, i) => ({ x: head.x - Math.cos(h) * 2 * i, y: head.y - Math.sin(h) * 2 * i }));
  const pivot = j[MID_PIVOT];
  it('draws the head larger and the tail smaller coming toward the viewer, the other way going away, and nothing when off', () => {
    const toward = perspectiveScales(j, pivot, h, Math.PI / 3, 78, 2)!;
    expect(toward[0]).toBeGreaterThan(1);
    expect(toward[MID_PIVOT]).toBeCloseTo(1, 9);
    expect(toward[JOINTS - 1]).toBeLessThan(1);
    for (let i = 1; i < JOINTS; i++) expect(toward[i]).toBeLessThanOrEqual(toward[i - 1] + 1e-9);
    const away = perspectiveScales(j, pivot, h, -Math.PI / 3, 78, 2)!;
    expect(away[0]).toBeLessThan(1);
    expect(away[JOINTS - 1]).toBeGreaterThan(1);
    expect(perspectiveScales(j, pivot, h, 0, 78, 2)).toBeUndefined();
    expect(perspectiveScales(j, pivot, h, 1, 78, 0)).toBeUndefined();
    // Held within bounds at full yaw for a long body.
    const full = perspectiveScales(j, pivot, h, Math.PI / 2, 200, 1)!;
    expect(Math.max(...full)).toBeLessThanOrEqual(1.6);
    expect(Math.min(...full)).toBeGreaterThanOrEqual(0.55);
  });
  it('spreads the drawn joints out from the pivot by their size, the pivot itself unmoved', () => {
    const scales = perspectiveScales(j, pivot, h, Math.PI / 3, 78, 2)!;
    const out = projectJoints(j, pivot, head, h, 1, 1, scales);
    expect(out[MID_PIVOT].x).toBeCloseTo(pivot.x, 9);
    const d = (p: Pt) => Math.hypot(p.x - pivot.x, p.y - pivot.y);
    expect(d(out[0])).toBeCloseTo(d(j[0]) * scales[0], 6);
    expect(d(out[JOINTS - 1])).toBeCloseTo(d(j[JOINTS - 1]) * scales[JOINTS - 1], 6);
  });
});

describe('a crossing each way has its own parameters', () => {
  afterEach(() => resetViewParams());
  it('reads front.* for a fish coming toward the viewer and the base set going back, and keeps the last set at rest', () => {
    const r = parseViewParams({ front: { perspective: 0, approachGain: 1.5 } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    setViewParams(r.params);
    const m = new FishViewModel();
    m.reset(1);
    const step = (vz: number, z: number) => m.update({ dt: 1 / 60, speed: 12, vz, z, spanPx: 100, flipping: false, flipAway: false, face: 1, held: false, heldAway: false });
    step(-0.6, 0.8);
    expect(m.toward).toBe(true);
    expect(m.perspective).toBe(0);
    step(0, 0.8);
    expect(m.toward).toBe(true);
    step(0.6, 0.9);
    expect(m.toward).toBe(false);
    expect(m.perspective).toBe(2);
  });
  it('refuses a bad front set and fills a missing one with the defaults', () => {
    expect(parseViewParams({ front: { sizeMode: 'bouncy' } }).ok).toBe(false);
    expect(parseViewParams({ front: 3 }).ok).toBe(false);
    const r = parseViewParams({ approachGain: 0.5 });
    expect(r.ok && r.params.front.approachGain).toBe(DEFAULT_VIEW.front.approachGain);
    expect(JSON.parse(viewParamsJson(DEFAULT_VIEW)).front.perspective).toBe(DEFAULT_VIEW.front.perspective);
  });
});

describe('the anchor of the projection', () => {
  it('holds the head still in a crossing and the pivot still in a turn', () => {
    const h = 0.2;
    const head = { x: 120, y: 70 };
    const j = Array.from({ length: JOINTS }, (_, i) => ({ x: head.x - Math.cos(h) * 2 * i, y: head.y - Math.sin(h) * 2 * i }));
    const pivot = j[MID_PIVOT];
    const scales = perspectiveScales(j, pivot, h, 0.9, 78, 1)!;
    const crossing = projectJoints(j, pivot, head, h, 0.7, 1, scales, head);
    expect(crossing[0].x).toBeCloseTo(head.x, 9);
    expect(crossing[0].y).toBeCloseTo(head.y, 9);
    // The tail still comes in behind the head, and is drawn smaller under the perspective.
    const d = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
    expect(d(crossing[JOINTS - 1], head)).toBeLessThan(d(j[JOINTS - 1], head));
    const turning = projectJoints(j, pivot, head, h, 0.7, 1, scales);
    expect(turning[MID_PIVOT].x).toBeCloseTo(pivot.x, 9);
    expect(turning[0].x).not.toBeCloseTo(head.x, 1);
  });
  it('is led by the approach only while the fish is not turning or holding a view', () => {
    const m = new FishViewModel();
    m.reset(1);
    const inputs = { dt: 1 / 60, speed: 12, vz: -0.6, z: 0.8, spanPx: 100, flipping: false, flipAway: false, face: 1, held: false, heldAway: false };
    for (let f = 0; f < 30; f++) m.update(inputs);
    expect(m.approachLed).toBe(true);
    for (let f = 0; f < 5; f++) m.update({ ...inputs, flipping: true, face: 0.3 });
    expect(m.approachLed).toBe(false);
  });
});

describe('posture', () => {
  const chain = (n: number, bends: number[]): Pt[] => {
    // A spine laid leftward from the head at the origin, each segment turned by its bend from the last.
    const j: Pt[] = [{ x: 0, y: 0 }];
    let a = Math.PI;
    for (let i = 1; i < n; i++) {
      a += bends[i - 1] ?? 0;
      j.push({ x: j[i - 1].x + Math.cos(a) * 3, y: j[i - 1].y + Math.sin(a) * 3 });
    }
    return j;
  };
  const devAt = (j: Pt[], i: number, heading: number): number =>
    Math.abs(angleDiff(Math.atan2(j[i].y - j[i - 1].y, j[i].x - j[i - 1].x), heading + Math.PI));

  it('keeps the head, the segment lengths and a gently arcing body within the cap', () => {
    const j = chain(20, Array(19).fill(0.12));
    holdPosture(j, 0, 0.45);
    expect(j[0]).toEqual({ x: 0, y: 0 });
    for (let i = 1; i < j.length; i++) {
      expect(Math.hypot(j[i].x - j[i - 1].x, j[i].y - j[i - 1].y)).toBeCloseTo(3, 6);
      expect(devAt(j, i, 0)).toBeLessThanOrEqual((0.45 * i) / 19 + 1e-9);
    }
    // The tail hangs no further than the cap, where before it hung far past it.
    expect(devAt(j, 19, 0)).toBeCloseTo(0.45, 6);
  });

  it('leaves a straight body and a body within the cap alone', () => {
    const straight = chain(12, []);
    const before = straight.map((p) => ({ ...p }));
    holdPosture(straight, 0, 0.45);
    expect(straight).toEqual(before);
    const gentle = chain(12, Array(11).fill(0.01));
    const kept = gentle.map((p) => ({ ...p }));
    holdPosture(gentle, 0, 0.45);
    expect(gentle).toEqual(kept);
  });

  it('draws the body as it lies when the cap is open', () => {
    const j = chain(12, Array(11).fill(0.3));
    const before = j.map((p) => ({ ...p }));
    holdPosture(j, 0, Math.PI);
    expect(j).toEqual(before);
  });

  it('comes in over the last pixels of growth before the adult length', () => {
    expect(postureCap(20)).toBe(Math.PI);
    expect(postureCap(35)).toBe(Math.PI);
    expect(postureCap(40)).toBeGreaterThan(POSTURE_CAP);
    expect(postureCap(40)).toBeLessThan(Math.PI);
    expect(postureCap(45)).toBeCloseTo(POSTURE_CAP, 9);
    expect(postureCap(120)).toBeCloseTo(POSTURE_CAP, 9);
  });
});
