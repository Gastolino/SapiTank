import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { advance, createWorld, nightness } from '../src/world/world';
import { makeGeom } from '../src/tank/geom';
import { TankScene } from '../src/tank/scene';
import { Creature } from '../src/creature/creature';
import { Brain } from '../src/creature/brain';
import type { Poi, Senses } from '../src/creature/brain';

/** A seeded stand-in for Math.random, so each run sees the same fish. */
const seeded = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** A tank at a given hour, with a fish of a given growth that has been out in it for a while. */
const tank = (seed: number, hour: number, growth: number) => {
  const s = createWorld(seed, Date.UTC(2026, 0, 1, hour), 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.fish!.growth = growth;
  s.fish!.name = 'T';
  const g = makeGeom(225, 160, 22, 7);
  const scene = new TankScene();
  const c = new Creature();
  let frame = 0;
  const step = (seconds: number, until?: () => boolean): boolean => {
    for (let f = 0; f < seconds * 60; f++) {
      c.sync(s, g, scene);
      c.update(1 / 60, s, g, scene, null, null, 1);
      scene.update(1 / 60, s, g);
      if (frame++ % 60 === 0) advance(s, 1, { ownerPresent: true });
      if (until?.()) return true;
    }
    return false;
  };
  const holes = () => c.senses(s, g, scene, null, null).pois.filter((p) => p.kind === 'hole');
  return { s, g, scene, c, step, holes };
};

const den = (c: Creature) => (c.brain as unknown as { den: { key: string; phase: string; sleep?: boolean } | null }).den;

describe('the fish at home at night', () => {
  const real = Math.random;
  beforeEach(() => {
    Math.random = seeded(7);
  });
  afterEach(() => {
    Math.random = real;
  });

  it('goes into its home to sleep, stays there through the night, and comes out in the morning', () => {
    // Evening: the fish is out and about at first, in a tank whose cave it fits.
    const { s, c, step, holes } = tank(5, 21, 9);
    step(5);
    expect(holes().some((h) => h.fits)).toBe(true);
    s.simTime = Date.UTC(2026, 0, 1, 23);
    expect(nightness(s)).toBeGreaterThan(0.5);
    const asleep = () => den(c)?.phase === 'inside' && !!den(c)?.sleep;
    expect(step(240, asleep), 'asleep in its home within four minutes of nightfall').toBe(true);
    expect(den(c)!.key).toBe(c.brain.homeKey);
    // It stays in all night: ten minutes on, it has not come out.
    let out = 0;
    step(600, () => {
      if (!asleep()) out++;
      return false;
    });
    expect(out).toBe(0);
    // Morning: it comes out.
    s.simTime = Date.UTC(2026, 0, 2, 9);
    expect(nightness(s)).toBeLessThan(0.3);
    expect(step(120, () => den(c) === null)).toBe(true);
  }, 30_000);

  it('sleeps at the door of its home more than anywhere else, once it has grown too big to get in', () => {
    const { s, g, scene, c, step, holes } = tank(5, 23, 45);
    step(1);
    const home = holes()[0];
    expect(home.fits).toBe(false);
    const sn = c.senses(s, g, scene, null, null);
    expect(sn.night).toBeGreaterThan(0.5);
    const pick = (c.brain as unknown as { pickCover: (b: unknown, s: unknown, p: string, h: unknown) => { poi: { key: string } | null; x: number } }).pickCover.bind(
      c.brain,
    );
    // From the middle of the tank, where it might be when night falls, it chooses where to sleep many times over.
    const counts = new Map<string, number>();
    for (let i = 0; i < 2000; i++) {
      const spot = pick(c.body!, sn, 'rest', home);
      const key = spot.poi ? spot.poi.key : spot.x === home.x ? 'door' : `x${Math.round(spot.x)}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const door = counts.get('door') ?? 0;
    for (const [key, n] of counts) if (key !== 'door') expect(door, key).toBeGreaterThan(n);
  });
});

describe('which hole is home', () => {
  const hole = (id: number, fits: boolean): Poi =>
    ({ key: `hole:${id}`, x: 10 * id, y: 50, kind: 'hole', cover: true, z: 1, fits, hole: { x: 10 * id, y: 50, rx: 5, ry: 5 } }) as Poi;
  const senses = (pois: Poi[]) => ({ pois }) as unknown as Senses;

  it('is one the fish fits, then the one it knows best, then the newest', () => {
    const b = new Brain();
    const known = (b as unknown as { known: Record<string, number> }).known;
    // A hole it fits comes before one it does not, however well it knows that one.
    known['hole:2'] = 1;
    expect(b.home(senses([hole(2, false), hole(3, true)]))!.key).toBe('hole:3');
    // Of two it fits, the one it knows best.
    known['hole:3'] = 0.6;
    known['hole:7'] = 0.2;
    expect(b.home(senses([hole(3, true), hole(7, true)]))!.key).toBe('hole:3');
    // Known as well, the newer: a home the owner gave it, once the fish has got to know it.
    known['hole:7'] = 0.6;
    expect(b.home(senses([hole(3, true), hole(7, true)]))!.key).toBe('hole:7');
    // Too big for all of them, it keeps the one it knows best, to sleep beside.
    expect(b.home(senses([hole(2, false), hole(3, false)]))!.key).toBe('hole:2');
    expect(b.home(senses([]))).toBeNull();
    expect(b.homeKey).toBeNull();
  });
});
