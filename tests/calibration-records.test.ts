import { describe, expect, it } from 'vitest';
import { advance, createWorld, dropFood, feedDirect, hourOfDay, logDev, recordGame, waterChange } from '../src/world/world';
import { mealSize } from '../src/world/biology';
import { buildReport, crampPoint, measuredRate, reportToShortText } from '../src/dev/report';
import type { ReportInput } from '../src/dev/report';
import { Forecast } from '../src/dev/forecast';
import type { WorldState } from '../src/world/types';

const START = Date.UTC(2026, 0, 1, 6, 0, 0);
const input = (world: WorldState): ReportInput => ({
  world,
  brain: null,
  body: null,
  telemetry: null,
  flags: [],
  build: 'test',
  realNow: START,
  speed: 1,
  fps: 60,
  windowSec: 600,
});
const caredFor = (days: number, seed = 31): WorldState => {
  const s = createWorld(seed, START, 0);
  s.debug.autoCare = { feed: true, waterChangeEveryDays: 7 };
  advance(s, days * 86400, { ownerPresent: false });
  return s;
};
const run = (s: WorldState, hours: number, onHour?: (s: WorldState, h: number) => void) => {
  for (let i = 0; i < hours; i++) {
    onHour?.(s, Math.floor(hourOfDay(s)));
    advance(s, 3600, { ownerPresent: false });
  }
};

describe('calibration records', () => {
  it('measures growth over the last day without the growth the DEV button added', () => {
    const s = caredFor(6);
    const before = measuredRate(s)!;
    s.fish!.growth += 5;
    logDev(s, 'GROWTH +5');
    const after = measuredRate(s)!;
    expect(after).toBeCloseTo(before, 6);
  });

  it('finds where a fish outgrows each tank', () => {
    // On the behemoth branch, length 120 + 3.5 (g - 40) reaches 1.05 x 150 at g = 50.7.
    expect(crampPoint(150)).toBeCloseTo(50.71, 1);
    expect(crampPoint(180)).toBeCloseTo(59.71, 1);
  });

  it('calls a fish with mild damage that still heals recovering, not losing', () => {
    const s = caredFor(10);
    s.water.nitrate = 52;
    const r = buildReport(input(s));
    const labels = r.sections.find((x) => x.id === 'health')!.lines.map((l) => l.label.trim());
    expect(labels).not.toContain('LOSING');
  });

  it('writes one daybook row per day with the day’s food', () => {
    const s = caredFor(5);
    expect(s.daybook.length).toBeGreaterThanOrEqual(4);
    const row = s.daybook[s.daybook.length - 1];
    const meals = row.foodEaten / mealSize(s.fish!.growth);
    expect(meals).toBeGreaterThan(1.5);
    expect(meals).toBeLessThan(2.5);
    expect(row.growthGained).toBeGreaterThan(0.5);
  });

  it('records what killed a starved fish', () => {
    const s = createWorld(41, START, 0);
    run(s, 10 * 24, (w, h) => {
      if (w.fish?.alive && (h === 8 || h === 19)) feedDirect(w, mealSize(w.fish.growth));
    });
    run(s, 10 * 24);
    expect(s.deaths.length).toBe(1);
    expect(s.deaths[0].drains[0][0]).toBe('STARVING');
    expect(s.deaths[0].byDev).toBe(false);
  });

  it('keeps readings at turning points', () => {
    const s = caredFor(9);
    const stages = s.turningPoints.filter((t) => t.event === 'stage');
    expect(stages.length).toBeGreaterThanOrEqual(1);
    expect(stages[0].readings.health).toBeDefined();
  });

  it('warns when overeating brings swim bladder trouble', () => {
    const s = createWorld(42, START, 0);
    run(s, 4 * 24, (w, h) => {
      if (w.fish?.alive && (h === 8 || h === 13 || h === 19)) feedDirect(w, mealSize(w.fish.growth) * 2.5);
    });
    expect(s.events.some((e) => e.type === 'ill')).toBe(true);
  });

  it('counts every pearl by its source', () => {
    const s = caredFor(3);
    const startPearls = s.pearls;
    const before = { ...s.ledger.pearlsEarned };
    dropFood(s, 0.5);
    recordGame(s, 40);
    s.water.nitrate = 30;
    s.ledger.lastWaterReward = -1e15;
    waterChange(s);
    const gained = s.pearls - startPearls;
    const counted = Object.entries(s.ledger.pearlsEarned).reduce((a, [k, v]) => a + (v ?? 0) - ((before as Record<string, number>)[k] ?? 0), 0);
    expect(counted).toBe(gained);
    expect(s.ledger.pearlsEarned.water).toBeGreaterThanOrEqual(2);
  });

  it('forecasts that a fish left alone dies and a kept one lives', () => {
    const s = caredFor(8);
    const fc = new Forecast();
    fc.start(s, 20);
    for (let i = 0; i < 2000 && fc.running; i++) fc.step(50);
    const byId = Object.fromEntries(fc.results.map((r) => [r.policy, r]));
    expect(byId.alone.deathDay).not.toBeNull();
    expect(byId.alone.deathCause).toContain('STARVING');
    expect(byId.kept.deathDay).toBeNull();
    expect(byId.alone.deaths).toBeGreaterThanOrEqual(1);
    // The real tank is untouched.
    expect(s.debug.autoCare).toEqual({ feed: true, waterChangeEveryDays: 7 });
  });

  it('tells a forecast in the order things happen', () => {
    const s = caredFor(8);
    const fc = new Forecast();
    fc.start(s, 20);
    for (let i = 0; i < 2000 && fc.running; i++) fc.step(50);
    const report = buildReport({ ...input(s), forecast: { running: false, done: true, progress: 1, startedAtSim: fc.startedAtSim, results: fc.results } });
    const alone = report.sections.find((x) => x.id === 'forecast')!.lines.find((l) => l.label === 'LEFT ALONE')!;
    const note = alone.note ?? '';
    expect(note).toContain('DIES ON DAY');
    // The egg the dead fish leaves can only hatch after it dies.
    if (note.includes('ITS EGG HATCHES')) expect(note.indexOf('DIES ON DAY')).toBeLessThan(note.indexOf('ITS EGG HATCHES'));
    expect(note).not.toMatch(/^HATCHES/);
  });

  it('keeps the short export short and names the problems', () => {
    const s = caredFor(8);
    s.water.ammonia = 0.6;
    const text = reportToShortText(buildReport(input(s)), []);
    expect(text.length).toBeLessThanOrEqual(2400);
    expect(text).toContain('PROBLEMS:');
    expect(text).toContain('AMMONIA');
  });
});
