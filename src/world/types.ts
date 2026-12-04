import type { RngState } from '../util/rng';
import type { Channel, Stage } from './constants';

/** Personality traits, each in [0, 1]. */
export interface Traits {
  boldness: number;
  activity: number;
  curiosity: number;
  sociability: number;
  playfulness: number;
  greed: number;
  /** Preferred depth: 0 near the surface, 1 near the gravel. */
  depth: number;
}

export interface Genes {
  seed: number;
  traits: Traits;
  generation: number;
  /** Name of the parent, if this egg came from a fish that died. */
  parentName: string | null;
}

export interface EggState {
  genes: Genes;
  /** Hatching progress in [0, 1]. */
  progress: number;
  /** Horizontal position as a fraction of the tank's width. */
  fx: number;
  laidAt: number;
}

export interface Illness {
  /** White spot, which follows stress. */
  ich: number;
  /** Fin rot, which follows dirty water. */
  finrot: number;
  /** Swim bladder trouble, which follows overfeeding. */
  swimBladder: number;
}

/** Accumulated share of care during the juvenile stage, which decides the adult form. */
export type CareProfile = Record<Channel | 'comfort' | 'neglect', number>;

export interface AdultForm {
  eyeScale: number;
  finScale: number;
  tailScale: number;
  barbels: number;
  blotches: number;
  scars: number;
}

export interface FishState {
  name: string;
  genes: Genes;
  traits: Traits;
  bornAt: number;
  growth: number;
  mind: number;
  /** Food in the stomach, in food units. */
  stomach: number;
  /** Food digested over the last day, as an exponential sum with a one-day time constant. */
  digestedRolling: number;
  /** The fish's need over the same window, so that a growing fish is compared with its recent size. */
  needRolling: number;
  health: number;
  stress: number;
  acuteStress: number;
  bond: number;
  illness: Illness;
  care: CareProfile;
  form: AdultForm | null;
  alive: boolean;
  diedAt: number | null;
  stage: Stage;
  /** Horizontal position the client last reported, used to place an egg after death. */
  lastFx: number;
}

export interface Pellet {
  id: number;
  fx: number;
  /** Depth as a fraction of the water column: 0 at the surface, 1 on the gravel. */
  fy: number;
  vy: number;
  value: number;
  floatUntil: number;
  settledAt: number | null;
}

export type PlantSpecies = 'stem' | 'sword' | 'carpet';

export interface Plant {
  id: number;
  species: PlantSpecies;
  fx: number;
  seed: number;
  growth: number;
  health: number;
  front: boolean;
}

export interface Snail {
  id: number;
  /** Position along the path: left wall down [0, 0.25], gravel [0.25, 0.75], right wall up [0.75, 1]. */
  p: number;
  dir: 1 | -1;
  size: number;
  food: number;
  starving: number;
  pauseUntil: number;
}

export interface Decor {
  id: number;
  kind: 'rock';
  fx: number;
  seed: number;
  scale: number;
}

export interface Water {
  ammonia: number;
  nitrite: number;
  nitrate: number;
  /** Ammonia-oxidising bacteria in the filter. */
  aob: number;
  /** Nitrite-oxidising bacteria in the filter. */
  nob: number;
  /** Rotting solids, in food units. */
  detritus: number;
  /** Algae cover in [0, 1]. */
  algae: number;
  temperature: number;
}

export interface Ledger {
  /** Hourly buckets for each enrichment channel; the sum is the last 24 hours. */
  buckets: Record<Channel, number[]>;
  bucketHour: number;
  /** Feeding times by hour of day, decaying over about a week. */
  feedHours: number[];
  /** Where the owner usually drops food, as a fraction of the width. */
  feedFx: number;
  dayIndex: number;
  pearlMealsToday: number;
  gamesToday: number;
  lastWaterReward: number;
  lastMealReward: number;
  lastAutoFeedSlot: number;
  lastAutoWaterDay: number;
  /** Food dropped into the tank, eaten by the fish, and left to rot, in food units since the tank began. */
  foodDropped: number;
  foodEaten: number;
  foodRotted: number;
}

/** Something the owner did to care for the tank. */
export type CareKind = 'feed' | 'water' | 'vacuum' | 'wipe' | 'trim' | 'game' | 'buy' | 'name';

export interface CareEntry {
  t: number;
  kind: CareKind;
  /** Food units for feeding, the score for a game, the item for a purchase. */
  amount?: number;
  detail?: string;
}

/** An hourly reading of the tank, kept for trends. Fish fields are null while there is no living fish. */
export interface Sample {
  t: number;
  ammonia: number;
  nitrite: number;
  nitrate: number;
  algae: number;
  detritus: number;
  foodDropped: number;
  foodEaten: number;
  foodRotted: number;
  growth: number | null;
  health: number | null;
  stress: number | null;
  nutrition: number | null;
  hunger: number | null;
  bond: number | null;
  enrichment: number | null;
  comfort: number;
}

export interface WorldEvent {
  seq: number;
  t: number;
  type: 'hatch' | 'stage' | 'death' | 'egg' | 'ill' | 'pearls' | 'care' | 'plant' | 'snail' | 'info';
  text: string;
}

export interface AutoCare {
  feed: boolean;
  waterChangeEveryDays: number;
}

export interface WorldState {
  version: 1;
  seed: number;
  rng: RngState;
  simTime: number;
  tzOffsetMin: number;
  tankTier: number;
  water: Water;
  fish: FishState | null;
  egg: EggState | null;
  plants: Plant[];
  snails: Snail[];
  decor: Decor[];
  pellets: Pellet[];
  pearls: number;
  nextId: number;
  ledger: Ledger;
  owner: { lastPresentAt: number; lastVisitDay: number };
  events: WorldEvent[];
  eventSeq: number;
  generation: number;
  warnings: { ammonia: boolean; nitrite: boolean; nitrate: boolean; algae: boolean };
  /** The owner's most recent care actions, newest last. */
  careLog: CareEntry[];
  /** Hourly readings, newest last, covering the last three days. */
  history: Sample[];
  /** Hour index of the last sample. */
  historyHour: number;
  debug: { enrichmentOverride: number | null; autoCare: AutoCare | null };
}

export interface StepContext {
  ownerPresent: boolean;
}
