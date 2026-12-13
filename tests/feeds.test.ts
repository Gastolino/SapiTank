import { describe, expect, it } from 'vitest';
import { advance, createWorld } from '../src/world/world';
import { channelSum } from '../src/world/biology';
import { migrateFeeds, reportPlays, reportTotal } from '../src/world/feeds';
import { migrate } from '../src/world/save';

const START = Date.UTC(2026, 0, 1, 10);
const hatched = () => {
  const s = createWorld(7, START, 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  expect(s.fish?.alive).toBe(true);
  return s;
};

describe('linked sources feed the enrichment channels', () => {
  it('counts a running step total once, however often it is reported', () => {
    const s = hatched();
    expect(reportTotal(s, 'health.steps', '2026-01-01', 1200)).toBe(1200);
    expect(reportTotal(s, 'health.steps', '2026-01-01', 1200)).toBe(0);
    expect(reportTotal(s, 'health.steps', '2026-01-01', 3000)).toBe(1800);
    // A total that fell, as from a device that synced less, counts nothing and keeps the higher one.
    expect(reportTotal(s, 'health.steps', '2026-01-01', 2500)).toBe(0);
    expect(reportTotal(s, 'health.steps', '2026-01-01', 3100)).toBe(100);
    expect(channelSum(s.ledger, 'steps')).toBeCloseTo(3100);
  });

  it('starts again on a new day and ignores a report from an earlier day', () => {
    const s = hatched();
    reportTotal(s, 'health.steps', '2026-01-01', 5000);
    expect(reportTotal(s, 'health.steps', '2026-01-02', 400)).toBe(400);
    expect(reportTotal(s, 'health.steps', '2026-01-01', 9000)).toBe(0);
    expect(s.feeds!.totals['health.steps']).toEqual({ day: '2026-01-02', total: 400 });
  });

  it('bounds every total to a day, and refuses a malformed one', () => {
    const s = hatched();
    expect(reportTotal(s, 'health.daylight', '2026-01-01', 99_999)).toBe(24 * 60);
    expect(reportTotal(s, 'health.steps', 'yesterday', 100)).toBe(0);
    expect(reportTotal(s, 'health.steps', '2026-01-01', Number.NaN)).toBe(0);
    expect(reportTotal(s, 'nope' as 'health.steps', '2026-01-01', 10)).toBe(0);
    expect(channelSum(s.ledger, 'outdoors')).toBeCloseTo(24 * 60);
  });

  it('counts music the phone played at the neutral share, as the radio does', () => {
    const s = hatched();
    reportTotal(s, 'device.music', '2026-01-01', 20);
    expect(channelSum(s.ledger, 'music')).toBeCloseTo(10);
  });

  it('counts each Spotify play once, and only plays from the last day at first', () => {
    const s = hatched();
    const now = START + 3_600_000;
    const plays = [
      { at: now - 30 * 3_600_000, ms: 200_000 },
      { at: now - 600_000, ms: 180_000 },
      { at: now - 300_000, ms: 240_000 },
    ];
    expect(reportPlays(s, plays, now)).toBeCloseTo(7);
    expect(reportPlays(s, plays, now)).toBe(0);
    expect(reportPlays(s, [...plays, { at: now + 60_000, ms: 180_000 }], now + 120_000)).toBeCloseTo(3);
    expect(channelSum(s.ledger, 'music')).toBeCloseTo(5);
  });

  it('does not let a play from the future or an endless track fill the channel', () => {
    const s = hatched();
    const now = START + 3_600_000;
    expect(reportPlays(s, [{ at: now + 86_400_000, ms: 1 }], now)).toBe(0);
    expect(s.feeds!.playsUpTo).toBeUndefined();
    expect(reportPlays(s, [{ at: now - 1000, ms: 10 * 3_600_000 }], now)).toBe(60);
  });

  it('gives nothing to a tank with no live fish, but still moves the cursor', () => {
    const s = createWorld(7, START, 0);
    reportTotal(s, 'health.steps', '2026-01-01', 4000);
    expect(channelSum(s.ledger, 'steps')).toBe(0);
    expect(s.feeds!.totals['health.steps']!.total).toBe(4000);
  });

  it('keeps well-formed cursors through a save and drops the rest', () => {
    const s = hatched();
    (s as { feeds?: unknown }).feeds = { totals: { 'health.steps': { day: '2026-01-01', total: 10 }, 'health.daylight': { day: 3, total: 1 }, other: {} }, playsUpTo: 'x' };
    migrateFeeds(s);
    expect(s.feeds).toEqual({ totals: { 'health.steps': { day: '2026-01-01', total: 10 } } });
    const old = hatched();
    delete old.feeds;
    expect(migrate(old).feeds).toBeUndefined();
  });
});
