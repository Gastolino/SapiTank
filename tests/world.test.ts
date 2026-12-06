import { describe, expect, it } from 'vitest';
import { advance, createWorld, dropFood, eatPellet, feedDirect, growthOf, hourOfDay, waterChange } from '../src/world/world';
import { GROWTH_PACE } from '../src/world/constants';
import { lengthFor, mealSize } from '../src/world/biology';
import type { WorldState } from '../src/world/types';

const START = Date.UTC(2026, 0, 1, 6, 0, 0);

/** Runs a world hour by hour; `onHour` may act before each hour passes. */
const run = (s: WorldState, hours: number, onHour?: (s: WorldState, hourOfDay: number) => void) => {
  for (let i = 0; i < hours; i++) {
    onHour?.(s, Math.floor(hourOfDay(s)));
    advance(s, 3600, { ownerPresent: false });
  }
};

/** Days from creation until the fish first reaches a stage. */
const daysToStage = (override: number, stage: string, maxDays: number): number => {
  const s = createWorld(12345, START, 0);
  s.debug.enrichmentOverride = override;
  s.debug.autoCare = { feed: true, waterChangeEveryDays: 7 };
  for (let hr = 0; hr < maxDays * 24; hr++) {
    advance(s, 3600, { ownerPresent: false });
    if (s.fish?.stage === stage) return (hr + 1) / 24;
  }
  return Infinity;
};

describe('growth timing matches the design record', () => {
  it('hatches the egg after five minutes', () => {
    const s = createWorld(1, START, 0);
    advance(s, 4 * 60, { ownerPresent: false });
    expect(s.fish).toBeNull();
    advance(s, 2 * 60, { ownerPresent: false });
    expect(s.fish?.stage).toBe('fry');
  });

  it('grows exponentially slower as it grows: each six growth points divide the pace by e', () => {
    const s = createWorld(2, START, 0);
    advance(s, 600, { ownerPresent: false });
    const fish = s.fish!;
    const at = (g: number) => {
      fish.growth = g;
      return growthOf(s, fish).pace;
    };
    expect(at(0)).toBeCloseTo(GROWTH_PACE, 6);
    for (const g of [0, 6, 12, 30]) expect(at(g + 6) / at(g)).toBeCloseTo(Math.exp(-1), 6);
  });

  it('becomes an adult in about three and a half days, and a behemoth after about half a year, with feeding and clean water only', () => {
    expect(daysToStage(0, 'adult', 10)).toBeGreaterThan(3);
    expect(daysToStage(0, 'adult', 10)).toBeLessThan(4.2);
    const days = daysToStage(0, 'behemoth', 230);
    expect(days).toBeGreaterThan(180);
    expect(days).toBeLessThan(215);
  });

  it('becomes an adult in about two days, and a behemoth in under four months, with full enrichment', () => {
    expect(daysToStage(0.8, 'adult', 10)).toBeGreaterThan(1.6);
    expect(daysToStage(0.8, 'adult', 10)).toBeLessThan(2.5);
    const days = daysToStage(0.8, 'behemoth', 140);
    expect(days).toBeGreaterThan(95);
    expect(days).toBeLessThan(125);
  });

  it('keeps ammonia and nitrite below harmful levels under weekly water changes', () => {
    const s = createWorld(99, START, 0);
    s.debug.autoCare = { feed: true, waterChangeEveryDays: 7 };
    let maxAmmonia = 0;
    let maxNitrite = 0;
    run(s, 35 * 24, (w) => {
      maxAmmonia = Math.max(maxAmmonia, w.water.ammonia);
      maxNitrite = Math.max(maxNitrite, w.water.nitrite);
    });
    expect(maxAmmonia).toBeLessThan(0.25);
    expect(maxNitrite).toBeLessThan(0.5);
    expect(s.fish?.health).toBeGreaterThan(0.95);
  });
});

describe('neglect has consequences', () => {
  it('survives a single missed day without lasting harm', () => {
    const s = createWorld(5, START, 0);
    s.debug.autoCare = { feed: false, waterChangeEveryDays: 7 };
    const feed = (w: WorldState, h: number, skipDay: number) => {
      const day = Math.floor((w.simTime - START) / 86_400_000);
      if (w.fish?.alive && (h === 8 || h === 19) && day !== skipDay) feedDirect(w, mealSize(w.fish.growth));
    };
    run(s, 12 * 24, (w, h) => feed(w, h, 8));
    expect(s.fish?.alive).toBe(true);
    expect(s.fish!.health).toBeGreaterThan(0.95);
  });

  it('starves to death within a week and leaves an egg that inherits its traits', () => {
    const s = createWorld(6, START, 0);
    run(s, 10 * 24, (w, h) => {
      if (w.fish?.alive && (h === 8 || h === 19)) feedDirect(w, mealSize(w.fish.growth));
    });
    const parent = s.fish!;
    parent.name = 'Nori';
    const fedUntil = s.simTime;
    // Its temperament drifts while it lives, so the egg inherits the one it died with. The egg hatches
    // within minutes, so the world is stepped a minute at a time to see the egg before it hatches.
    let parentTraits = { ...parent.traits };
    for (let min = 0; min < 10 * 24 * 60 && !s.egg; min++) {
      if (parent.alive) parentTraits = { ...parent.traits };
      advance(s, 60, { ownerPresent: false });
    }
    const death = s.events.find((e) => e.type === 'death');
    expect(death).toBeDefined();
    expect((death!.t - fedUntil) / 86_400_000).toBeGreaterThan(3.5);
    expect((death!.t - fedUntil) / 86_400_000).toBeLessThan(7);
    expect(s.egg).not.toBeNull();
    expect(s.egg!.genes.generation).toBe(2);
    expect(s.egg!.genes.parentName).toBe('Nori');
    for (const k of Object.keys(parentTraits) as (keyof typeof parentTraits)[]) {
      expect(Math.abs(s.egg!.genes.traits[k] - parentTraits[k])).toBeLessThanOrEqual(0.1 + 1e-9);
    }
  });

  it('gives a fish that is overfed swim bladder trouble', () => {
    const s = createWorld(7, START, 0);
    run(s, 4 * 24, (w, h) => {
      if (w.fish?.alive && (h === 8 || h === 13 || h === 19)) feedDirect(w, mealSize(w.fish.growth) * 2.5);
    });
    expect(s.fish!.illness.swimBladder).toBeGreaterThan(0.5);
  });

  it('lets uneaten food rot into ammonia', () => {
    const s = createWorld(8, START, 0);
    run(s, 60);
    const before = s.water.ammonia;
    for (let i = 0; i < 30; i++) dropFood(s, 0.5);
    run(s, 8);
    expect(s.water.ammonia).toBeGreaterThan(before + 0.1);
  });

  it('warns the owner before stale water kills the fish', () => {
    const s = createWorld(9, START, 0);
    run(s, 60 * 24, (w, h) => {
      if (w.fish?.alive && (h === 8 || h === 19)) feedDirect(w, mealSize(w.fish.growth));
    });
    const warning = s.events.find((e) => e.text.startsWith('THE WATER IS GROWING STALE'));
    const death = s.events.find((e) => e.type === 'death');
    expect(warning).toBeDefined();
    if (death) expect(death.t - warning!.t).toBeGreaterThan(3 * 86_400_000);
  });
});

describe('owner actions', () => {
  it('lets the fish eat a pellet only up to its eating limit', () => {
    const s = createWorld(10, START, 0);
    run(s, 49);
    for (let i = 0; i < 6; i++) dropFood(s, 0.5);
    let eaten = 0;
    for (const p of [...s.pellets]) if (eatPellet(s, p.id)) eaten += 1;
    expect(eaten).toBeGreaterThan(0);
    expect(eaten).toBeLessThan(s.pellets.length + eaten);
  });

  it('removes 30 per cent of dissolved waste with a water change', () => {
    const s = createWorld(11, START, 0);
    s.water.nitrate = 40;
    waterChange(s);
    expect(s.water.nitrate).toBeCloseTo(28, 5);
  });
});

describe('the world is deterministic and server-ready', () => {
  it('produces the same state from the same seed and the same actions', () => {
    const a = createWorld(42, START, 60);
    const b = createWorld(42, START, 60);
    for (const w of [a, b]) {
      w.debug.autoCare = { feed: true, waterChangeEveryDays: 5 };
      run(w, 20 * 24);
    }
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('gives the same result for one long catch-up as for many short steps', () => {
    const a = createWorld(43, START, 0);
    const b = createWorld(43, START, 0);
    advance(a, 5 * 86400, { ownerPresent: false });
    for (let i = 0; i < 5 * 24 * 60; i++) advance(b, 60, { ownerPresent: false });
    expect(a.fish?.growth).toBeCloseTo(b.fish!.growth, 9);
    expect(a.water.nitrate).toBeCloseTo(b.water.nitrate, 9);
  });

  it('maps growth points onto body length monotonically', () => {
    let prev = 0;
    for (let g = 0; g <= 60; g += 0.5) {
      const L = lengthFor(g);
      expect(L).toBeGreaterThanOrEqual(prev);
      prev = L;
    }
  });
});
