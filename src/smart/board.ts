/**
 * The notice board, a smart kind: it shows the shape of the owner's day from a
 * linked calendar, without words. The day from six in the morning to midnight
 * runs left to right; a busy block is a solid bar, free time is open, and a
 * dotted line stands at the present moment. Untuned, or with no calendar
 * linked, it shows bare cork, which is how it asks.
 */
import { INK, PAPER } from '../render/raster';
import type { Raster } from '../render/raster';
import { linkedNow } from './linked';
import type { FrameInfo, Rect, SmartAdapter, SmartRuntime } from './types';

export interface BoardSource {
  feed: 'calendar';
}

const CALENDAR: BoardSource = { feed: 'calendar' };
/** The board shows the waking day: from six in the morning to midnight. */
const DAY_START_H = 6;

/** Bare cork: a sparse stipple. */
const cork = (r: Raster, rect: Rect): void => {
  for (let y = rect.y; y < rect.y + rect.h; y++)
    for (let x = rect.x; x < rect.x + rect.w; x++) r.seti(x, y, (x * 3 + y * 5) % 7 === 0 ? INK : PAPER);
};

/**
 * Draws a day's busy blocks across a rectangle. `from` is local midnight and
 * `to` the next; the columns cover six in the morning to midnight.
 */
export const drawDay = (r: Raster, rect: Rect, busy: { start: number; end: number }[], from: number, to: number, now: number): void => {
  const start = from + DAY_START_H * 3_600_000;
  const span = to - start;
  if (rect.w < 2 || rect.h < 3 || span <= 0) return;
  const top = rect.y + 1;
  const bottom = rect.y + rect.h - 1;
  for (let i = 0; i < rect.w; i++) {
    const x = rect.x + i;
    const a = start + (i / rect.w) * span;
    const b = start + ((i + 1) / rect.w) * span;
    const isBusy = busy.some((k) => k.start < b && k.end > a);
    const isNow = now >= a && now < b;
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      let ink = y === bottom;
      if (isBusy && y >= top && y < bottom) ink = true;
      if (isNow) ink = (y - rect.y) % 2 === 0 ? !isBusy || y === bottom : isBusy && y < bottom;
      r.seti(x, y, ink ? INK : PAPER);
    }
  }
};

class BoardRuntime implements SmartRuntime<BoardSource> {
  state = 'cork';
  private source: BoardSource | null = null;
  private on = true;

  set(source: BoardSource | null, on: boolean): void {
    this.source = source;
    this.on = on;
  }

  frame(): void {}

  draw(r: Raster, f: FrameInfo): void {
    if (!f.rect) return;
    if (!this.on) {
      this.state = 'off';
      return;
    }
    const day = this.source ? linkedNow.busy : null;
    if (!day || linkedNow.dayTo <= linkedNow.dayFrom) {
      cork(r, f.rect);
      this.state = 'cork';
      return;
    }
    drawDay(r, f.rect, day, linkedNow.dayFrom, linkedNow.dayTo, Date.now());
    this.state = 'day';
  }

  stop(): void {
    this.state = 'off';
  }
}

export const board: SmartAdapter<BoardSource> = {
  id: 'board',
  label: 'BOARD',
  parse: () => ({ ok: false, why: 'THE BOARD SHOWS YOUR OWN DAY. LINK A CALENDAR ON THE ME PAGE, THEN CHOOSE YOUR CALENDAR BELOW.' }),
  restore: (raw) => ((raw as { feed?: unknown })?.feed === 'calendar' ? CALENDAR : null),
  describe: () => 'YOUR CALENDAR',
  test: async () => true,
  sheet: {
    title: (name) => `What the ${name.toLowerCase()} shows`,
    placeholder: 'Your calendar',
    hint: 'It shows when your day is busy, from six in the morning to midnight, without a word of what you are doing. Link Google Calendar, or the calendar on your iPhone, on the ME page.',
    builtin: [{ label: 'Your calendar', source: CALENDAR }],
    failed: 'NO CALENDAR IS LINKED. LINK ONE ON THE ME PAGE.',
  },
  // What it shows comes from the site's own server (/api/signals), which the tank page asks.
  csp: { 'connect-src': ["'self'"] },
  closed: 'THE BOARD CANNOT REACH YOUR CALENDAR HERE.',
  create: () => new BoardRuntime(),
};
