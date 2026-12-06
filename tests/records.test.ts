import { describe, expect, it } from 'vitest';
import {
  advance,
  buy,
  createWorld,
  dropFood,
  eatPellet,
  growthOf,
  healthFlowOf,
  nameFish,
  recordGame,
  stressTargetOf,
  vacuumGravel,
  waterChange,
  wipeGlass,
} from '../src/world/world';
import { mealSize } from '../src/world/biology';
import { migrate } from '../src/world/save';
import type { WorldState } from '../src/world/types';

const START = Date.UTC(2026, 0, 1, 6, 0, 0);
const hatched = (seed = 3): WorldState => {
  const s = createWorld(seed, START, 0);
  advance(s, 49 * 3600, { ownerPresent: false });
  return s;
};

describe('shared physiology', () => {
  it('predicts the growth the simulation then applies', () => {
    const s = hatched();
    s.debug.autoCare = { feed: true, waterChangeEveryDays: 7 };
    advance(s, 5 * 86400, { ownerPresent: false });
    const before = s.fish!.growth;
    const predicted = growthOf(s, s.fish!).ratePerDay;
    advance(s, 600, { ownerPresent: false });
    const perDay = ((s.fish!.growth - before) / 600) * 86400;
    expect(perDay).toBeCloseTo(predicted, 1);
  });

  it('builds the stress target from its parts', () => {
    const s = hatched();
    s.water.nitrate = 60;
    s.water.ammonia = 0.4;
    const g = growthOf(s, s.fish!);
    const b = stressTargetOf(s, s.fish!, g.nutrition, g.cramp);
    const sum = b.base + b.water + b.illness + b.cramp + b.lonely + b.hunger;
    expect(b.target).toBeCloseTo(Math.min(1, sum), 9);
    expect(b.water).toBeGreaterThan(0.4);
  });

  it('sums health damage from its parts and recovers only without damage', () => {
    const s = hatched();
    s.water.ammonia = 1;
    const g = growthOf(s, s.fish!);
    const f = healthFlowOf(s, s.fish!, g.nutrition, g.cramp, 0.2);
    const sum = f.ammonia + f.nitrite + f.nitrate + f.starvation + f.ich + f.finrot + f.swimBladder + f.cramp;
    expect(f.damage).toBeCloseTo(sum, 12);
    expect(f.ammonia).toBeGreaterThan(0);
    expect(f.recovery).toBe(0);
  });
});

describe('care log and food accounting', () => {
  it('records each kind of care with its time', () => {
    const s = hatched();
    dropFood(s, 0.5);
    waterChange(s);
    vacuumGravel(s);
    wipeGlass(s);
    recordGame(s, 12);
    s.pearls = 100;
    buy(s, 'snail');
    nameFish(s, 'Nori');
    const kinds = s.careLog.map((e) => e.kind);
    expect(kinds).toEqual(['feed', 'water', 'vacuum', 'wipe', 'game', 'buy', 'name']);
    expect(s.careLog.every((e) => e.t === s.simTime)).toBe(true);
    expect(s.careLog[0].amount).toBeCloseTo(mealSize(s.fish!.growth), 3);
  });

  it('keeps the care log bounded', () => {
    const s = hatched();
    for (let i = 0; i < 400; i++) waterChange(s);
    expect(s.careLog.length).toBe(150);
  });

  it('counts food dropped, eaten and rotted', () => {
    const s = hatched();
    dropFood(s, 0.5);
    const dropped = s.ledger.foodDropped;
    expect(dropped).toBeCloseTo(mealSize(s.fish!.growth), 6);
    const first = s.pellets[0];
    expect(eatPellet(s, first.id)).toBe(true);
    expect(s.ledger.foodEaten).toBeCloseTo(first.value, 9);
    s.fish!.alive = false;
    advance(s, 3 * 3600, { ownerPresent: false });
    expect(s.ledger.foodRotted).toBeCloseTo(dropped - first.value, 6);
  });

  it('accounts for every pellet: eaten, rotted, vacuumed or still in the water', () => {
    const s = hatched();
    s.fish!.stomach = 1e9; // A full fish eats nothing, so the food settles.
    for (let i = 0; i < 4; i++) dropFood(s, 0.2 + i * 0.2);
    advance(s, 10 * 60, { ownerPresent: false });
    expect(s.pellets.some((p) => p.settledAt !== null)).toBe(true);
    vacuumGravel(s);
    const L = s.ledger;
    const inWater = s.pellets.reduce((a, p) => a + p.value, 0);
    expect(L.foodVacuumed).toBeGreaterThan(0);
    expect(L.foodEaten + L.foodRotted + L.foodVacuumed + inWater).toBeCloseTo(L.foodDropped, 6);
  });

  it('marks automatic care in the log', () => {
    const s = hatched();
    s.debug.autoCare = { feed: true, waterChangeEveryDays: 1 };
    advance(s, 26 * 3600, { ownerPresent: false });
    const auto = s.careLog.filter((e) => e.auto);
    expect(auto.some((e) => e.kind === 'feed')).toBe(true);
    expect(auto.some((e) => e.kind === 'water')).toBe(true);
  });
});

describe('hourly history', () => {
  it('samples once per hour and keeps three days', () => {
    const s = createWorld(4, START, 0);
    advance(s, 100 * 3600, { ownerPresent: false });
    expect(s.history.length).toBe(72);
    for (let i = 1; i < s.history.length; i++) expect(s.history[i].t - s.history[i - 1].t).toBe(3_600_000);
  });

  it('leaves fish readings empty before the egg hatches', () => {
    const s = createWorld(5, START, 0);
    // An egg hatches within minutes; held back here, it stays an egg for some hours.
    s.egg!.progress = -60;
    advance(s, 4 * 3600, { ownerPresent: false });
    expect(s.fish).toBeNull();
    expect(s.history.length).toBeGreaterThan(2);
    expect(s.history.every((x) => x.health === null && x.growth === null)).toBe(true);
    advance(s, 10 * 3600, { ownerPresent: false });
    expect(s.history[s.history.length - 1].health).not.toBeNull();
  });
});

describe('migration of older saves', () => {
  it('loads a save that predates the care log and the history', () => {
    const s = hatched();
    const old = JSON.parse(JSON.stringify(s)) as Record<string, unknown> & { ledger: Record<string, unknown> };
    delete old.careLog;
    delete old.history;
    delete old.historyHour;
    delete old.ledger.foodDropped;
    delete old.ledger.foodEaten;
    delete old.ledger.foodRotted;
    delete old.ledger.feedFx;
    delete old.ledger.lastMealReward;
    const migrated = migrate(old as unknown as WorldState);
    expect(() => {
      advance(migrated, 3 * 3600, { ownerPresent: true });
      dropFood(migrated, 0.4);
    }).not.toThrow();
    expect(migrated.careLog.length).toBe(1);
    expect(migrated.history.length).toBeGreaterThan(0);
    expect(Number.isFinite(migrated.ledger.foodDropped)).toBe(true);
  });
});
