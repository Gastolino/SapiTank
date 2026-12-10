import { afterEach, describe, expect, it } from 'vitest';
import { advance, createWorld, dropFood, newId, nudgeSnail } from '../src/world/world';
import { recordWish } from '../src/world/wishes';
import { setModsEnabled } from '../src/world/mods';
import { STARVE_HOURS, companionsMeet, crawlerSpot, liveDodge, releaseCompanion, stepCompanions, validCompanion, validLive } from '../src/world/companions';
import type { WorldState } from '../src/world/types';

afterEach(() => setModsEnabled(false));

const world = (): WorldState => {
  const s = createWorld(13, Date.UTC(2026, 0, 1, 12), 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.debug.wishesEarly = true;
  s.pearls = 100;
  return s;
};

const withAnimal = (s: WorldState, animal: string, extra: Record<string, unknown> = {}): number => {
  const id = newId(s);
  s.wishes.push({ id, kind: 'decor', name: animal.toUpperCase(), sprite: ['##'], price: 5, asked: animal, t: s.simTime, source: 'dev', companion: { animal: animal as never, temper: 'busy', diet: 'leftovers', count: 1, ...extra } as never });
  return id;
};

describe('a companion as code accepts it', () => {
  it('is nothing where companions are off, and on a decor only', () => {
    expect(validCompanion({ animal: 'crab' }, 'decor')).toBeNull();
    setModsEnabled(true);
    expect(validCompanion({ animal: 'crab' }, 'food')).toBeNull();
    expect(validCompanion({ animal: 'dragon' }, 'decor')).toBeNull();
  });

  it('holds its count to three and fills in a temper and a diet', () => {
    setModsEnabled(true);
    expect(validCompanion({ animal: 'SHRIMP', count: 12 }, 'decor')).toEqual({ animal: 'shrimp', temper: 'busy', diet: 'leftovers', count: 3 });
    expect(validCompanion({ animal: 'crab', temper: 'bold', diet: 'algae', count: 0 }, 'decor')).toEqual({ animal: 'crab', temper: 'bold', diet: 'algae', count: 1 });
  });

  it('keeps live food to the four ways it moves, on a food only', () => {
    setModsEnabled(true);
    expect(validLive('Worm', 'food')).toBe('worm');
    expect(validLive('snake', 'food')).toBeNull();
    expect(validLive('worm', 'decor')).toBeNull();
  });

  it('comes through an offer when the mind gives one', () => {
    setModsEnabled(true);
    const s = world();
    const res = recordWish(s, 'a hermit crab', { understood: true, safe: true, kind: 'decor', take: true, name: 'CRAB', base: 'CRAB', art: 'crab', home: false, sound: { preset: 'none' }, smart: 'none', coral: 'none', companion: { animal: 'crab', temper: 'shy', diet: 'leftovers', count: 2 } }, 'claude');
    expect(res.item?.companion).toEqual({ animal: 'crab', temper: 'shy', diet: 'leftovers', count: 2 });
  });
});

describe('releasing companions', () => {
  it('lets them in for their price, once, and refuses while they live or the tank is full', () => {
    const s = world();
    const crab = withAnimal(s, 'crab');
    const before = s.pearls;
    expect(releaseCompanion(s, crab, 0.5, 6, () => newId(s)).ok).toBe(true);
    expect(s.pearls).toBe(before - 5);
    expect(s.companions!.length).toBe(1);
    expect(releaseCompanion(s, crab, 0.5, 6, () => newId(s)).ok).toBe(false);
    // Snails and companions share the room for creatures.
    const shrimp = withAnimal(s, 'shrimp', { count: 3 });
    expect(releaseCompanion(s, shrimp, 0.5, s.snails.length + 2, () => newId(s)).text).toContain('NO ROOM');
  });

  it('lets a companion in again for nothing once it is gone', () => {
    const s = world();
    const crab = withAnimal(s, 'crab');
    releaseCompanion(s, crab, 0.5, 6, () => newId(s));
    s.companions = [];
    const before = s.pearls;
    expect(releaseCompanion(s, crab, 0.5, 6, () => newId(s)).ok).toBe(true);
    expect(s.pearls).toBe(before);
  });
});

describe('companions living', () => {
  it('keeps crawlers to their ground: a crab to the floor, a starfish anywhere on the path', () => {
    const s = world();
    releaseCompanion(s, withAnimal(s, 'crab'), 0.1, 9, () => newId(s));
    releaseCompanion(s, withAnimal(s, 'starfish'), 0.9, 9, () => newId(s));
    for (let i = 0; i < 3000; i++) {
      s.simTime += 200;
      stepCompanions(s, 0.2);
    }
    const [crab, star] = s.companions!;
    expect(crab.p).toBeGreaterThanOrEqual(0.26);
    expect(crab.p).toBeLessThanOrEqual(0.74);
    expect(crab.fy).toBe(1);
    expect(star.p).toBeGreaterThanOrEqual(0.02);
    expect(crawlerSpot(0.1)).toEqual({ fx: 0, fy: 0.4 });
  });

  it('keeps a strider on the surface and a beetle in the water', () => {
    const s = world();
    releaseCompanion(s, withAnimal(s, 'strider'), 0.5, 9, () => newId(s));
    releaseCompanion(s, withAnimal(s, 'beetle'), 0.5, 9, () => newId(s));
    for (let i = 0; i < 2000; i++) {
      s.simTime += 250;
      stepCompanions(s, 0.25);
      for (const c of s.companions!) {
        expect(c.fx).toBeGreaterThanOrEqual(0);
        expect(c.fx).toBeLessThanOrEqual(1);
        if (c.kind === 'strider') expect(c.fy).toBe(0);
        else expect(c.fy).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('dies after four days without food, and says so', () => {
    const s = world();
    releaseCompanion(s, withAnimal(s, 'shrimp', { diet: 'algae' }), 0.5, 9, () => newId(s));
    s.water.algae = 0;
    s.companions![0].food = 0;
    for (let h = 0; h <= STARVE_HOURS + 1; h++) stepCompanions(s, 3600);
    expect(s.companions!.length).toBe(0);
    expect(s.events.some((e) => e.text.includes('DIED'))).toBe(true);
  });

  it('darts off from the fish, a bold crab standing its ground instead', () => {
    const s = world();
    releaseCompanion(s, withAnimal(s, 'shrimp'), 0.5, 9, () => newId(s));
    releaseCompanion(s, withAnimal(s, 'crab', { temper: 'bold' }), 0.5, 9, () => newId(s));
    for (const c of s.companions!) {
      c.z = 0;
      c.zTarget = 0;
    }
    companionsMeet(s, s.companions![0].fx, 1, 0);
    expect(s.companions![0].mode).toBe('flee');
    expect(s.companions![1].mode).toBe('stand');
  });

  it('is nudged by the fish as a snail is', () => {
    const s = world();
    releaseCompanion(s, withAnimal(s, 'shrimp'), 0.5, 9, () => newId(s));
    expect(nudgeSnail(s, s.companions![0].id)).toBe(true);
    expect(s.companions![0].mode).toBe('flee');
  });
});

describe('live food', () => {
  const liveFood = (s: WorldState, live: string): number => {
    const id = newId(s);
    s.wishes.push({ id, kind: 'food', name: 'BLOODWORM', sprite: ['##'], price: 0, asked: 'bloodworms', t: s.simTime, source: 'dev', live: live as never });
    return id;
  };

  it('falls alive, wriggles, and burrows away uneaten without fouling the water', () => {
    const s = world();
    const id = liveFood(s, 'worm');
    s.pellets = [];
    dropFood(s, 0.5, id);
    expect(s.pellets.every((p) => p.live === 'worm')).toBe(true);
    const detritus = s.water.detritus;
    for (let m = 0; m < 25; m++) advance(s, 60, { ownerPresent: true });
    expect(s.pellets.some((p) => p.live)).toBe(false);
    expect(s.water.detritus).toBeLessThanOrEqual(detritus + 1e-9);
  });

  it('jerks away from the fish\'s snout, but not far', () => {
    const s = world();
    const id = liveFood(s, 'flea');
    s.pellets = [];
    dropFood(s, 0.5, id);
    const p = s.pellets[0];
    p.fy = 0.5;
    const x = p.fx;
    liveDodge(s, x - 0.02, 0.5);
    expect(p.fx).toBeGreaterThan(x);
    expect(p.fx - x).toBeLessThan(0.02);
  });
});
