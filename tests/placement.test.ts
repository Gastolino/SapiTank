import { describe, expect, it } from 'vitest';
import { advance, adjustDecor, buy, createWorld, placeStored, removeDecor } from '../src/world/world';
import { makeGeom } from '../src/tank/geom';
import { outlineTopAt, rockShape, sizeOf, turnRows } from '../src/tank/shapes';
import type { Decor } from '../src/world/types';

const world = () => {
  const s = createWorld(5, Date.UTC(2026, 0, 1, 12), 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.pearls = 200;
  return s;
};

describe('placing decorations at a size and a turn', () => {
  it('buys a rock as it was seen while placing, at its size and turn', () => {
    const s = world();
    const res = buy(s, 'rock', 0.3, 1, { seed: 42, scale: 1.1, size: 1.6, angle: 0.5 });
    expect(res.ok).toBe(true);
    const d = s.decor[s.decor.length - 1];
    expect(d).toMatchObject({ kind: 'rock', seed: 42, scale: 1.1, size: 1.6, z: 1 });
    expect(d.angle).toBeCloseTo(0.5, 9);
  });

  it('keeps an unchanged size and turn off the record', () => {
    const s = world();
    buy(s, 'rock', 0.3, 0, { size: 1, angle: 0 });
    const d = s.decor[s.decor.length - 1];
    expect(d.size).toBeUndefined();
    expect(d.angle).toBeUndefined();
  });

  it('remembers the size and turn through the store', () => {
    const s = world();
    buy(s, 'rock', 0.4, 0, { size: 0.7, angle: -0.3 });
    const id = s.decor[s.decor.length - 1].id;
    removeDecor(s, id);
    const i = s.stored.length - 1;
    expect(s.stored[i].size).toBe(0.7);
    expect(s.stored[i].angle).toBeCloseTo(-0.3, 9);
    placeStored(s, i, 0.6, 0);
    const back = s.decor[s.decor.length - 1];
    expect(back.size).toBe(0.7);
    expect(back.angle).toBeCloseTo(-0.3, 9);
  });

  it('moves, resizes and turns a decoration in the tank, a cave keeping to the back', () => {
    const s = world();
    const cave = s.decor.find((d) => d.kind === 'cave')!;
    adjustDecor(s, cave.id, { fx: 0.7, z: 0, size: 1.3, angle: Math.PI * 2 + 0.2 });
    expect(cave.fx).toBe(0.7);
    expect(cave.z).toBe(1);
    expect(cave.size).toBe(1.3);
    expect(cave.angle).toBeCloseTo(0.2, 9);
  });

  it('holds sizes to their range', () => {
    expect(sizeOf({})).toBe(1);
    expect(sizeOf({ size: 9 })).toBe(2.5);
    expect(sizeOf({ size: 0.1 })).toBe(0.5);
  });
});

describe('turned shapes', () => {
  const g = makeGeom(240, 160, 10, 8);
  const rock = (angle: number, size = 1): Decor => ({ id: 1, kind: 'rock', fx: 0.5, seed: 77, scale: 1, z: 0, angle, size });

  it('draws a bigger rock bigger', () => {
    expect(rockShape(g, rock(0, 2)).W).toBeCloseTo(rockShape(g, rock(0, 1)).W * 2, 6);
  });

  it('sinks a turned rock into the gravel: nothing below the floor, one foot on it', () => {
    for (const a of [0.3, -0.5, 0.9]) {
      const sh = rockShape(g, rock(a));
      expect(Math.max(...sh.pts.map((p) => p.y))).toBeLessThanOrEqual(sh.base + 1e-6);
      expect(sh.pts.some((p) => Math.abs(p.y - sh.base) < 1e-6)).toBe(true);
    }
  });

  it('gives a snail the top of a turned outline wherever it runs', () => {
    const sh = rockShape(g, rock(0.7));
    const xs = sh.pts.map((p) => p.x);
    for (let x = Math.ceil(Math.min(...xs)); x <= Math.floor(Math.max(...xs)); x++) {
      const top = outlineTopAt(sh.pts, x);
      expect(top).not.toBeNull();
      // No point of the outline over this column lies above the top the snail is given.
      for (let i = 0; i + 1 < sh.pts.length; i++) {
        const a = sh.pts[i];
        const b = sh.pts[i + 1];
        if (x < Math.min(a.x, b.x) || x > Math.max(a.x, b.x) || Math.abs(b.x - a.x) < 1e-6) continue;
        const y = a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
        expect(y).toBeGreaterThanOrEqual(top! - 1e-6);
      }
    }
  });

  it('turns sprite rows about their middle and trims them to what they hold', () => {
    const rows = ['....', '####', '....'];
    const upright = turnRows(rows, Math.PI / 2);
    expect(upright.length).toBe(4);
    expect(upright.every((r) => r === '#')).toBe(true);
    // The same rows turned the same way are the same rows, kept.
    expect(turnRows(rows, Math.PI / 2)).toBe(upright);
  });

  it('buries the low corner of a turned thing that stands on a floor', () => {
    const block = ['####', '####', '####', '####'];
    const hung = turnRows(block, 0.4);
    const buried = turnRows(block, 0.4, true);
    expect(buried.length).toBeLessThan(hung.length);
  });
});
