/**
 * Coral in the world: which wished things are coral, how far one has grown,
 * where it stands and how much floor it takes. A coral keeps only its type and
 * the day it was planted; the tank grows its look from the thing's id (see
 * art/coral.ts), and its stage is read from the tank clock, so it grows while
 * the owner is away as everything else does, and the same in every build.
 */
import { CORAL_LAST_STAGE, CORAL_SPEC, isCoralType } from '../art/coral';
import type { CoralType } from '../art/coral';
import { clamp, clamp01 } from '../util/math';
import type { Decor, Layer, WishCoral, WishItem, WorldState } from './types';

/** A coral grows a stage every this many days after it is planted, full grown in three weeks. */
export const CORAL_STAGE_DAYS = 3;
const DAY_MS = 86_400_000;

/** The type of coral a wished thing is, or null: not a coral, or one of a type this build does not know. */
export const coralTypeOf = (item: { coral?: WishCoral } | null | undefined): CoralType | null =>
  item?.coral?.v === 1 && isCoralType(item.coral.type) ? item.coral.type : null;

/** The stage a coral has reached at a time: one every CORAL_STAGE_DAYS from when it was planted, or else from when the fish took it. */
export const coralStageAt = (item: Pick<WishItem, 't' | 'coral'>, now: number): number => {
  const since = item.coral?.planted ?? item.t;
  return clamp(Math.floor((now - since) / (CORAL_STAGE_DAYS * DAY_MS)), 0, CORAL_LAST_STAGE);
};

/** A coral's stage, as its decoration carries it: its scale, a share of the way to full grown. */
export const decorStage = (d: Pick<Decor, 'scale'>): number => Math.round(clamp01(Number.isFinite(d.scale) ? d.scale : 1) * CORAL_LAST_STAGE);

/** The coral a decoration shows, with its type, or null. */
export const coralOf = (s: Pick<WorldState, 'wishes'>, d: Decor): { item: WishItem; type: CoralType } | null => {
  if (d.kind !== 'wish') return null;
  const item = s.wishes.find((w) => w.id === d.wishId);
  const type = coralTypeOf(item);
  return item && type ? { item, type } : null;
};

/** Whether a coral stands in the tank, which a want of one waits for. */
export const coralStands = (s: Pick<WorldState, 'decor' | 'wishes'>): boolean => s.decor.some((d) => coralOf(s, d) !== null);

/** Whether a wished thing stands at the back wherever it is placed: a coral of a tall type does, as a home does. */
export const coralAtBack = (item: { coral?: WishCoral } | null | undefined): boolean => {
  const t = coralTypeOf(item);
  return !!t && CORAL_SPEC[t].back;
};

/** Brings each coral in the tank to its stage now, which its decoration carries for the tank to draw. */
export const stepCorals = (s: WorldState): void => {
  for (const d of s.decor) {
    const c = coralOf(s, d);
    if (c) d.scale = coralStageAt(c.item, s.simTime) / CORAL_LAST_STAGE;
  }
};

/** Notes when a coral is first planted in the tank; it grows from then on, also while it waits in the shop. */
export const plantCoral = (s: WorldState, item: WishItem): void => {
  if (item.coral && coralTypeOf(item) && item.coral.planted === undefined) item.coral.planted = s.simTime;
};

/** The share of a layer's floor the feet of all corals may take, so a third of the sand stays open. */
export const CORAL_FLOOR = 2 / 3;

/** The share of a layer's floor the corals standing in it take with their feet, full grown, leaving one decoration out. */
export const coralFloor = (s: Pick<WorldState, 'decor' | 'wishes'>, layer: Layer, except?: number): number =>
  s.decor.reduce((a, d) => {
    if (d.id === except || (d.z > 0.5 ? 1 : 0) !== layer) return a;
    const c = coralOf(s, d);
    return a + (c ? CORAL_SPEC[c.type].foot : 0);
  }, 0);

/** Whether a coral of this type has room on a layer's floor beside the corals there. */
export const coralFits = (s: Pick<WorldState, 'decor' | 'wishes'>, type: CoralType, layer: Layer): boolean => coralFloor(s, layer) + CORAL_SPEC[type].foot <= CORAL_FLOOR + 1e-9;

/** What the owner is told when a coral will not fit. */
export const NO_FLOOR = 'THE FLOOR THERE HAS NO ROOM FOR ANOTHER CORAL. TAKE ONE OUT FIRST.';
