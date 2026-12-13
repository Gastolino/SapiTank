/**
 * The notifications the iPhone app shows while the tank is closed. The app
 * keeps no server push: when the tank goes to the background, the page runs a
 * copy of the world forward, as the catch-up will when the owner returns, and
 * asks the app to say so at the hour the fish will look hungry. Coming back
 * replaces the notice with a new one.
 */
import { hungerOf } from '../world/biology';
import { advance } from '../world/world';
import type { WorldState } from '../world/types';

/** The hunger at which the tank says the fish looks hungry (main.ts's arrival notice). */
export const HUNGRY = 0.6;
/** How far ahead the copy runs, and in what steps. */
const LOOK_AHEAD_S = 36 * 3600;
const STEP_S = 15 * 60;

/**
 * When the fish will first look hungry with nobody there, in milliseconds of
 * the world's clock, or null when it already does, has no living fish, or
 * will not within a day and a half. The real world is never touched.
 */
export const hungryAt = (world: WorldState): number | null => {
  const fish = world.fish;
  if (!fish?.alive || hungerOf(fish, world.ledger) > HUNGRY) return null;
  const copy = structuredClone(world);
  for (let t = STEP_S; t <= LOOK_AHEAD_S; t += STEP_S) {
    advance(copy, STEP_S, { ownerPresent: false });
    const f = copy.fish;
    if (!f?.alive) return null;
    if (hungerOf(f, copy.ledger) > HUNGRY) return copy.simTime;
  }
  return null;
};

/** The notice for a hungry fish, in the tank's words but not its capitals. */
export const hungryNotice = (world: WorldState, at: number): { id: string; at: number; title: string; body: string } => {
  const name = world.fish?.name ? world.fish.name.charAt(0).toUpperCase() + world.fish.name.slice(1).toLowerCase() : 'Your fish';
  return { id: 'hungry', at, title: `${name} looks hungry`, body: 'Come and drop a pinch of food in the tank.' };
};
