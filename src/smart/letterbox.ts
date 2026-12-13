/**
 * The letterbox, a smart kind: it shows how many conversations wait unread in
 * the owner's Gmail inbox, as letters stacked inside it, and nothing else of
 * them. Empty when the inbox is read; with no inbox linked, a closed slot,
 * which is how it asks.
 */
import { INK, PAPER } from '../render/raster';
import type { Raster } from '../render/raster';
import { linkedNow } from './linked';
import type { FrameInfo, Rect, SmartAdapter, SmartRuntime } from './types';

export interface LetterboxSource {
  feed: 'inbox';
}

const INBOX: LetterboxSource = { feed: 'inbox' };
const ENV_W = 5;
const ENV_H = 4;

/** One envelope: an outline with its flap folded to a point. */
const envelope = (r: Raster, x: number, y: number): void => {
  for (let i = 0; i < ENV_W; i++) {
    r.seti(x + i, y, INK);
    r.seti(x + i, y + ENV_H - 1, INK);
  }
  for (let j = 0; j < ENV_H; j++) {
    r.seti(x, y + j, INK);
    r.seti(x + ENV_W - 1, y + j, INK);
  }
  r.seti(x + 1, y + 1, INK);
  r.seti(x + 3, y + 1, INK);
  r.seti(x + 2, y + 2, INK);
};

/** How many letters a rectangle holds, a pixel apart. */
export const letterRoom = (rect: Rect): number => Math.floor((rect.w + 1) / (ENV_W + 1)) * Math.floor((rect.h + 1) / (ENV_H + 1));

/**
 * Draws up to as many letters as fit, from the bottom up. Where even one does
 * not fit, each unread conversation is a dot, up to the rectangle's size.
 * Returns how many marks it drew.
 */
export const drawLetters = (r: Raster, rect: Rect, unread: number): number => {
  for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) r.seti(x, y, PAPER);
  const n = Math.max(0, Math.floor(unread));
  const cols = Math.floor((rect.w + 1) / (ENV_W + 1));
  const rows = Math.floor((rect.h + 1) / (ENV_H + 1));
  if (cols < 1 || rows < 1) {
    const dots = Math.min(n, Math.ceil((rect.w * rect.h) / 2));
    for (let i = 0; i < dots; i++) r.seti(rect.x + ((i * 2) % Math.max(1, rect.w)), rect.y + rect.h - 1 - Math.floor((i * 2) / Math.max(1, rect.w)), INK);
    return dots;
  }
  const shown = Math.min(n, cols * rows);
  for (let i = 0; i < shown; i++) {
    const c = i % cols;
    const row = Math.floor(i / cols);
    envelope(r, rect.x + c * (ENV_W + 1), rect.y + rect.h - ENV_H - row * (ENV_H + 1));
  }
  return shown;
};

/** A closed slot across the middle. */
const slot = (r: Raster, rect: Rect): void => {
  for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) r.seti(x, y, PAPER);
  const y = rect.y + Math.floor(rect.h / 2);
  for (let x = rect.x + 1; x < rect.x + rect.w - 1; x++) r.seti(x, y, INK);
};

class LetterboxRuntime implements SmartRuntime<LetterboxSource> {
  state = 'shut';
  private source: LetterboxSource | null = null;
  private on = true;

  set(source: LetterboxSource | null, on: boolean): void {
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
    const unread = this.source ? linkedNow.unread : null;
    if (unread === null) {
      slot(r, f.rect);
      this.state = 'shut';
      return;
    }
    drawLetters(r, f.rect, unread);
    this.state = unread > 0 ? 'letters' : 'empty';
  }

  stop(): void {
    this.state = 'off';
  }
}

export const letterbox: SmartAdapter<LetterboxSource> = {
  id: 'letterbox',
  label: 'LETTERBOX',
  parse: () => ({ ok: false, why: 'THE LETTERBOX SHOWS YOUR OWN INBOX. LINK GMAIL ON THE ME PAGE, THEN CHOOSE YOUR INBOX BELOW.' }),
  restore: (raw) => ((raw as { feed?: unknown })?.feed === 'inbox' ? INBOX : null),
  describe: () => 'YOUR INBOX',
  test: async () => true,
  sheet: {
    title: (name) => `What the ${name.toLowerCase()} holds`,
    placeholder: 'Your inbox',
    hint: 'It holds a letter for each unread conversation in your Gmail inbox. It never reads a message, a subject or a sender. Link Gmail on the ME page.',
    builtin: [{ label: 'Your inbox', source: INBOX }],
    failed: 'NO INBOX IS LINKED. LINK GMAIL ON THE ME PAGE.',
  },
  // What it shows comes from the site's own server (/api/signals), which the tank page asks.
  csp: { 'connect-src': ["'self'"] },
  closed: 'THE LETTERBOX CANNOT REACH YOUR INBOX HERE.',
  create: () => new LetterboxRuntime(),
};
