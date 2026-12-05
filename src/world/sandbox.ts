/**
 * The sandbox: a tank whose fish is already grown and whose mind is awake, for
 * trying what it is like to offer it things. It is raised by the simulation
 * itself, under the developer's auto care with the owner present by day, so it
 * is an adult the ordinary rules made, with a history, not one assembled by hand.
 */
import { advance, createWorld, nameFish, wishesOpen } from './world';
import type { WorldState } from './types';

declare const __SANDBOX__: boolean;

/** Whether this build is the sandbox. */
export const SANDBOX = typeof __SANDBOX__ !== 'undefined' && __SANDBOX__ === true;

/** Days the sandbox fish may take to grow up, at most. */
const MAX_DAYS = 40;
/** Days it lives on once it is an adult with its wishes open, so it has settled. */
const SETTLE_DAYS = 3;
const DAY_MS = 86_400_000;

/** Raises a fish from an egg laid at startMs until it is a settled adult whose mind has woken. */
const raise = (seed: number, startMs: number, tzOffsetMin: number, name: string): { s: WorldState; days: number } => {
  const s = createWorld(seed, startMs, tzOffsetMin);
  s.debug.autoCare = { feed: true, waterChangeEveryDays: 7 };
  if (s.egg) s.egg.progress = 1;
  advance(s, 60, { ownerPresent: true });
  if (s.fish) nameFish(s, name);
  let days = 0;
  let settled = 0;
  while (days < MAX_DAYS && settled < SETTLE_DAYS) {
    for (let h = 0; h < 24; h++) advance(s, 3600, { ownerPresent: (h + 8) % 24 < 14 });
    days++;
    if (s.fish?.stage === 'adult' && wishesOpen(s)) settled++;
  }
  s.debug.autoCare = null;
  return { s, days };
};

/**
 * A grown fish in its tank, its clock ending at nowMs. The fish is raised once
 * to learn how many days it needs, then again from an egg laid that many days
 * ago at the same hour, so its life ends now and its days fall on the same hours.
 */
export const sandboxWorld = (seed: number, nowMs: number, tzOffsetMin: number, name = 'Nori'): WorldState => {
  const { days } = raise(seed, nowMs - MAX_DAYS * DAY_MS, tzOffsetMin, name);
  const { s } = raise(seed, nowMs - days * DAY_MS, tzOffsetMin, name);
  s.pearls = Math.max(s.pearls, 150);
  return s;
};
