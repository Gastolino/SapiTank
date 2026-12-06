/**
 * Tunable numbers for the world simulation. The design record
 * (docs/DESIGN.md, "Growth") explains where the growth numbers come from.
 */

export const HOUR_S = 3600;
export const DAY_S = 86400;
export const MS = 1000;

export interface TankTier {
  name: string;
  /** Length in pixels of the tank's shorter side. */
  short: number;
  /** Water volume in litres; concentrations scale inversely with it. */
  volume: number;
  price: number;
  maxPlants: number;
  maxSnails: number;
}

export const TANK_TIERS: readonly TankTier[] = [
  { name: 'NANO', short: 150, volume: 40, price: 0, maxPlants: 12, maxSnails: 6 },
  { name: 'STANDARD', short: 180, volume: 70, price: 30, maxPlants: 16, maxSnails: 8 },
  { name: 'LARGE', short: 240, volume: 120, price: 60, maxPlants: 22, maxSnails: 10 },
  { name: 'GRAND', short: 320, volume: 220, price: 120, maxPlants: 30, maxSnails: 14 },
];

export type Stage = 'fry' | 'juvenile' | 'adult' | 'behemoth';
export const STAGES: readonly Stage[] = ['fry', 'juvenile', 'adult', 'behemoth'];
/** Growth points at which each stage begins. */
export const STAGE_START: Record<Stage, number> = { fry: 0, juvenile: 6, adult: 16, behemoth: 40 };

/** The egg hatches five minutes after the tank begins. */
export const EGG_HOURS = 5 / 60;
/**
 * Growth slows exponentially with size: a newly hatched fish grows GROWTH_PACE
 * points a day at its best, and every GROWTH_SLOWING points it gains divide that
 * by e. A well-kept fish is a juvenile within half a day, an adult in about
 * three days, and a behemoth after about half a year.
 */
export const GROWTH_PACE = 24;
export const GROWTH_SLOWING = 6;
export const CORPSE_MINUTES = 10;
export const LIGHT_ON_HOUR = 8;
export const LIGHT_OFF_HOUR = 20;

/**
 * Enrichment channels. Each gives weight * (1 - exp(-amount / k)), where k is
 * chosen so that the amount in the design table yields 80 per cent of the
 * weight. Comfort of the tank is a seventh channel computed from the tank's
 * state with weight 0.20. The weights sum to 1.2 against a cap of 0.8.
 */
export type Channel = 'presence' | 'teach' | 'kind' | 'steps' | 'play' | 'outdoors' | 'music';
export const CHANNELS: Record<Channel, { weight: number; k: number; label: string }> = {
  presence: { weight: 0.2, k: 16 / Math.log(5), label: 'TIME TOGETHER' },
  teach: { weight: 0.2, k: 2 / Math.log(5), label: 'TEACHING' },
  kind: { weight: 0.15, k: 3 / Math.log(5), label: 'KIND WORDS' },
  steps: { weight: 0.15, k: 8000 / Math.log(5), label: 'STEPS' },
  play: { weight: 0.1, k: 2 / Math.log(5), label: 'JOKES AND PLAY' },
  outdoors: { weight: 0.1, k: 40 / Math.log(5), label: 'OUTDOORS' },
  music: { weight: 0.1, k: 48 / Math.log(5), label: 'MUSIC' },
};
export const CHANNEL_KEYS = Object.keys(CHANNELS) as Channel[];
export const COMFORT_WEIGHT = 0.2;
export const ENRICHMENT_CAP = 0.8;

/** Bottle complexity, gated by the body's stage. */
export const MIND_STAGES = ['SILENT', 'MARKS', 'WORDS', 'SENTENCES', 'LETTERS'] as const;
export const MIND_THRESHOLDS = [0, 3, 8, 16, 28];
export const MIND_CAP_BY_STAGE: Record<Stage, number> = { fry: 0, juvenile: 2, adult: 3, behemoth: 4 };

export type ShopId =
  | 'seed-stem'
  | 'seed-sword'
  | 'seed-carpet'
  | 'rock'
  | 'medicine'
  | 'snail'
  | 'tank';

export interface ShopItem {
  id: ShopId;
  label: string;
  price: number;
  /** Items that need a tap in the tank to choose where they go. */
  place: boolean;
}

export const SHOP_ITEMS: readonly ShopItem[] = [
  { id: 'seed-stem', label: 'STEM PLANT', price: 4, place: true },
  { id: 'seed-sword', label: 'SWORD PLANT', price: 5, place: true },
  { id: 'seed-carpet', label: 'CARPET GRASS', price: 3, place: true },
  { id: 'rock', label: 'ROCK', price: 6, place: true },
  { id: 'snail', label: 'SNAIL', price: 3, place: false },
  { id: 'medicine', label: 'MEDICINE', price: 6, place: false },
  { id: 'tank', label: 'BIGGER TANK', price: 0, place: false },
];
