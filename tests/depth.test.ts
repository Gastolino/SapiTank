import { describe, expect, it } from 'vitest';
import { advance, createWorld, placeStored, removeDecor, removePlant } from '../src/world/world';
import { migrate } from '../src/world/save';
import type { Snail, WorldState } from '../src/world/types';
import { makeGeom } from '../src/tank/geom';
import { rockShape, rockTopAt } from '../src/tank/shapes';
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
});
