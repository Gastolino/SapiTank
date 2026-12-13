/**
 * What the owner's linked sources say, brought into the tank on the site. Every
 * few minutes while the tank is in view, the page asks the server for what the
 * linked web services say (Spotify plays, the Gmail inbox's unread count, the
 * Google Calendar's busy blocks) and, inside the iPhone app, asks the phone for
 * what it reads (Apple Health's steps and daylight, music other apps played,
 * the phone's calendar). Plays, steps, daylight and music go to the world's
 * enrichment channels through feeds.ts, which counts each once; the calendar
 * and the inbox go to the notice board and the letterbox, and are never saved.
 */
import { reportPlays, reportTotal } from '../world/feeds';
import type { WorldState } from '../world/types';
import { setLinked } from '../smart/linked';
import { localDay, localDayBounds, native } from './native';
import type { Busy } from './native';
import { hungryAt, hungryNotice } from './notices';

/** How often the page asks while the tank is in view. */
export const SIGNALS_EVERY_MS = 5 * 60_000;

interface Signals {
  spotify: { plays: { at: number; ms: number }[] } | null;
  gmail: { unread: number } | null;
  calendar: { busy: Busy[] } | null;
  device: string[];
}

export interface SignalDeps {
  world: () => WorldState;
  fetch: typeof fetch;
  now: () => number;
  hidden: () => boolean;
}

/** Merges two lists of busy blocks into one, in order, overlaps joined. */
export const mergeBusy = (a: Busy[], b: Busy[]): Busy[] => {
  const all = [...a, ...b].filter((k) => k.end > k.start).sort((x, y) => x.start - y.start);
  const out: Busy[] = [];
  for (const k of all) {
    const last = out[out.length - 1];
    if (last && k.start <= last.end) last.end = Math.max(last.end, k.end);
    else out.push({ ...k });
  }
  return out;
};

/** One round: asks the server and the phone, and hands on what they said. Returns the phone's sources that are on. */
export const readSignals = async (d: SignalDeps): Promise<string[]> => {
  const { from, to } = localDayBounds(new Date(d.now()));
  const res = await d.fetch(`/api/signals?from=${from}&to=${to}`, { credentials: 'same-origin' });
  if (!res.ok) return [];
  const j = (await res.json()) as Signals;
  const w = d.world();
  if (j.spotify) reportPlays(w, j.spotify.plays, d.now());
  let busy: Busy[] | null = j.calendar?.busy ?? null;
  if (native.available) {
    const on = new Set(j.device);
    const day = localDay(new Date(d.now()));
    if (on.has('steps') || on.has('outdoors')) {
      const h = await native.call('health.today', {}).catch(() => null);
      if (h && on.has('steps') && h.steps !== null) reportTotal(w, 'health.steps', h.day || day, h.steps);
      if (h && on.has('outdoors') && h.daylightMinutes !== null) reportTotal(w, 'health.daylight', h.day || day, h.daylightMinutes);
    }
    // Spotify's own plays already count; music the phone played would count them twice.
    if (on.has('phone-music') && !j.spotify) {
      const m = await native.call('music.today', {}).catch(() => null);
      if (m) reportTotal(w, 'device.music', m.day || day, m.minutes);
    }
    if (on.has('phone-calendar')) {
      const c = await native.call('calendar.busy', { from, to }).catch(() => null);
      if (c) busy = mergeBusy(busy ?? [], c.busy);
    }
  }
  setLinked({ busy, dayFrom: from, dayTo: to, unread: j.gmail?.unread ?? null });
  return j.device;
};

/** Starts asking: now, every few minutes while in view, and whenever the tank comes back into view. */
export const startSignals = (d: SignalDeps): void => {
  let busy = false;
  /** Whether the owner switched on the notice for a hungry fish, as the last round said. */
  let notices = false;
  let last = -Infinity;
  const tick = async (force = false) => {
    if (busy || d.hidden() || (!force && d.now() - last < SIGNALS_EVERY_MS)) return;
    busy = true;
    last = d.now();
    try {
      notices = (await readSignals(d)).includes('notices');
    } catch {
      // A round that failed is tried again at the next.
    } finally {
      busy = false;
    }
  };
  void tick(true);
  setInterval(() => void tick(), 30_000);
  document.addEventListener('visibilitychange', () => {
    if (!d.hidden()) void tick(true);
    else if (native.available) {
      // Leaving the tank: the phone says when the fish will look hungry, unless it is back first.
      // With the notice switched off, an empty list takes back one scheduled before.
      const at = notices ? hungryAt(d.world()) : null;
      const realAt = at === null ? null : d.now() + (at - d.world().simTime);
      void native.call('notify.schedule', { items: realAt === null ? [] : [hungryNotice(d.world(), realAt)] }).catch(() => undefined);
    }
  });
};
