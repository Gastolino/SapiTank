import { describe, expect, it } from 'vitest';
import { INK, PAPER, Raster } from '../src/render/raster';
import { drawDay, board } from '../src/smart/board';
import { drawLetters, letterRoom, letterbox } from '../src/smart/letterbox';
import { keywordSmart, validSmart } from '../src/smart/ids';
import { linkedNow } from '../src/smart/linked';
import { mergeBusy, readSignals } from '../src/site/signals';
import { HUNGRY, hungryAt, hungryNotice } from '../src/site/notices';
import { localDay, localDayBounds } from '../src/site/native';
import { advance, createWorld } from '../src/world/world';
import { capacity, channelSum, hungerOf } from '../src/world/biology';

const inkIn = (r: Raster, x0: number, y0: number, w: number, h: number): number => {
  let n = 0;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (r.get(x, y) === INK) n++;
  return n;
};

describe('the notice board', () => {
  const from = Date.UTC(2026, 11, 5);
  const to = from + 86_400_000;
  const rect = { x: 0, y: 0, w: 18, h: 6 };

  it('draws a busy block as a solid bar in its hours and leaves free time open', () => {
    const r = new Raster(18, 6);
    // Six in the morning to midnight across 18 columns: an hour a column. Busy from nine to eleven.
    drawDay(r, rect, [{ start: from + 9 * 3_600_000, end: from + 11 * 3_600_000 }], from, to, from - 1);
    expect(inkIn(r, 3, 1, 2, 4)).toBe(8);
    expect(inkIn(r, 0, 1, 3, 4)).toBe(0);
    expect(inkIn(r, 5, 1, 13, 4)).toBe(0);
    // The baseline runs the whole day.
    expect(inkIn(r, 0, 5, 18, 1)).toBe(18);
  });

  it('marks the present moment with a dotted column', () => {
    const r = new Raster(18, 6);
    drawDay(r, rect, [], from, to, from + 12.5 * 3_600_000);
    expect([0, 1, 2, 3, 4].map((y) => r.get(6, y))).toEqual([INK, PAPER, INK, PAPER, INK]);
  });

  it('is chosen from the linked calendar, not from a link, and restores only that', () => {
    expect(board.parse('https://calendar.google.com').ok).toBe(false);
    expect(board.sheet.builtin).toEqual([{ label: 'Your calendar', source: { feed: 'calendar' } }]);
    expect(board.restore({ feed: 'calendar' })).toEqual({ feed: 'calendar' });
    expect(board.restore({ feed: 'https://x' })).toBeNull();
  });
});

describe('the letterbox', () => {
  it('holds a letter for each unread conversation, as many as fit', () => {
    const r = new Raster(17, 9);
    const rect = { x: 0, y: 0, w: 17, h: 9 };
    expect(letterRoom(rect)).toBe(6);
    expect(drawLetters(r, rect, 2)).toBe(2);
    expect(drawLetters(r, rect, 40)).toBe(6);
    expect(drawLetters(r, rect, 0)).toBe(0);
    expect(inkIn(r, 0, 0, 17, 9)).toBe(0);
  });

  it('falls back to dots where no letter fits', () => {
    const r = new Raster(3, 2);
    expect(drawLetters(r, { x: 0, y: 0, w: 3, h: 2 }, 9)).toBe(3);
  });

  it('is chosen from the linked inbox, not from a link', () => {
    expect(letterbox.parse('me@gmail.com').ok).toBe(false);
    expect(letterbox.restore({ feed: 'inbox' })).toEqual({ feed: 'inbox' });
    expect(letterbox.restore(null)).toBeNull();
  });
});

describe('which wished things show the owner’s day and inbox', () => {
  it('reads boards and letterboxes from a thing’s name, and takes them from the mind', () => {
    expect(keywordSmart('A NOTICE BOARD', 'decor')).toBe('board');
    expect(keywordSmart('WALL CALENDAR', 'thing')).toBe('board');
    expect(keywordSmart('RED MAILBOX', 'decor')).toBe('letterbox');
    expect(keywordSmart('LETTER BOX', 'thing')).toBe('letterbox');
    expect(keywordSmart('MAILBOX', 'food')).toBeNull();
    expect(validSmart('letterbox', 'decor')).toBe('letterbox');
    expect(validSmart('board', 'food')).toBeNull();
  });
});

describe('what the tank page does with signals', () => {
  it('merges two calendars into one day of busy blocks', () => {
    expect(mergeBusy([{ start: 1, end: 5 }, { start: 20, end: 30 }], [{ start: 4, end: 8 }, { start: 9, end: 9 }, { start: 25, end: 40 }])).toEqual([
      { start: 1, end: 8 },
      { start: 20, end: 40 },
    ]);
  });

  it('gives plays to the music channel and the day and the inbox to the board and the letterbox', async () => {
    const START = Date.UTC(2026, 0, 1, 10);
    const s = createWorld(7, START, 0);
    s.egg!.progress = 1;
    advance(s, 60, { ownerPresent: true });
    const now = START + 3_600_000;
    const asked: string[] = [];
    const fakeFetch = (async (url: string) => {
      asked.push(url);
      return new Response(
        JSON.stringify({
          spotify: { plays: [{ at: now - 600_000, ms: 240_000 }] },
          gmail: { unread: 4 },
          calendar: { busy: [{ start: now, end: now + 3_600_000 }] },
          device: ['notices'],
        }),
      );
    }) as typeof fetch;
    const device = await readSignals({ world: () => s, fetch: fakeFetch, now: () => now, hidden: () => false });
    expect(device).toEqual(['notices']);
    const { from, to } = localDayBounds(new Date(now));
    expect(asked[0]).toBe(`/api/signals?from=${from}&to=${to}`);
    expect(channelSum(s.ledger, 'music')).toBeCloseTo(2);
    expect(linkedNow).toMatchObject({ unread: 4, busy: [{ start: now, end: now + 3_600_000 }], dayFrom: from, dayTo: to });
    // Nothing of the inbox or the calendar is saved with the tank.
    expect(JSON.stringify(s)).not.toContain('unread');
  });

  it('names the owner’s day as their own clock does', () => {
    expect(localDay(new Date(2026, 0, 9, 23, 59))).toBe('2026-01-09');
  });
});

describe('the notice for a hungry fish', () => {
  it('finds when a fed fish will look hungry, without touching the tank', () => {
    const START = Date.UTC(2026, 0, 1, 10);
    const s = createWorld(7, START, 0);
    s.egg!.progress = 1;
    advance(s, 60, { ownerPresent: true });
    s.fish!.stomach = capacity(s.fish!.growth);
    advance(s, 1, { ownerPresent: true });
    const before = JSON.stringify(s);
    const at = hungryAt(s);
    expect(JSON.stringify(s)).toBe(before);
    expect(at).not.toBeNull();
    expect(at!).toBeGreaterThan(s.simTime);
    // At that hour the copy is hungry; before it, it is not.
    const copy = structuredClone(s);
    advance(copy, (at! - s.simTime) / 1000, { ownerPresent: false });
    expect(hungerOf(copy.fish!, copy.ledger)).toBeGreaterThan(HUNGRY);
    expect(hungryNotice(s, at!).title).toMatch(/looks hungry$/);
  });

  it('says nothing for a fish already hungry or a tank without one', () => {
    const s = createWorld(7, Date.UTC(2026, 0, 1, 10), 0);
    expect(hungryAt(s)).toBeNull();
  });
});
