/**
 * The smart kinds, each one adapter. Adding a kind means writing its adapter,
 * listing it here, and adding its id and words in ids.ts, which is the list
 * Claude may choose from.
 */
import type { SmartId } from './ids';
import { board } from './board';
import { frame } from './frame';
import { letterbox } from './letterbox';
import { radio } from './radio';
import { screen } from './screen';
import type { SmartAdapter } from './types';

export const SMART: Record<SmartId, SmartAdapter> = {
  radio: radio as SmartAdapter,
  screen: screen as SmartAdapter,
  frame: frame as SmartAdapter,
  board: board as SmartAdapter,
  letterbox: letterbox as SmartAdapter,
};

/** The adapter for a kind, or null for a kind this build does not know (kept in the save for a later build). */
export const adapterOf = (kind: unknown): SmartAdapter | null => (typeof kind === 'string' && kind in SMART ? SMART[kind as SmartId] : null);

/**
 * What a site's Content-Security-Policy must allow for every smart kind, by
 * directive, and nothing broader. The site sets no policy today; whoever adds
 * one adds these.
 */
export const cspNeeds = (): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  for (const a of Object.values(SMART))
    for (const [dir, srcs] of Object.entries(a.csp)) out[dir] = [...new Set([...(out[dir] ?? []), ...(srcs ?? [])])].sort();
  return out;
};
