import { describe, expect, it } from 'vitest';
import { advance, createWorld, placeStored, removeDecor, removePlant } from '../src/world/world';
import { migrate } from '../src/world/save';
import type { Decor, Snail, WishItem, WorldState } from '../src/world/types';
import { floorAt, leftAt, makeGeom, rightAt } from '../src/tank/geom';
import { openingNeed, rockShape, rockTopAt, wishShape } from '../src/tank/shapes';
import { snailPlace } from '../src/tank/scene';

const START = Date.UTC(2026, 0, 1, 10);

describe('the tank has a back layer', () => {
  it('starts with a cave at the back and a plant and a snail in each layer', () => {
    const s = createWorld(3, START, 0);
    const cave = s.decor.find((d) => d.kind === 'cave');
    expect(cave?.z).toBe(1);
    expect(s.plants.some((p) => p.z === 1)).toBe(true);
    expect(s.snails.map((n) => n.z).sort()).toEqual([0, 1]);
  });

  it('turns the first rock of an older save into the cave at the back', () => {
    const s = createWorld(3, START, 0);
    const old = JSON.parse(JSON.stringify(s)) as Record<string, unknown> & { decor: Record<string, unknown>[]; plants: Record<string, unknown>[]; snails: Record<string, unknown>[] };
    for (const d of old.decor) {
      d.kind = 'rock';
      delete d.z;
    }
    old.decor.push({ id: 999, kind: 'rock', fx: 0.7, seed: 5, scale: 1 });
    for (const p of old.plants) delete p.z;
    for (const n of old.snails) {
      delete n.z;
      delete n.zTarget;
    }
    delete old.stored;
    delete old.wishes;
    delete old.wishLog;
    delete old.schema;
    const m = migrate(old as unknown as WorldState);
    const caves = m.decor.filter((d) => d.kind === 'cave');
    expect(caves.length).toBe(1);
    expect(caves[0].z).toBe(1);
    expect(m.decor.find((d) => d.id === 999)?.kind).toBe('rock');
    expect(m.decor.find((d) => d.id === 999)?.z).toBe(0);
    expect(m.plants.every((p) => p.z === 0)).toBe(true);
    expect(m.snails.every((n) => n.z === 0 && n.zTarget === 0)).toBe(true);
    expect(m.stored).toEqual([]);
    expect(() => advance(m, 6 * 3600, { ownerPresent: false })).not.toThrow();
  });

  it('does not make a second cave when the owner has stored the first', () => {
    const s = createWorld(3, START, 0);
    const cave = s.decor.find((d) => d.kind === 'cave')!;
    removeDecor(s, cave.id);
    const m = migrate(JSON.parse(JSON.stringify(s)) as WorldState);
    expect(m.decor.some((d) => d.kind === 'cave')).toBe(false);
    expect(m.stored.some((i) => i.kind === 'cave')).toBe(true);
  });
});

describe('taking things out and putting them back', () => {
  it('stores a rock or the cave and places it again for free; the cave always stands at the back', () => {
    const s = createWorld(4, START, 0);
    s.decor.push({ id: 900, kind: 'rock', fx: 0.6, seed: 77, scale: 1, z: 1 });
    const cave = s.decor.find((d) => d.kind === 'cave')!;
    const pearls = s.pearls;
    expect(removeDecor(s, cave.id)).toContain('CAVE');
    expect(removeDecor(s, 900)).toContain('ROCK');
    expect(s.decor.some((d) => d.id === cave.id)).toBe(false);
    expect(s.stored).toHaveLength(2);
    // Tapped on the front gravel, the cave still goes to the back, where the fish can use it.
    expect(placeStored(s, 0, 0.7, 0).ok).toBe(true);
    const back = s.decor.find((d) => d.kind === 'cave')!;
    expect(back.z).toBe(1);
    expect(back.seed).toBe(cave.seed);
    // A plain rock goes where it is put, here in front.
    expect(placeStored(s, 0, 0.3, 0).ok).toBe(true);
    expect(s.decor.find((d) => d.seed === 77)?.z).toBe(0);
    expect(s.stored).toHaveLength(0);
    expect(s.pearls).toBe(pearls);
    expect(s.careLog.filter((e) => e.kind === 'arrange')).toHaveLength(4);
  });

  it('lifts a plant out whole and replants it as it was', () => {
    const s = createWorld(4, START, 0);
    const p = s.plants[0];
    const { growth, health, species } = p;
    const count = s.plants.length;
    removePlant(s, p.id);
    expect(s.plants).toHaveLength(count - 1);
    expect(s.stored[0].kind).toBe('plant');
    expect(s.stored[0].species).toBe(species);
    expect(placeStored(s, 0, 0.5, 1).ok).toBe(true);
    const again = s.plants[s.plants.length - 1];
    expect(again.species).toBe(species);
    expect(again.z).toBe(1);
    expect(again.growth).toBeCloseTo(Math.max(0.12, growth), 5);
    expect(again.health).toBeCloseTo(health, 5);
  });

  it('refuses to place more than the tank holds', () => {
    const s = createWorld(4, START, 0);
    for (let i = 0; i < 4; i++) s.decor.push({ id: 500 + i, kind: 'rock', fx: 0.1 * i, seed: i, scale: 1, z: 0 });
    s.stored.push({ kind: 'rock', seed: 7, scale: 1 });
    expect(placeStored(s, 0, 0.5, 0).ok).toBe(false);
    expect(s.stored).toHaveLength(1);
  });
});

describe('snails', () => {
  const pair = (s: WorldState): [Snail, Snail] => {
    s.snails = [
      { id: 1, p: 0.45, dir: 1, size: 0.6, food: 0.6, starving: 0, pauseUntil: 0, z: 0, zTarget: 0 },
      { id: 2, p: 0.5, dir: -1, size: 0.8, food: 0.6, starving: 0, pauseUntil: 0, z: 0, zTarget: 0 },
    ];
    return [s.snails[0], s.snails[1]];
  };

  it('pass each other in depth instead of stopping nose to nose', () => {
    const s = createWorld(9, START, 0);
    const [a, b] = pair(s);
    let crossed = false;
    for (let i = 0; i < 200 && !crossed; i++) {
      advance(s, 20, { ownerPresent: false });
      crossed = a.p > b.p;
    }
    expect(crossed).toBe(true);
    // The smaller one moved to the other layer to let the other by.
    expect(a.zTarget).toBe(1);
    expect(b.zTarget).toBe(0);
  });

  it('climb over a rock in their layer', () => {
    const s = createWorld(9, START, 0);
    const g = makeGeom(225, 160, 22, 7);
    const rock = { id: 77, kind: 'rock' as const, fx: 0.5, seed: 4242, scale: 1.2, z: 0 };
    s.decor = [rock];
    const n: Snail = { id: 3, p: 0.5, dir: 1, size: 0.6, food: 0.6, starving: 0, pauseUntil: 0, z: 0, zTarget: 0 };
    const at = snailPlace(g, n, s);
    const top = rockTopAt(rockShape(g, rock), at.x)!;
    expect(at.y).toBeLessThan(g.gravelY - 3);
    expect(Math.abs(at.y - (top - 1))).toBeLessThan(1.5);
    // The same snail in the back layer passes behind the rock.
    const behind = snailPlace(g, { ...n, z: 1, zTarget: 1 }, s);
    expect(behind.y).toBeGreaterThan(at.y);
  });

  const crawler: Snail = { id: 3, p: 0.5, dir: 1, size: 0.6, food: 0.6, starving: 0, pauseUntil: 0, z: 0, zTarget: 0 };
  /** The largest move between neighbouring places of a snail crawling from p0 to p1 in its layer. */
  const largestMove = (g: ReturnType<typeof makeGeom>, s: Pick<WorldState, 'decor' | 'wishes' | 'fish'>, z: number, p0: number, p1: number, steps: number): number => {
    let worst = 0;
    let prev = snailPlace(g, { ...crawler, p: p0, z, zTarget: z }, s);
    for (let i = 1; i <= steps; i++) {
      const at = snailPlace(g, { ...crawler, p: p0 + ((p1 - p0) * i) / steps, z, zTarget: z }, s);
      worst = Math.max(worst, Math.hypot(at.x - prev.x, at.y - prev.y));
      prev = at;
    }
    return worst;
  };

  const castle: WishItem = {
    id: 900,
    kind: 'decor',
    name: 'CASTLE',
    sprite: ['#.#.##.#.#', '##########', '.########.', '.##.##.##.', '.########.', '.##oooo##.', '.##oooo##.', '.##oooo##.', '.##oooo##.', '##########'],
    price: 1,
    asked: 'a castle',
    t: 0,
    source: 'offline',
  };
  /** A tank with a grown fish, so a home is drawn in cells of several pixels. */
  const grown = (): WorldState => {
    const s = createWorld(9, START, 0);
    s.egg!.progress = 1;
    advance(s, 60, { ownerPresent: true });
    s.fish!.growth = 20;
    s.fish!.stage = 'adult';
    return s;
  };

  it('climb a wished thing a step at a time and sit on its drawn top', () => {
    const s = grown();
    const g = makeGeom(225, 160, 22, 7);
    const chest: WishItem = { ...castle, id: 901, name: 'TREASURE CHEST', sprite: ['.########.', '#..#..#..#', '##########', '#...##...#', '#........#', '##########'] };
    s.wishes = [castle, chest];
    s.decor = [
      { id: 1, kind: 'wish', fx: 0.6, seed: 900, scale: 1, z: 1, wishId: 900 },
      { id: 2, kind: 'wish', fx: 0.4, seed: 901, scale: 1, z: 0, wishId: 901 },
    ];
    // A step of 0.0001 of the path is about 0.04 px; the castle is 39 px tall in cells of 4 px.
    expect(wishShape(g, s.decor[0], castle, openingNeed(s.fish)).px).toBeGreaterThan(2);
    for (const z of [0, 1]) expect(largestMove(g, s, z, 0.25, 0.75, 5000)).toBeLessThan(1);
    // On the chest's flat lid it sits on the drawn top, level.
    const sh = wishShape(g, s.decor[1], chest, openingNeed(s.fish));
    const x = sh.x0 + (sh.w * sh.px) / 2;
    const at = snailPlace(g, { ...crawler, p: 0.25 + (0.5 * (x - leftAt(g, 0))) / (rightAt(g, 0) - leftAt(g, 0)) }, s);
    expect(at.x).toBeCloseTo(x, 6);
    expect(at.y).toBeCloseTo(sh.y0 - 1, 6);
    expect(at.ty).toBeCloseTo(0, 6);
  });

  it('come down a side wall and onto the floor without a jump, with the cave re-placed in that corner', () => {
    for (const [w, h] of [[156, 338], [225, 160], [256, 160]] as const) {
      const g = makeGeom(w, h, 22, 7);
      for (const side of [0, 1]) {
        const s = createWorld(6, START, 0);
        removeDecor(s, s.decor.find((d) => d.kind === 'cave')!.id);
        expect(placeStored(s, s.stored.length - 1, side, 1).ok).toBe(true);
        const [from, to] = side ? [0.8, 0.7] : [0.2, 0.3];
        expect(largestMove(g, s, 1, from, to, 4000)).toBeLessThan(1);
      }
    }
  });

  it('step from a side wall onto a home that stands in the corner', () => {
    const s = grown();
    const g = makeGeom(225, 160, 22, 7);
    s.wishes = [castle];
    for (const fx of [0.08, 0.92]) {
      s.decor = [{ id: 1, kind: 'wish', fx, seed: 900, scale: 1, z: 1, wishId: 900 }];
      const sh = wishShape(g, s.decor[0], castle, openingNeed(s.fish));
      // Tapped in at a side, the castle stands against the back wall.
      expect(fx < 0.5 ? sh.x0 : sh.x0 + sh.w * sh.px).toBe(fx < 0.5 ? leftAt(g, 1) : rightAt(g, 1));
      const [from, to] = fx < 0.5 ? [0.2, 0.3] : [0.8, 0.7];
      expect(largestMove(g, s, 1, from, to, 4000)).toBeLessThan(1);
      // Coming down the glass it keeps moving and arrives on the battlement at the wall, never crawling down over the castle's face.
      const side = fx < 0.5 ? 1 : -1;
      let prev = -Infinity;
      for (let i = 0; i <= 100; i++) {
        const p = side > 0 ? 0.1 + (0.15 * i) / 100 : 0.9 - (0.15 * i) / 100;
        const y = snailPlace(g, { ...crawler, p: p - side * 1e-9, z: 1, zTarget: 1 }, s).y;
        expect(y).toBeGreaterThan(prev);
        expect(y).toBeLessThanOrEqual(sh.y0 - 1 + 1e-6);
        prev = y;
      }
      expect(prev).toBeCloseTo(sh.y0 - 1, 5);
    }
  });

  it('stop on whatever stands in the corner when coming down a side wall', () => {
    // A tank so narrow that a wished bench is wider than the back layer and stands across both walls.
    const g = makeGeom(30, 160, 22, 7);
    const s = createWorld(6, START, 0);
    const bench: WishItem = { id: 902, kind: 'decor', name: 'BENCH', sprite: ['##############', '#............#', '#............#'], price: 1, asked: 'a bench', t: 0, source: 'offline' };
    s.wishes = [bench];
    s.decor = [{ id: 1, kind: 'wish', fx: 0.5, seed: 902, scale: 1, z: 1, wishId: 902 }];
    const sh = wishShape(g, s.decor[0], bench, null);
    expect(sh.x0).toBeLessThan(leftAt(g, 1));
    expect(largestMove(g, s, 1, 0.2, 0.3, 4000)).toBeLessThan(1);
    expect(largestMove(g, s, 1, 0.8, 0.7, 4000)).toBeLessThan(1);
    // At the foot of the wall it stands on the bench, not on the floor under it.
    expect(snailPlace(g, { ...crawler, p: 0.25 - 1e-9, z: 1, zTarget: 1 }, s).y).toBeCloseTo(sh.y0 - 1, 5);
  });
});

describe('rocks, caves and wished things stand where they are drawn', () => {
  const geoms = [makeGeom(130, 282, 27, 18), makeGeom(156, 338, 22, 7), makeGeom(225, 160, 22, 7), makeGeom(256, 160, 22, 7)];
  const house: WishItem = {
    id: 77,
    kind: 'decor',
    name: 'HOUSE',
    sprite: ['..##########..', '.############.', '##############', '#ooo#........#', '#ooo#..##....#', '#ooo#..##....#', '##############'],
    price: 1,
    asked: 'a house',
    t: 0,
    source: 'offline',
  };

  it('outlines a rock or a cave from foot to foot without folding back, whatever its seed', () => {
    let folds = 0;
    let lifted = 0;
    let worstStep = 0;
    for (const g of geoms)
      for (let i = 1; i <= 1500; i++)
        for (const kind of ['rock', 'cave'] as const) {
          const d: Decor = { id: 1, kind, fx: 0.08 + (i % 85) / 100, seed: i * 104729, scale: kind === 'cave' ? 1.4 : 0.8 + (i % 6) * 0.1, z: i % 2 };
          const sh = rockShape(g, d);
          const p = sh.pts;
          if (p[0].y !== sh.base || p[p.length - 1].y !== sh.base) lifted++;
          for (let j = 0; j + 1 < p.length; j++) if (p[j + 1].x < p[j].x) folds++;
          // What a snail stands on, as snailPlace reads it, never steps.
          if (i % 50 === 0) {
            const floor = floorAt(g, d.z) - 1;
            const foot = (x: number) => Math.min(floor, (rockTopAt(sh, x) ?? Infinity) - 1);
            for (let x = sh.cx - sh.W; x <= sh.cx + sh.W; x += 0.02) worstStep = Math.max(worstStep, Math.abs(foot(x + 0.02) - foot(x)));
          }
        }
    expect(folds).toBe(0);
    expect(lifted).toBe(0);
    expect(worstStep).toBeLessThan(0.5);
  });

  it('keeps them inside the side walls of their layer, even placed at the very edge', () => {
    const s = createWorld(5, START, 0);
    s.egg!.progress = 1;
    advance(s, 60, { ownerPresent: true });
    s.fish!.growth = 7;
    for (const g of geoms)
      for (const fx of [0, 0.08, 0.92, 1])
        for (const z of [0, 1]) {
          for (const kind of ['rock', 'cave'] as const) {
            const sh = rockShape(g, { id: 1, kind, fx, seed: 99, scale: kind === 'cave' ? 1.4 : 1.3, z });
            expect(sh.cx - sh.W / 2).toBeGreaterThanOrEqual(leftAt(g, z) - 1e-9);
            expect(sh.cx + sh.W / 2).toBeLessThanOrEqual(rightAt(g, z) + 1e-9);
          }
          // A house tapped in at a side keeps its door, one cell in from its left, inside the tank.
          const sh = wishShape(g, { id: 2, kind: 'wish', fx, seed: 77, scale: 1, z, wishId: 77 }, house, openingNeed(s.fish));
          expect(sh.x0).toBeGreaterThanOrEqual(leftAt(g, z));
          expect(sh.x0 + sh.w * sh.px).toBeLessThanOrEqual(rightAt(g, z));
          expect(sh.hole!.x - sh.hole!.rx).toBeGreaterThanOrEqual(leftAt(g, z));
        }
  });

  it('centres one wider than its layer between the walls', () => {
    const g = makeGeom(30, 160, 22, 7);
    for (const fx of [0.08, 0.5, 0.92]) {
      const sh = wishShape(g, { id: 2, kind: 'wish', fx, seed: 77, scale: 1, z: 1, wishId: 77 }, house, null);
      expect(Math.abs(sh.x0 + (sh.w * sh.px) / 2 - (leftAt(g, 1) + rightAt(g, 1)) / 2)).toBeLessThanOrEqual(0.5);
    }
  });
});
