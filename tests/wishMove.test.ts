import { describe, expect, it } from 'vitest';
import { judge } from '../src/world/wishes';
import { buildWishPrompt } from '../src/mind/wish';
import { ART_BY_ID } from '../src/art/library';
import { drawingRows } from '../src/art/look';
import { MOVE_STEPS, moveStep, posed, validDrawing } from '../src/art/shapes';
import type { Drawing } from '../src/art/shapes';
import { rowsSize } from '../src/render/sprite';
import { makeGeom } from '../src/tank/geom';
import { wishShape } from '../src/tank/shapes';
import type { Decor } from '../src/world/types';

/** A toy windmill: a post, and one blade marked to move about the hub at (50, 30). */
const MILL = [
  { r: [44, 30, 12, 70], f: 'dark' },
  { r: [46, 4, 8, 26], f: 'light', m: true },
];

const answer = (over: Record<string, unknown> = {}) => ({
  understood: true,
  safe: true,
  kind: 'decor',
  take: true,
  name: 'WINDMILL',
  base: 'WINDMILL',
  art: 'none',
  shapes: MILL,
  ...over,
});

describe('a wished thing that moves', () => {
  it('keeps a movement only with a marked part and a part that stays', () => {
    const d = validDrawing(MILL, 100, { kind: 'spin', at: [50, 30] });
    expect(d?.move).toEqual({ kind: 'spin', at: [50, 30], speed: 1 });
    expect(d?.shapes[1].m).toBe(true);
    // No part marked, or every part marked: it stands still, and the marks go.
    expect(validDrawing([MILL[0], { ...MILL[1], m: undefined }], 100, { kind: 'spin' })?.move).toBeUndefined();
    expect(validDrawing(MILL.map((s) => ({ ...s, m: true })), 100, { kind: 'spin' })?.move).toBeUndefined();
    // Marks without a movement are dropped; an unknown movement or speed is no movement.
    const still = validDrawing(MILL, 100);
    expect(still?.move).toBeUndefined();
    expect(still?.shapes.some((s) => s.m)).toBe(false);
    expect(validDrawing(MILL, 100, { kind: 'fly' })?.move).toBeUndefined();
    expect(validDrawing(MILL, 100, { kind: 'spin', speed: 9 })?.move).toBeUndefined();
  });

  it('turns only the marked shapes, and a rectangle becomes its corners', () => {
    const d = validDrawing(MILL, 100, { kind: 'spin', at: [50, 30] })!;
    expect(posed(d, 0)).toBe(d);
    const half = posed(d, MOVE_STEPS.spin / 2);
    expect(half.shapes[0]).toEqual(d.shapes[0]);
    // Half a turn about (50, 30) carries the blade from above the hub to below it.
    const ys = half.shapes[1].p!.map(([, y]) => y);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(30 - 1e-6);
    expect(Math.max(...ys)).toBeCloseTo(56, 5);
  });

  it('draws every pose in one box, so the thing stands still while its part moves', () => {
    const d = validDrawing(MILL, 100, { kind: 'spin', at: [50, 30] })!;
    const sizes = new Set<string>();
    const looks = new Set<string>();
    for (let i = 0; i < MOVE_STEPS.spin; i++) {
      const rows = drawingRows(d, 28, true, i);
      const { w, h } = rowsSize(rows);
      sizes.add(`${w}x${h}`);
      looks.add(rows.join('\n'));
    }
    expect(sizes.size).toBe(1);
    expect(looks.size).toBeGreaterThan(4);
  });

  it('steps through its poses on the clock, at its speed', () => {
    const d = validDrawing(MILL, 100, { kind: 'spin', at: [50, 30] })!;
    const fast = validDrawing(MILL, 100, { kind: 'spin', at: [50, 30], speed: 2 })!;
    expect(moveStep(d, 0)).toBe(0);
    expect(moveStep(d, 1.5)).toBe(MOVE_STEPS.spin / 2);
    expect(moveStep(fast, 0.75)).toBe(MOVE_STEPS.spin / 2);
    expect(moveStep(d, 3)).toBe(0);
    expect(moveStep(validDrawing(MILL, 100)!, 1.5)).toBe(0);
  });

  it('stands in the same place in the tank in every pose', () => {
    const d = validDrawing(MILL, 100, { kind: 'spin', at: [50, 30] })!;
    const g = makeGeom(320, 240, 0);
    const decor: Decor = { id: 1, kind: 'wish', wishId: 1, fx: 0.5, seed: 1, scale: 1, z: 0 };
    const item = { sprite: ['#'], drawing: d, kind: 'decor' as const, id: 1 };
    const at = new Set<string>();
    for (let i = 0; i < MOVE_STEPS.spin; i++) {
      const s = wishShape(g, decor, item, null, i);
      at.add(`${s.x0},${s.y0},${s.w},${s.h}`);
    }
    expect(at.size).toBe(1);
  });

  it('takes a movement from the mind with the shapes it drew', () => {
    const j = judge(answer({ move: { kind: 'spin', at: [50, 30] } }), 'a windmill that spins');
    expect(j.ok && j.j.drawing?.move?.kind).toBe('spin');
    const still = judge(answer(), 'a windmill');
    expect(still.ok && still.j.drawing?.move).toBeUndefined();
  });

  it('keeps the movement through a save', () => {
    const d = validDrawing(MILL, 100, { kind: 'sway', at: [50, 30], speed: 0.5 })!;
    const again = validDrawing(JSON.parse(JSON.stringify(d)));
    expect(again).toEqual(d);
  });

  it('has a windmill in the library whose sails turn, and tells the mind how to draw movement', () => {
    const mill = ART_BY_ID.get('windmill')!.art as Drawing;
    expect(mill.move?.kind).toBe('spin');
    expect(validDrawing(mill)).toEqual(mill);
    const prompt = buildWishPrompt({
      words: 'a windmill that spins',
      page: 'decor',
      fish: { stage: 'juvenile', temperament: ['curious'], now: [], today: 'it has taken nothing new today' },
      owned: [],
      wanted: null,
    });
    expect(prompt).toContain('"move"');
    expect(prompt).toContain('"m": true');
  });
});
