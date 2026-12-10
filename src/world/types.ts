import type { Companion, CompanionSpec, LiveKind } from './companions';
import type { ModSpec } from './mods';
import type { RngState } from '../util/rng';
import type { Channel, Stage } from './constants';
import type { WishSound } from '../audio/presets';
import type { Drawing } from '../art/shapes';
import type { SmartState } from '../smart/ids';
import type { Genome } from './genome';
import type { Bottle } from './bottle';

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
  /** The body and fins the egg carries; without it, the seed gives them (see genome.ts). */
  genome?: Genome;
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

/**
 * How practised the fish is, each level 0 to 1: speed and agility from games, stamina from
 * its own bursts of energy. Levels fade without practice (see abilities.ts). Never shown to
 * the owner as numbers; they show in how the fish moves.
 */
export interface Abilities {
  speed: number;
  stamina: number;
  agility: number;
}

/** What the fish has taken to doing, counted; the developer report shows them. */
export interface Habits {
  /** Snails it has nudged with its snout. */
  nudges: number;
  /** Times it rode the bubble stream from the air stone to the surface; each makes the next more likely. */
  rides: number;
  /** Specks of gravel it carried to a mound. */
  specks: number;
  /** Times it leapt out of the water, and when it last did, by the tank clock. */
  leaps: number;
  lastLeapAt?: number;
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
  /** When the fish entered each stage, by the tank clock. */
  stageLog: { stage: Stage; t: number }[];
  /** Days the egg took to hatch. */
  eggDays: number;
  /** Whether the fish looks unwell now, so the warning fires once per spell of illness. */
  unwell: boolean;
  /** How torn its fins are from fin rot, 0 to 1; they mend over about a week once it clears. Absent until fin rot first touches it. */
  torn?: number;
  /** What it has practised; older saves gain it, at nothing, when they load. */
  abilities: Abilities;
  /** What it has taken to doing; older saves gain it, at nothing, when they load. */
  habits: Habits;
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
  /** The wished food this pellet is, by wish id, drawn with its sprite; absent for flakes. */
  look?: number;
  /** Live food: how it moves (see world/companions.ts), and when it was dropped. */
  live?: LiveKind;
  born?: number;
}

export type PlantSpecies = 'stem' | 'sword' | 'carpet';

export interface Plant {
  id: number;
  species: PlantSpecies;
  fx: number;
  seed: number;
  growth: number;
  health: number;
  /** Drawn in front of the fish. */
  front: boolean;
  /** Layer: 0 the front of the tank, 1 the shaded layer behind it. */
  z: number;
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
  /** Depth from the front glass (0) to the back layer (1); a snail moves between them to pass another. */
  z: number;
  zTarget: number;
  /** Until then, by the tank clock, the snail is pulled into its shell after a fish nudged it, and does not move. */
  retractedUntil?: number;
}

/** A little hump of gravel the fish has built by carrying specks to a favourite spot. */
export interface Mound {
  /** Where across the tank, as a fraction of the width of its layer. */
  fx: number;
  /** Layer: 0 the front of the tank, 1 the shaded layer behind it. */
  z: number;
  /** 0 a few specks, 1 as big as a mound gets. */
  size: number;
}

export type DecorKind = 'rock' | 'cave' | 'wish';

export interface Decor {
  id: number;
  /** A rock, a rock with a hole the fish can enter, or a thing the fish wished for. */
  kind: DecorKind;
  fx: number;
  seed: number;
  scale: number;
  /** Layer: 0 the front of the tank, 1 the shaded layer behind it. */
  z: number;
  /** The wished item this decoration shows, for kind 'wish'. */
  wishId?: number;
  /** Height above the floor as a fraction of the water, for things hung on the back glass; 0 on the gravel. */
  lift?: number;
  /** How large the owner made it, as a factor on its own size; 1 when never changed. */
  size?: number;
  /** When a wished thing that feeds last let out a crumb, by the tank's clock (see world/mods.ts). */
  modFedAt?: number;
  /** How far the owner turned it, in radians, positive clockwise on the screen; 0 when never turned. */
  angle?: number;
}

/** A decoration or a plant the owner took out of the tank, kept to be placed again for free. */
export interface StoredItem {
  kind: DecorKind | 'plant';
  seed: number;
  scale: number;
  wishId?: number;
  /** Height on the back glass, for a thing hung there. */
  lift?: number;
  /** The size and turn the owner gave it in the tank, kept for when it is placed again. */
  size?: number;
  angle?: number;
  /** For a plant: its kind, its growth and its health, kept while it waits. */
  species?: PlantSpecies;
  growth?: number;
  health?: number;
}

/** A layer of the tank: 0 the front, 1 the shaded back. */
export type Layer = 0 | 1;
export const layerOf = (z: number): Layer => (z > 0.5 ? 1 : 0);

export type WishKind = 'food' | 'decor' | 'game' | 'thing';

/** Something the fish agreed it wanted; the code draws it from its sprite and bounds its effects. */
export interface WishItem {
  id: number;
  kind: WishKind;
  name: string;
  /**
   * Rows of sprite codes at the kind's size: '#' light, '-' dark, ':' a checker, '+' dots, '.' clear,
   * and 'o' an opening the fish can enter in a home. Things from before drawings were richer hold
   * only '#', '.' and 'o'.
   */
  sprite: string[];
  /**
   * The thing drawn in shapes (see art/shapes.ts), rasterised afresh at each size it is shown,
   * where it has one; its sprite is the same drawing at the kind's size. Things from before
   * drawings in shapes have none.
   */
  drawing?: Drawing;
  /** The library entry the drawing came from, where it came from the tank's own library. */
  art?: string;
  /** A second frame for things that move, such as a screen. */
  frame2?: string[];
  /** What the thing does besides how it looks, where mods are on (see world/mods.ts). */
  mod?: ModSpec;
  /** A small animal that lives in the tank, for a decor that is one, where companions are on (see world/companions.ts). */
  companion?: CompanionSpec;
  /** It has been released into the tank once, so releasing it again is free. */
  released?: boolean;
  /** A food that is alive and moves, and how. */
  live?: LiveKind;
  /** Pearls to buy a decoration or thing; foods and games are free. */
  price: number;
  /** What the owner asked for, in their words, kept for the report. */
  asked: string;
  t: number;
  /** Who judged it: Claude, or the stand-in on a developer's computer. */
  source: 'claude' | 'offline' | 'dev';
  /** What the thing is, for comparing later offers with it whatever their words; never shown. Old saves have none. */
  ident?: string;
  /** When the owner last used it, which keeps it near the front of its page. */
  lastUsed?: number;
  /** The fish had shown it wanted this kind of thing before the owner offered it. */
  wanted?: boolean;
  /** How it sounds in the water: a preset from a fixed list, chosen by the mind and checked by code, or given by code from its name. */
  sound?: WishSound;
  /**
   * A smart thing takes something from the owner's world, as a radio takes a station: its kind, and
   * the source the owner gave it. Null where it was judged not smart; things saved before smart things
   * existed have none until a load gives them one from their name.
   */
  smart?: SmartState | null;
  /**
   * A coral the tank grows by itself from the thing's id (see art/coral.ts): its
   * type, from a fixed list, and when it was first placed in the tank, by the
   * tank clock. Its sprite is the coral small, for the "?" pages and for builds
   * that know no coral. A type this build does not know is kept, for a later
   * build, and the thing is drawn from its sprite. Old saves have none.
   */
  coral?: WishCoral;
}

/** What a wished coral keeps: its type and when it was planted; its look is grown afresh from the thing's id. */
export interface WishCoral {
  v: 1;
  type: string;
  planted?: number;
}

/** The toys a taught game is played with: a ball and a goal, a hoop, or a bell. What the fish does is fixed by the toy. */
export type ToyKind = 'ball' | 'hoop' | 'bell';

/**
 * What the owner does in a taught game, from a short list for each toy (see teach.ts): with the
 * ball, move the goal after each goal, defend it, or pass the ball; with the hoop, move it or leave
 * it still; with the bell, ring it or move it.
 */
export type TeachRole = 'place-goal' | 'defend' | 'pass' | 'move' | 'still' | 'ring';

/** How a taught game ends: after 30 or 60 seconds, or at 5 or 10 points. */
export type GameEnd = 'time30' | 'time60' | 'points5' | 'points10';

/** A game made of parts. Code validates every combination; nothing invalid is stored. */
export interface GameParts {
  toy: ToyKind;
  role: TeachRole;
  end: GameEnd;
  /** A wished game thing, by wish id, whose drawing the toy takes; absent for the toy's own look. */
  look?: number;
}

/**
 * A game the owner made and teaches the fish. The skill is the fish's, 0 to 1, shown to the owner
 * only as words; it rises with well-timed treats in lessons and with play, and fades by half in
 * about three weeks without practice. A fish that hatches from the egg starts each game anew.
 */
export interface TaughtGame {
  id: number;
  /** The owner's own words, in capitals the pixel font can draw. */
  name: string;
  parts: GameParts;
  skill: number;
  /** Lessons counted for this game, by this fish. */
  lessons: number;
  /** When the fish last practised it, in a lesson or a game, by the tank clock. */
  lastPractised: number;
  created: number;
  /** Picked from the menus, or turned into parts by the fish's mind from the owner's words. */
  source: 'parts' | 'words';
  /** The highest stage of skill already told to the owner, so each is told once. */
  told?: number;
}

/** A game the owner described in words, and how the fish answered, kept a day so a no stands. */
export interface TeachRecord {
  t: number;
  /** The owner's words, as compared: lower case, plain. */
  words: string;
  /** The parts the mind chose, as compared (toy and role); absent where it chose none. */
  parts?: string;
  answer: 'yes' | 'no';
  source: 'claude' | 'offline' | 'dev';
}

/** A wish the owner made and how the fish answered it. */
export interface WishRecord {
  t: number;
  asked: string;
  accepted: boolean;
  wishId: number | null;
  source: 'claude' | 'offline' | 'dev';
  /** No means the fish turned it down; unclear, that the offer could not be judged. Old records have none. */
  answer?: 'yes' | 'no' | 'unclear';
  kind?: WishKind;
  /** The thing as judged, keyed the way names are compared, so a reworded offer meets the same answer. */
  named?: string;
}

/** Something the fish has started to want by itself, shown by its behaviour and a mark on the "?" button. */
export interface Want {
  kind: WishKind;
  since: number;
  /** A want of a decoration that only a coral meets. Old saves, and other wants, have none. */
  what?: 'coral';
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
  /** The last day a wished-for treat was eaten; a treat warms the bond once a day. */
  treatDay?: number;
  /** Times the fish was startled by a knock today, which can make a shy fish want a home. */
  startlesToday?: number;
  /** Stamina the fish's own bursts added today, which is capped. */
  staminaToday?: number;
  /** Times the fish leapt out of the water today; a leap stays rare. */
  leapsToday?: number;
  /** When something was last added to the tank: a plant, a rock or a wished thing. */
  lastDecorAt?: number;
  /** Lessons in taught games counted today; past three a lesson stresses the fish and teaches half as much. */
  lessonsToday?: number;
  /** Food dropped into the tank, eaten by the fish, and left to rot, in food units since the tank began. */
  foodDropped: number;
  foodEaten: number;
  foodRotted: number;
  /** Uneaten food the gravel vacuum lifted before it rotted. */
  foodVacuumed: number;
  /** Food eaten beyond a comfortable stomach, which brings swim bladder trouble. */
  foodOver: number;
  /** Nitrogen bookkeeping in parts per million since the tank began. */
  ammoniaMade: number;
  nitrateMade: number;
  nitrateTaken: number;
  nitrateChanged: number;
  waterChanges: number;
  /** Hourly buckets of presence minutes that passed at a time speed above 1, which inflate time together. */
  accelPresence: number[];
  /** Pearls earned since the tank began, by source, and spent in the shop. */
  pearlsEarned: Partial<Record<'visit' | 'meal' | 'water' | 'vacuum' | 'wipe' | 'trim' | 'game' | 'mod', number>>;
  pearlsSpent: number;
  /** Running figures for the current day, written to the daybook when the day ends. */
  day: DayAccumulator;
}

export interface DayAccumulator {
  hours: number;
  fishHours: number;
  healthMin: number | null;
  stressMax: number | null;
  ammoniaMax: number;
  nitriteMax: number;
  nitrateMax: number;
  enrichHours: number;
  presenceMin: number;
  accelMin: number;
  pearls: number;
  /** Cumulative counters at the start of the day, for daily totals. */
  start: { t: number; foodDropped: number; foodEaten: number; foodRotted: number; foodVacuumed?: number; waterChanges: number; growth: number | null };
}

/** One row per simulated day, for trends longer than the hourly history. */
export interface DayRow {
  day: number;
  t: number;
  generation: number;
  stage: Stage | null;
  growth: number | null;
  growthGained: number | null;
  healthMin: number | null;
  stressMax: number | null;
  ammoniaMax: number;
  nitriteMax: number;
  nitrateMax: number;
  enrichMean: number | null;
  foodDropped: number;
  foodEaten: number;
  foodRotted: number;
  /** Uneaten food the gravel vacuum lifted before it rotted. */
  foodVacuumed?: number;
  waterChanges: number;
  presenceMin: number;
  accelMin: number;
  pearls: number;
}

/** What killed a fish, recorded at the moment of death. */
export interface DeathRecord {
  t: number;
  generation: number;
  name: string;
  ageDays: number;
  stage: Stage;
  lengthPx: number;
  tank: string;
  byDev: boolean;
  /** The largest health drains at death, in health per day. */
  drains: [string, number][];
  readings: Record<string, number>;
}

/** A compact record of the tank at a turning point: a stage, an illness, a death or a warning. */
export interface TurningPoint {
  t: number;
  event: string;
  text: string;
  readings: Record<string, number | string>;
}

/** Something the owner did to care for the tank. */
export type CareKind = 'feed' | 'water' | 'vacuum' | 'wipe' | 'trim' | 'game' | 'buy' | 'name' | 'dev' | 'arrange' | 'wish' | 'teach';

export interface CareEntry {
  t: number;
  kind: CareKind;
  /** Food units for feeding, the score for a game, the item for a purchase. */
  amount?: number;
  detail?: string;
  /** True when automatic care (a developer setting) did it, not the owner. */
  auto?: boolean;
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
  foodVacuumed?: number;
  /** Cumulative counters, so the report can take differences over a day; absent in older saves. */
  foodOver?: number;
  ammoniaMade?: number;
  nitrateMade?: number;
  nitrateTaken?: number;
  nitrateChanged?: number;
  growth: number | null;
  health: number | null;
  stress: number | null;
  nutrition: number | null;
  bond: number | null;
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
  /** Layout revision, raised by migrate; older builds still load a save, since version stays 1. */
  schema?: number;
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
  /** The fish's companions: small animals living in the tank (see world/companions.ts); older saves have none. */
  companions?: Companion[];
  decor: Decor[];
  /** Humps of gravel the fish has built, a few at most; vacuuming the gravel levels them. */
  mounds: Mound[];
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
  /** When each kind of care last happened, kept apart from the bounded log so old actions are not forgotten. */
  lastCareAt: Partial<Record<CareKind, number>>;
  /** Hourly readings, newest last, covering the last three days. */
  history: Sample[];
  /** Hour index of the last sample. */
  historyHour: number;
  /** One row per simulated day, newest last, covering about two months. */
  daybook: DayRow[];
  /** The last few deaths and their causes. */
  deaths: DeathRecord[];
  /** Readings at the moments that mattered, newest last. */
  turningPoints: TurningPoint[];
  /** Decorations taken out of the tank, to be placed again. */
  stored: StoredItem[];
  /** Things the fish wished for and has; they appear on the "?" pages. */
  wishes: WishItem[];
  /** Every wish the owner made, newest last. */
  wishLog: WishRecord[];
  /** Games the owner made to teach the fish, a few at most. Older saves gain an empty list. */
  taught: TaughtGame[];
  /** Games described in words and the fish's answers, kept a day. */
  teachLog: TeachRecord[];
  /** What the fish wants by itself now, if anything; it lasts a day at most. */
  want?: Want | null;
  /** When the fish last began to want something, so wants come days apart. */
  wantAt?: number;
  /**
   * How wary the snails are of a fish that nudges them, 0 to 1: it rises with each nudge and fades
   * over a couple of days; wary snails keep to the far glass at the back.
   */
  snailWary?: number;
  /** The message bottle on the front gravel, the one place where owner and fish exchange words (see bottle.ts). */
  bottle?: Bottle;
  debug: {
    enrichmentOverride: number | null;
    autoCare: AutoCare | null;
    /** Lets the owner ask the fish for things before its mind is awake enough. */
    wishesEarly?: boolean;
  };
}

export interface StepContext {
  ownerPresent: boolean;
  /** The client's time speed; above 1, simulated presence outpaces the owner's real attention. */
  speed?: number;
}
