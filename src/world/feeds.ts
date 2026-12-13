/**
 * What the owner's linked sources give the fish: steps and time in daylight
 * from Apple Health on the iPhone, minutes of music from a linked Spotify
 * account, and minutes of music the iPhone played while the tank was open.
 * Each reaches the enrichment channel the design record gives it (steps,
 * outdoors, music), in the current hour's bucket, like every other channel.
 *
 * Sources report what they know again and again: Apple Health gives the day's
 * total so far, Spotify the last plays. The world keeps a cursor for each, in
 * the save, so a total or a play counts once however often it is reported,
 * across reloads, tabs and devices. Every amount is bounded, so a wrong or
 * tampered report cannot give more than a full day's worth, and the channel's
 * curve of diminishing returns bounds what a full day gives in any case.
 */
import type { Channel } from './constants';
import type { WorldState } from './types';
import { MUSIC_TASTE_UNJUDGED } from './smart';
import { addToChannel } from './world';

/** Sources that report a running total for the owner's day. */
export const TOTAL_FEEDS = {
  /** Apple Health's step count for the day. */
  'health.steps': { channel: 'steps', max: 100_000, share: 1 },
  /** Apple Health's time in daylight for the day, in minutes (recorded by an Apple Watch). */
  'health.daylight': { channel: 'outdoors', max: 24 * 60, share: 1 },
  /** Minutes the iPhone played music from another app while the tank was open. */
  'device.music': { channel: 'music', max: 24 * 60, share: MUSIC_TASTE_UNJUDGED },
} as const satisfies Record<string, { channel: Channel; max: number; share: number }>;

export type TotalFeed = keyof typeof TOTAL_FEEDS;

/** The cursors, kept in the save. */
export interface FeedState {
  /** For each total source, the day it last reported (YYYY-MM-DD, the owner's own) and the total already counted. */
  totals: Partial<Record<TotalFeed, { day: string; total: number }>>;
  /** When the latest Spotify play already counted began, in milliseconds since 1970. */
  playsUpTo?: number;
}

/** One play from Spotify's recently played list: when it began and how long the track is. */
export interface Play {
  at: number;
  ms: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The longest one play counts for, so a very long track or a wrong length cannot fill the channel alone. */
const PLAY_MAX_MS = 60 * 60_000;
/** Plays older than this, when Spotify is first linked, are not counted: the channel reads only the last day. */
const PLAYS_LOOKBACK_MS = 24 * 3_600_000;

const feedsOf = (s: WorldState): FeedState => (s.feeds ??= { totals: {} });

/** Credits a channel only while a fish is alive to take it, as the radio does. */
const credit = (s: WorldState, ch: Channel, amount: number): void => {
  if (amount > 0 && s.fish?.alive) addToChannel(s, ch, amount);
};

/**
 * Takes a source's running total for the owner's day and counts what is new
 * since the last report: the rise on the same day, or the whole total on a
 * later day. A report from an earlier day, or a total that fell, counts
 * nothing. Returns the amount credited, before the source's share.
 */
export const reportTotal = (s: WorldState, feed: TotalFeed, day: string, total: number): number => {
  const spec = TOTAL_FEEDS[feed];
  if (!spec || !DAY.test(day) || !Number.isFinite(total)) return 0;
  const t = Math.min(spec.max, Math.max(0, total));
  const f = feedsOf(s);
  const prev = f.totals[feed];
  let fresh: number;
  if (!prev || day > prev.day) fresh = t;
  else if (day === prev.day) fresh = Math.max(0, t - prev.total);
  else return 0;
  f.totals[feed] = { day, total: prev && day === prev.day ? Math.max(prev.total, t) : t };
  credit(s, spec.channel, fresh * spec.share);
  return fresh;
};

/**
 * Takes Spotify's recently played list and counts each play that began after
 * the last one counted, for its track's length, at the music channel's neutral
 * share. On the first report only the last day's plays count. Returns the
 * minutes credited, before the share.
 */
export const reportPlays = (s: WorldState, plays: Play[], nowMs: number): number => {
  const f = feedsOf(s);
  const from = f.playsUpTo ?? nowMs - PLAYS_LOOKBACK_MS;
  let latest = f.playsUpTo ?? -Infinity;
  let minutes = 0;
  for (const p of plays) {
    if (!Number.isFinite(p?.at) || !Number.isFinite(p?.ms)) continue;
    // A play that claims to begin in the future is not counted, and does not move the cursor.
    if (p.at <= from || p.at > nowMs) continue;
    minutes += Math.min(PLAY_MAX_MS, Math.max(0, p.ms)) / 60_000;
    latest = Math.max(latest, p.at);
  }
  if (latest > (f.playsUpTo ?? -Infinity)) f.playsUpTo = latest;
  credit(s, 'music', minutes * MUSIC_TASTE_UNJUDGED);
  return minutes;
};

/** Keeps only well-formed cursors from a save; a tank from before linked sources gains none. */
export const migrateFeeds = (s: WorldState): void => {
  const raw = s.feeds as unknown;
  if (raw === undefined) return;
  const out: FeedState = { totals: {} };
  const r = raw as { totals?: Record<string, { day?: unknown; total?: unknown }>; playsUpTo?: unknown };
  for (const k of Object.keys(TOTAL_FEEDS) as TotalFeed[]) {
    const v = r?.totals?.[k];
    if (v && typeof v.day === 'string' && DAY.test(v.day) && typeof v.total === 'number' && Number.isFinite(v.total))
      out.totals[k] = { day: v.day, total: Math.min(TOTAL_FEEDS[k].max, Math.max(0, v.total)) };
  }
  if (typeof r?.playsUpTo === 'number' && Number.isFinite(r.playsUpTo)) out.playsUpTo = r.playsUpTo;
  s.feeds = out;
};
