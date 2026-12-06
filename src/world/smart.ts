/**
 * What the world keeps of smart things: the source the owner gave each one
 * (already parsed and checked by its kind's adapter), whether it is switched
 * off, and the minutes of music a radio played toward the music channel.
 */
import type { SmartState } from '../smart/ids';
import type { WishItem, WorldState } from './types';
import { addToChannel, logCare } from './world';

/**
 * Minutes of music count toward the music channel at this share until Claude
 * judges the fish's taste (see the design record): the fish neither loves nor
 * minds what plays, so half of each minute counts.
 */
export const MUSIC_TASTE_UNJUDGED = 0.5;

/** The smart state of a wished thing, if it is smart. */
export const smartOf = (s: WorldState, wishId: number): { item: WishItem; smart: SmartState } | null => {
  const item = s.wishes.find((w) => w.id === wishId);
  const smart = item?.smart;
  return item && smart && typeof smart === 'object' && typeof smart.kind === 'string' ? { item, smart } : null;
};

/** Gives a smart thing a source and switches it on. The source has been parsed and checked by its kind's adapter. */
export const tuneSmart = (s: WorldState, wishId: number, source: unknown): boolean => {
  const it = smartOf(s, wishId);
  if (!it) return false;
  it.item.smart = { kind: it.smart.kind, source };
  logCare(s, 'wish', undefined, `TUNED THE ${it.item.name}`);
  return true;
};

/** Switches a smart thing on or off; it keeps its source. */
export const switchSmart = (s: WorldState, wishId: number, on: boolean): boolean => {
  const it = smartOf(s, wishId);
  if (!it) return false;
  const { off: _off, ...rest } = it.smart;
  it.item.smart = on ? rest : { ...rest, off: true };
  logCare(s, 'wish', undefined, `${on ? 'SWITCHED ON' : 'SWITCHED OFF'} THE ${it.item.name}`);
  return true;
};

/** Real seconds of music played while the page was in view, counted toward the music channel at the neutral share. */
export const recordListening = (s: WorldState, seconds: number): void => {
  if (seconds > 0 && s.fish?.alive) addToChannel(s, 'music', (seconds / 60) * MUSIC_TASTE_UNJUDGED);
};
