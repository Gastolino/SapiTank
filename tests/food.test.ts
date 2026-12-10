import { describe, expect, it } from 'vitest';
import { advance, createWorld, dropFood } from '../src/world/world';
import { makeGeom, toY } from '../src/tank/geom';
import { foodRows, pelletY } from '../src/tank/scene';

const world = () => {
  const s = createWorld(9, Date.UTC(2026, 0, 1, 12), 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.wishes.push({ id: 900, kind: 'food', name: 'HOT DOG', sprite: ['.###.', '#####', '#####', '#####', '.###.'], price: 0, asked: 'a hot dog', t: s.simTime, source: 'dev' });
  return s;
};

describe('a wished food in the water', () => {
  const g = makeGeom(200, 160, 10, 8);

  it('floats under the surface and rests on the gravel, never across either line', () => {
    const s = world();
    dropFood(s, 0.5, 900);
    const half = foodRows(s, s.wishes[0]).length / 2;
    for (const p of s.pellets) {
      p.fy = 0;
      expect(pelletY(g, s, p) - half).toBeGreaterThanOrEqual(g.surfaceY + 2);
      p.fy = 1;
      expect(pelletY(g, s, p) + half).toBeLessThanOrEqual(g.gravelY - 1);
    }
  });

  it('leaves flakes where they always were', () => {
    const s = world();
    dropFood(s, 0.5);
    for (const p of s.pellets) for (const fy of [0, 0.5, 1]) {
      p.fy = fy;
      expect(pelletY(g, s, p)).toBe(toY(g, fy));
    }
  });

  it('falls as fewer, wider-spread pieces than flakes, for the same meal', () => {
    const a = world();
    const b = world();
    dropFood(a, 0.5);
    dropFood(b, 0.5, 900);
    const total = (s: typeof a) => s.pellets.reduce((t, p) => t + p.value, 0);
    expect(b.pellets.length).toBeLessThan(a.pellets.length);
    expect(total(b)).toBeCloseTo(total(a), 9);
  });
});
