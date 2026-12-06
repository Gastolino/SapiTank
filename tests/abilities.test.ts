import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  CURIOSITY_BUMP,
  MAX_MOUNDS,
  MOUND_PER_DAY,
  SPECK,
  TRAIT_DRIFT_REACH,
  advance,
  buy,
  createWorld,
  dropSpeck,
  nudgeSnail,
  recordBurst,
  recordGame,
  recordRide,
  retracted,
  vacuumGravel,
  LEAPS_PER_DAY,
  LEAP_COOLDOWN_H,
  leapReady,
  recordLeap,
} from '../src/world/world';
import { ABILITY_HALF_LIFE_DAYS, STAMINA_PER_DAY, effectiveAbilities } from '../src/world/abilities';
import { recordWish } from '../src/world/wishes';
import { migrate } from '../src/world/save';
import type { Stage } from '../src/world/constants';
import type { WorldState } from '../src/world/types';
import { buildReport } from '../src/dev/report';

const START = Date.UTC(2026, 0, 1, 10);

const hatched = (seed = 12): WorldState => {
  const s = createWorld(seed, START, 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.fish!.name = 'Pip';
  return s;
};

describe('abilities', () => {
  it('start at nothing and grow with games, by how well they went, with diminishing returns', () => {
    const s = hatched();
    expect(s.fish!.abilities).toEqual({ speed: 0, stamina: 0, agility: 0 });
    recordGame(s, 40, 0);
    const first = s.fish!.abilities.speed;
    expect(first).toBeGreaterThan(0.05);
    expect(s.fish!.abilities.agility).toBeGreaterThan(0.05);
    // Games do not train stamina; the fish's own bursts do.
    expect(s.fish!.abilities.stamina).toBe(0);
    // A poor game teaches less than a good one.
    const poor = hatched();
    recordGame(poor, 8, 0);
    expect(poor.fish!.abilities.speed).toBeLessThan(first / 2);
    // The fish's own catches count too.
    const caught = hatched();
    recordGame(caught, 0, 10);
    expect(caught.fish!.abilities.speed).toBeGreaterThan(0);
    // A practised fish gains less from the same game.
    const trained = hatched();
    trained.fish!.abilities.speed = 0.5;
    recordGame(trained, 40, 0);
    expect(trained.fish!.abilities.speed - 0.5).toBeCloseTo(first * 0.5, 6);
  });

  it('learn half as much from a game past the third of the day', () => {
    const s = hatched();
    const gains: number[] = [];
    for (let i = 0; i < 4; i++) {
      const before = s.fish!.abilities.speed;
      recordGame(s, 40, 0);
      gains.push((s.fish!.abilities.speed - before) / (1 - before));
    }
    expect(gains[1]).toBeCloseTo(gains[0], 6);
    expect(gains[3]).toBeCloseTo(gains[0] / 2, 6);
  });

  it('grow stamina from the fish’s own bursts, a little each day at most', () => {
    const s = hatched();
    recordBurst(s);
    expect(s.fish!.abilities.stamina).toBeGreaterThan(0);
    for (let i = 0; i < 100; i++) recordBurst(s);
    expect(s.fish!.abilities.stamina).toBeCloseTo(STAMINA_PER_DAY, 6);
    // A new day lets it practise again.
    s.debug.autoCare = { feed: true, waterChangeEveryDays: 3 };
    advance(s, 86_400, { ownerPresent: false });
    const next = s.fish!.abilities.stamina;
    for (let i = 0; i < 100; i++) recordBurst(s);
    expect(s.fish!.abilities.stamina).toBeGreaterThan(next + STAMINA_PER_DAY * 0.9);
  });

  it('fade without practice by half in about three weeks, so over weeks and not days', () => {
    const s = hatched();
    s.debug.autoCare = { feed: true, waterChangeEveryDays: 3 };
    s.fish!.abilities = { speed: 0.8, stamina: 0.6, agility: 0.8 };
    advance(s, 3 * 86_400, { ownerPresent: false });
    expect(s.fish!.abilities.speed).toBeGreaterThan(0.8 * 0.9);
    advance(s, (ABILITY_HALF_LIFE_DAYS - 3) * 86_400, { ownerPresent: false });
    expect(s.fish!.alive).toBe(true);
    expect(s.fish!.abilities.speed).toBeCloseTo(0.4, 3);
    expect(s.fish!.abilities.stamina).toBeCloseTo(0.3, 3);
    expect(s.fish!.abilities.agility).toBeCloseTo(0.4, 3);
  });

  it('show through the stage’s character and the fish’s condition', () => {
    const at = (stage: Stage) => {
      const s = hatched();
      s.fish!.stage = stage;
      s.fish!.abilities = { speed: 0.5, stamina: 0.5, agility: 0.5 };
      return effectiveAbilities(s.fish!, s.ledger);
    };
    const fry = at('fry');
    const juv = at('juvenile');
    const adult = at('adult');
    const big = at('behemoth');
    // A fry darts but tires at once; a juvenile has the most energy and the least control.
    expect(fry.stamina).toBeLessThan(juv.stamina / 2);
    expect(juv.stamina).toBeGreaterThan(adult.stamina);
    expect(juv.agility).toBeLessThan(Math.min(fry.agility, adult.agility, big.agility));
    // An adult has full power and control; a behemoth is strong but slow to get going.
    expect(adult.speed).toBeGreaterThanOrEqual(Math.max(fry.speed, juv.speed, big.speed));
    expect(adult.agility).toBeGreaterThanOrEqual(Math.max(fry.agility, juv.agility, big.agility));
    expect(big.accel).toBeLessThan(0.6 * adult.accel);
    expect(fry.accel).toBeGreaterThan(adult.accel);
    // Ill, stressed or starving, it has less to give.
    const s = hatched();
    s.fish!.stage = 'adult';
    s.fish!.abilities = { speed: 1, stamina: 1, agility: 1 };
    const well = effectiveAbilities(s.fish!, s.ledger);
    s.fish!.health = 0.3;
    s.fish!.stress = 0.8;
    const poorly = effectiveAbilities(s.fish!, s.ledger);
    expect(poorly.speed).toBeLessThan(0.6 * well.speed);
    expect(poorly.condition).toBeLessThan(well.condition);
    // Without practice a fish has a little over a third of what practice gives.
    const raw = hatched();
    raw.fish!.stage = 'adult';
    const r = effectiveAbilities(raw.fish!, raw.ledger);
    expect(r.speed).toBeLessThanOrEqual(0.35 + 1e-9);
    expect(r.agility).toBeLessThanOrEqual(0.35 + 1e-9);
  });

  it('are added, at nothing, to a fish from a save made before them', () => {
    const FIX = JSON.parse(readFileSync(new URL('./fixtures/saves-f4fddf8.json', import.meta.url), 'utf8')) as Record<string, WorldState>;
    const old = JSON.parse(JSON.stringify(FIX.juvenile)) as WorldState;
    expect((old.fish as unknown as Record<string, unknown>).abilities).toBeUndefined();
    const m = migrate(old);
    expect(m.fish!.abilities).toEqual({ speed: 0, stamina: 0, agility: 0 });
    // A save that has them keeps them, and a broken level starts again from nothing.
    m.fish!.abilities = { speed: 0.4, stamina: Number.NaN, agility: 2 };
    const again = migrate(JSON.parse(JSON.stringify(m)) as WorldState);
    expect(again.fish!.abilities).toEqual({ speed: 0.4, stamina: 0, agility: 1 });
    advance(again, 3600, { ownerPresent: false });
    expect(again.fish!.abilities.speed).toBeGreaterThan(0.39);
  });
});

describe('the developer report', () => {
  it('shows practice and what the fish can do now, for testers', () => {
    const s = hatched();
    recordGame(s, 40, 3);
    const r = buildReport({ world: s, brain: null, body: null, telemetry: null, flags: [], build: 't', realNow: START, speed: 1, fps: 60, windowSec: 600 });
    const sec = r.sections.find((x) => x.id === 'abilities')!;
    expect(sec.title).toBe('ABILITIES');
    const labels = sec.lines.map((l) => l.label.trim());
    for (const l of ['SPEED PRACTICE', 'SPEED NOW', 'AGILITY PRACTICE', 'STAMINA PRACTICE', 'CONDITION', 'CURIOSITY']) expect(labels).toContain(l);
    expect(sec.lines.find((l) => l.label === 'SPEED PRACTICE')!.value).toBe(s.fish!.abilities.speed.toFixed(2));
  });
});

describe('curiosity grows with what the fish meets', () => {
  it('rises a little with each wish it takes and each new thing bought for the tank', () => {
    const s = hatched();
    s.debug.wishesEarly = true;
    const born = s.fish!.genes.traits.curiosity;
    const raw = { understood: true, safe: true, kind: 'food', take: true, name: 'HOT DOG', sprite: ['.###.', '#####', '.###.'] };
    expect(recordWish(s, 'a hot dog', raw, 'claude').answer).toBe('yes');
    expect(s.fish!.traits.curiosity).toBeCloseTo(born + CURIOSITY_BUMP, 9);
    // An offer turned down wakes nothing.
    recordWish(s, 'a sock', { ...raw, name: 'SOCK', take: false }, 'claude');
    expect(s.fish!.traits.curiosity).toBeCloseTo(born + CURIOSITY_BUMP, 9);
    s.pearls = 100;
    expect(buy(s, 'rock', 0.3, 0).ok).toBe(true);
    expect(s.fish!.traits.curiosity).toBeCloseTo(born + 2 * CURIOSITY_BUMP, 9);
    // Never further than the drift's reach from how it hatched.
    for (let i = 0; i < 40; i++) buy(s, 'seed-carpet', 0.5, 0);
    expect(s.fish!.traits.curiosity).toBeLessThanOrEqual(Math.min(0.95, born + TRAIT_DRIFT_REACH) + 1e-9);
  });

  it('dulls slowly in a tank that stays the same for many days', () => {
    const s = hatched();
    s.debug.autoCare = { feed: true, waterChangeEveryDays: 3 };
    const born = s.fish!.genes.traits.curiosity;
    advance(s, 4 * 86_400, { ownerPresent: false });
    expect(s.fish!.traits.curiosity).toBe(born);
    advance(s, 10 * 86_400, { ownerPresent: false });
    expect(s.fish!.traits.curiosity).toBeLessThan(born - 0.02);
    expect(s.fish!.traits.curiosity).toBeGreaterThan(born - 0.1);
  });
});

describe('snails and a fish that nudges them', () => {
  it('pull into their shell and stop for some seconds, then crawl on, unharmed', () => {
    const s = hatched();
    const n = s.snails[0];
    n.pauseUntil = 0;
    const before = { size: n.size, starving: n.starving };
    expect(nudgeSnail(s, n.id)).toBe(true);
    expect(retracted(s, n)).toBe(true);
    const at = n.p;
    // A snail already in its shell is left alone.
    expect(nudgeSnail(s, n.id)).toBe(false);
    advance(s, 6, { ownerPresent: true });
    expect(n.p).toBe(at);
    expect(retracted(s, n)).toBe(true);
    advance(s, 20, { ownerPresent: true });
    expect(retracted(s, n)).toBe(false);
    n.pauseUntil = 0;
    advance(s, 20, { ownerPresent: true });
    expect(n.p).not.toBe(at);
    expect(n.size).toBeGreaterThanOrEqual(before.size);
    expect(n.starving).toBe(before.starving);
    expect(s.fish!.habits.nudges).toBe(1);
  });

  it('grow wary of a fish that nudges them often, keep to the far glass, and forget it over days', () => {
    const s = hatched();
    const front = s.snails.find((n) => n.zTarget === 0)!;
    for (let i = 0; i < 4; i++) {
      front.retractedUntil = 0;
      nudgeSnail(s, front.id);
    }
    expect(s.snailWary).toBeGreaterThan(0.5);
    expect(front.zTarget).toBe(1);
    s.debug.autoCare = { feed: true, waterChangeEveryDays: 3 };
    advance(s, 5 * 86_400, { ownerPresent: false });
    expect(s.snailWary ?? 0).toBeLessThan(0.1);
  });

  it('keep the retraction in a save, and older saves gain the fish’s habits at nothing', () => {
    const s = hatched();
    nudgeSnail(s, s.snails[0].id);
    const back = migrate(JSON.parse(JSON.stringify(s)) as WorldState);
    expect(back.snails[0].retractedUntil).toBe(s.snails[0].retractedUntil);
    expect(back.fish!.habits.nudges).toBe(1);
    const FIX = JSON.parse(readFileSync(new URL('./fixtures/saves-f4fddf8.json', import.meta.url), 'utf8')) as Record<string, WorldState>;
    const old = migrate(JSON.parse(JSON.stringify(FIX.juvenile)) as WorldState);
    expect(old.fish!.habits.nudges).toBe(0);
  });
});

describe('rides up the bubble stream', () => {
  it('are counted, kept in a save, and start at nothing for a fish from an older save', () => {
    const s = hatched();
    recordRide(s);
    recordRide(s);
    expect(s.fish!.habits.rides).toBe(2);
    const back = migrate(JSON.parse(JSON.stringify(s)) as WorldState);
    expect(back.fish!.habits.rides).toBe(2);
    // A save from before rides were counted has the other habits but not this one.
    const partial = JSON.parse(JSON.stringify(s)) as WorldState;
    delete (partial.fish!.habits as unknown as Record<string, unknown>).rides;
    expect(migrate(partial).fish!.habits).toEqual({ ...s.fish!.habits, rides: 0 });
    const r = buildReport({ world: s, brain: null, body: null, telemetry: null, flags: [], build: 't', realNow: START, speed: 1, fps: 60, windowSec: 600 });
    expect(r.sections.find((x) => x.id === 'abilities')!.lines.find((l) => l.label.trim() === 'RIDES UP THE BUBBLES')!.value).toBe('2');
  });
});

describe('mounds of gravel', () => {
  it('grow speck by speck at a few spots, a few at most, and persist in a save', () => {
    const s = hatched();
    expect(s.mounds).toEqual([]);
    dropSpeck(s, 0.3, 0);
    dropSpeck(s, 0.31, 0);
    expect(s.mounds).toHaveLength(1);
    expect(s.mounds[0].size).toBeCloseTo(2 * SPECK, 9);
    // Elsewhere, or in the other layer, a speck starts another; past the most, it goes on the nearest.
    dropSpeck(s, 0.7, 0);
    dropSpeck(s, 0.3, 1);
    dropSpeck(s, 0.9, 0);
    expect(s.mounds).toHaveLength(MAX_MOUNDS);
    expect(s.mounds.find((m) => m.fx === 0.7)!.size).toBeCloseTo(2 * SPECK, 9);
    expect(s.fish!.habits.specks).toBe(5);
    // Growth over days: a mound takes fifty specks to grow full.
    for (let i = 0; i < 200; i++) dropSpeck(s, 0.3, 0);
    expect(s.mounds[0].size).toBe(1);
    const back = migrate(JSON.parse(JSON.stringify(s)) as WorldState);
    expect(back.mounds).toEqual(s.mounds);
  });

  it('grow a little while nobody watches, by day, over days not minutes', () => {
    const s = hatched();
    s.debug.autoCare = { feed: true, waterChangeEveryDays: 0 };
    Object.assign(s.fish!.traits, { curiosity: 0.8, greed: 0.8 });
    dropSpeck(s, 0.5, 0);
    const start = s.mounds[0].size;
    advance(s, 3600, { ownerPresent: false });
    expect(s.mounds[0].size - start).toBeLessThan(0.01);
    advance(s, 2 * 86_400, { ownerPresent: false });
    expect(s.mounds[0].size - start).toBeGreaterThan(0.05);
    expect(s.mounds[0].size - start).toBeLessThan(2 * MOUND_PER_DAY + 0.01);
  });

  it('are levelled by the gravel vacuum, and a tank from before them has none', () => {
    const s = hatched();
    dropSpeck(s, 0.4, 0);
    expect(vacuumGravel(s)).toContain('LEVELLED THE MOUNDS');
    expect(s.mounds).toEqual([]);
    expect(vacuumGravel(s)).not.toContain('MOUNDS');
    const FIX = JSON.parse(readFileSync(new URL('./fixtures/saves-f4fddf8.json', import.meta.url), 'utf8')) as Record<string, WorldState>;
    const old = migrate(JSON.parse(JSON.stringify(FIX.juvenile)) as WorldState);
    expect(old.mounds).toEqual([]);
    expect(old.fish!.habits.specks).toBe(0);
  });
});

describe('the leap', () => {
  /** An adult by day, fed, bold and playful, practised as given. */
  const leaper = (practice: number, hour = 10) => {
    const s = createWorld(12, Date.UTC(2026, 0, 1, hour), 0);
    s.egg!.progress = 1;
    advance(s, 60, { ownerPresent: true });
    const fish = s.fish!;
    fish.name = 'Nori';
    fish.growth = 22;
    fish.stage = 'adult';
    fish.stomach = 10;
    fish.stress = 0;
    fish.acuteStress = 0;
    fish.abilities = { speed: practice, stamina: practice, agility: practice };
    Object.assign(fish.traits, { boldness: 0.8, playfulness: 0.8 });
    return s;
  };

  it('is open only to a bold, playful fish whose speed and agility games have trained high, by day', () => {
    expect(leapReady(leaper(0))).toBe(false);
    expect(leapReady(leaper(0.3))).toBe(false);
    expect(leapReady(leaper(0.9))).toBe(true);
    expect(leapReady(leaper(0.9, 23))).toBe(false);
    const shy = leaper(0.9);
    shy.fish!.traits.boldness = 0.3;
    expect(leapReady(shy)).toBe(false);
    const staid = leaper(0.9);
    staid.fish!.traits.playfulness = 0.3;
    expect(leapReady(staid)).toBe(false);
    // A juvenile has too little control, however practised.
    const young = leaper(1);
    young.fish!.stage = 'juvenile';
    expect(leapReady(young)).toBe(false);
    // Practice from games is what opens it.
    const trained = leaper(0);
    for (let day = 0; day < 6; day++) {
      for (let g = 0; g < 3; g++) recordGame(trained, 40, 6);
      trained.fish!.stomach = 10;
      advance(trained, 86_400, { ownerPresent: false });
      trained.fish!.stomach = 10;
      trained.fish!.stress = 0;
    }
    expect(leapReady(trained)).toBe(true);
  });

  it('stays rare: hours apart and a few a day at most; the first is told to the owner, and all are counted', () => {
    const s = leaper(0.9);
    recordLeap(s);
    expect(s.fish!.habits.leaps).toBe(1);
    expect(s.events.at(-1)!.text).toBe('NORI LEAPT OUT OF THE WATER.');
    expect(leapReady(s)).toBe(false);
    const keepFit = () => {
      s.fish!.stomach = 10;
      s.fish!.stress = 0;
    };
    advance(s, (LEAP_COOLDOWN_H - 0.5) * 3600, { ownerPresent: true });
    keepFit();
    expect(leapReady(s)).toBe(false);
    advance(s, 3600, { ownerPresent: true });
    keepFit();
    expect(leapReady(s)).toBe(true);
    const seq = s.eventSeq;
    for (let i = 1; i < LEAPS_PER_DAY; i++) {
      recordLeap(s);
      advance(s, LEAP_COOLDOWN_H * 3600 + 60, { ownerPresent: true });
      keepFit();
    }
    // Only the first leap is news.
    expect(s.events.filter((e) => e.seq > seq && e.text.includes('LEAPT'))).toHaveLength(0);
    expect(s.fish!.habits.leaps).toBe(LEAPS_PER_DAY);
    expect(leapReady(s)).toBe(false);
    const back = migrate(JSON.parse(JSON.stringify(s)) as WorldState);
    expect(back.fish!.habits.leaps).toBe(LEAPS_PER_DAY);
  });
});
