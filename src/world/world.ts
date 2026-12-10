/**
 * The world simulation. Everything here is deterministic and free of the DOM,
 * so the same code can later run on a server as the authority over the tank.
 * Time is simulated: advance() moves the clock forward by any amount, and the
 * catch-up after an absence is the same call with a larger number.
 */
import { approach, clamp, clamp01 } from '../util/math';
import { chance, int, makeRng, range } from '../util/rng';
import type { RngState } from '../util/rng';
import {
  CHANNEL_KEYS,
  CHANNELS,
  CORPSE_MINUTES,
  EGG_HOURS,
  GROWTH_PACE,
  GROWTH_SLOWING,
  LIGHT_OFF_HOUR,
  LIGHT_ON_HOUR,
  MIND_CAP_BY_STAGE,
  MIND_THRESHOLDS,
  SHOP_ITEMS,
  STAGES,
  TANK_TIERS,
} from './constants';
import type { Channel, ShopId, Stage } from './constants';
import {
  capacity,
  channelSaturation,
  crampFor,
  eatingLimit,
  enrichmentOf,
  lengthFor,
  massFor,
  mealSize,
  mindRateOf,
  needDaily,
  nutritionOf,
  nutritionParts,
  stageFor,
  tankTier,
} from './biology';
import type { NutritionParts } from './biology';
import { layerOf } from './types';
import { genomeOf, inheritGenome } from './genome';
import { effectiveAbilities, fadeAbilities, fadeLevel, noAbilities, practiseFromBurst, practiseFromGame } from './abilities';
import { emptyBottle, stepBottle } from './bottle';
import { stepMods } from './mods';
import { nudgeCompanion, stepCompanions, stepLive } from './companions';
import { NO_FLOOR, coralAtBack, coralFits, coralStageAt, coralStands, coralTypeOf, plantCoral, stepCorals } from './coral';
import { CORAL_LAST_STAGE } from '../art/coral';
import type {
  Layer,
  Mound,
  Snail,
  AdultForm,
  CareEntry,
  CareKind,
  CareProfile,
  DayAccumulator,
  EggState,
  FishState,
  Genes,
  Plant,
  PlantSpecies,
  Sample,
  StepContext,
  Traits,
  WishKind,
  Want,
  WorldEvent,
  WorldState,
} from './types';

const MAX_STEP_S = 60;
const PELLET_ROT_MS = 30 * 60 * 1000;
const CARE_LOG_MAX = 150;
const HISTORY_HOURS = 72;
const DAYBOOK_DAYS = 60;
const DEATHS_MAX = 5;
const TURNING_POINTS_MAX = 24;

// ---------------------------------------------------------------- clock

export const hourOfDay = (s: WorldState): number =>
  (((s.simTime / 3_600_000 + s.tzOffsetMin / 60) % 24) + 24) % 24;

export const dayIndexOf = (s: WorldState): number => Math.floor((s.simTime + s.tzOffsetMin * 60_000) / 86_400_000);

export const isLightOn = (s: WorldState): boolean => {
  const h = hourOfDay(s);
  return h >= LIGHT_ON_HOUR && h < LIGHT_OFF_HOUR;
};

/** 0 in full day, 1 in deep night, with an hour of dusk and dawn. */
export const nightness = (s: WorldState): number => {
  const h = hourOfDay(s);
  if (h >= LIGHT_ON_HOUR + 1 && h < LIGHT_OFF_HOUR - 1) return 0;
  if (h >= LIGHT_OFF_HOUR || h < LIGHT_ON_HOUR) return 1;
  if (h < LIGHT_ON_HOUR + 1) return 1 - (h - LIGHT_ON_HOUR);
  return h - (LIGHT_OFF_HOUR - 1);
};

// ---------------------------------------------------------------- events

export const emit = (s: WorldState, type: WorldEvent['type'], text: string): void => {
  s.eventSeq += 1;
  s.events.push({ seq: s.eventSeq, t: s.simTime, type, text });
  if (s.events.length > 60) s.events.splice(0, s.events.length - 60);
};

export const eventsSince = (s: WorldState, seq: number): WorldEvent[] => s.events.filter((e) => e.seq > seq);

// ---------------------------------------------------------------- creation

const randomTraits = (rng: RngState): Traits => ({
  boldness: range(rng, 0.15, 0.85),
  activity: range(rng, 0.2, 0.85),
  curiosity: range(rng, 0.2, 0.9),
  sociability: range(rng, 0.2, 0.9),
  playfulness: range(rng, 0.2, 0.9),
  greed: range(rng, 0.1, 0.8),
  depth: range(rng, 0.2, 0.8),
});

const emptyCare = (): CareProfile => ({
  presence: 0,
  teach: 0,
  kind: 0,
  steps: 0,
  play: 0,
  outdoors: 0,
  music: 0,
  comfort: 0,
  neglect: 0,
});

const emptyBuckets = (): Record<Channel, number[]> => {
  const b = {} as Record<Channel, number[]>;
  for (const ch of CHANNEL_KEYS) b[ch] = new Array(24).fill(0);
  return b;
};

export const newId = (s: WorldState): number => {
  s.nextId += 1;
  return s.nextId;
};

/** Running figures for a new day; `s` is null while the world is being created. */
export const freshDay = (s: WorldState | null): DayAccumulator => ({
  hours: 0,
  fishHours: 0,
  healthMin: null,
  stressMax: null,
  ammoniaMax: s ? s.water.ammonia : 0,
  nitriteMax: s ? s.water.nitrite : 0,
  nitrateMax: s ? s.water.nitrate : 5,
  enrichHours: 0,
  presenceMin: 0,
  accelMin: 0,
  pearls: 0,
  start: {
    t: s ? s.simTime : 0,
    foodDropped: s ? s.ledger.foodDropped : 0,
    foodEaten: s ? s.ledger.foodEaten : 0,
    foodRotted: s ? s.ledger.foodRotted : 0,
    foodVacuumed: s ? s.ledger.foodVacuumed : 0,
    waterChanges: s ? s.ledger.waterChanges : 0,
    growth: s?.fish?.alive ? s.fish.growth : null,
  },
});

const addPlant = (s: WorldState, species: PlantSpecies, fx: number, growth: number, front?: boolean, z = 0): Plant => {
  const p: Plant = {
    id: newId(s),
    species,
    fx: clamp(fx, 0.03, 0.97),
    seed: int(s.rng, 1, 1e9),
    growth,
    health: 1,
    front: front ?? chance(s.rng, 0.3),
    z: 0,
  };
  // A plant in the back layer is never in front of the fish.
  p.z = p.front ? 0 : z;
  s.plants.push(p);
  return p;
};

const addSnail = (s: WorldState, p: number, size: number, food: number, z = 0): void => {
  s.snails.push({ id: newId(s), p, dir: chance(s.rng, 0.5) ? 1 : -1, size, food, starving: 0, pauseUntil: 0, z, zTarget: z });
};

export const createWorld = (seed: number, nowMs: number, tzOffsetMin: number): WorldState => {
  const rng = makeRng(seed);
  const s: WorldState = {
    version: 1,
    schema: SCHEMA,
    seed,
    rng,
    simTime: nowMs,
    tzOffsetMin,
    tankTier: 0,
    water: {
      ammonia: 0,
      nitrite: 0,
      nitrate: 5,
      // The filter comes seeded with some bacteria, so a fish that grows within days does not foul a new tank.
      aob: 0.09,
      nob: 0.09,
      detritus: 0,
      algae: 0.02,
      temperature: 25,
    },
    fish: null,
    egg: null,
    plants: [],
    snails: [],
    decor: [],
    mounds: [],
    pellets: [],
    pearls: 10,
    nextId: 0,
    ledger: {
      buckets: emptyBuckets(),
      bucketHour: Math.floor(nowMs / 3_600_000),
      feedHours: new Array(24).fill(0),
      feedFx: 0.5,
      dayIndex: 0,
      pearlMealsToday: 0,
      gamesToday: 0,
      lastWaterReward: -1e15,
      lastMealReward: -1e15,
      lastAutoFeedSlot: -1,
      lastAutoWaterDay: -1,
      foodDropped: 0,
      foodEaten: 0,
      foodRotted: 0,
      foodVacuumed: 0,
      foodOver: 0,
      ammoniaMade: 0,
      nitrateMade: 0,
      nitrateTaken: 0,
      nitrateChanged: 0,
      waterChanges: 0,
      accelPresence: new Array(24).fill(0),
      pearlsEarned: {},
      pearlsSpent: 0,
      day: freshDay(null),
    },
    owner: { lastPresentAt: nowMs, lastVisitDay: 0 },
    events: [],
    eventSeq: 0,
    generation: 1,
    warnings: { ammonia: false, nitrite: false, nitrate: false, algae: false },
    careLog: [],
    lastCareAt: {},
    history: [],
    historyHour: Math.floor(nowMs / 3_600_000),
    daybook: [],
    deaths: [],
    turningPoints: [],
    stored: [],
    wishes: [],
    wishLog: [],
    taught: [],
    teachLog: [],
    want: null,
    debug: { enrichmentOverride: null, autoCare: null, wishesEarly: false },
  };
  s.ledger.dayIndex = dayIndexOf(s);
  s.owner.lastVisitDay = s.ledger.dayIndex;
  // Every tank has its message bottle from the start, empty, on the front gravel.
  s.bottle = emptyBottle(s);
  s.egg = {
    genes: { seed: int(rng, 1, 1e9), traits: randomTraits(rng), generation: 1, parentName: null },
    progress: 0,
    fx: 0.5,
    laidAt: nowMs,
  };
  // The tank has depth: a stem plant and a rock with a hole stand in the shaded layer at the back.
  addPlant(s, 'stem', 0.14, 0.7, false, 1);
  addPlant(s, 'sword', 0.74, 0.55, true);
  addPlant(s, 'carpet', 0.42, 0.5, false);
  addPlant(s, 'carpet', 0.9, 0.4, true);
  s.decor.push({ id: newId(s), kind: 'cave', fx: 0.3, seed: int(rng, 1, 1e9), scale: 1.4, z: 1 });
  addSnail(s, 0.4, 0.7, 0.6, 0);
  addSnail(s, 0.62, 0.5, 0.6, 1);
  emit(s, 'info', 'A NEW TANK. AN EGG RESTS ON THE GRAVEL.');
  return s;
};

const newFish = (s: WorldState, egg: EggState): FishState => ({
  name: '',
  genes: egg.genes,
  traits: { ...egg.genes.traits },
  bornAt: s.simTime,
  growth: 0,
  mind: 0,
  stomach: 0,
  // A newly hatched fry lives on its yolk sac for its first day.
  digestedRolling: needDaily(0),
  needRolling: needDaily(0),
  health: 1,
  stress: 0.1,
  acuteStress: 0,
  bond: 0.15,
  illness: { ich: 0, finrot: 0, swimBladder: 0 },
  care: emptyCare(),
  form: null,
  alive: true,
  diedAt: null,
  stage: 'fry',
  lastFx: egg.fx,
  stageLog: [{ stage: 'fry', t: s.simTime }],
  eggDays: (s.simTime - egg.laidAt) / 86_400_000,
  unwell: false,
  abilities: noAbilities(),
  habits: noHabits(),
});

export const noHabits = (): FishState['habits'] => ({ nudges: 0, rides: 0, specks: 0, leaps: 0 });

// ---------------------------------------------------------------- derived values

export const plantWidth: Record<PlantSpecies, number> = { stem: 0.05, sword: 0.1, carpet: 0.06 };
const plantMass: Record<PlantSpecies, number> = { stem: 1.2, sword: 1, carpet: 0.6 };

export const plantCover = (s: WorldState): number =>
  s.plants.reduce((a, p) => a + plantWidth[p.species] * Math.min(p.growth, 1.6) * p.health, 0) /
  (1 + 0.35 * s.tankTier);

export const dirtOf = (s: WorldState): number => {
  const v = tankTier(s).volume;
  return clamp01(s.water.algae * 1.2 + s.water.detritus / (v * 0.03) + s.water.nitrate / 100);
};

export interface ComfortParts {
  plantScore: number;
  decorScore: number;
  clean: number;
  space: number;
  total: number;
}

/** Comfort of the tank and its four parts: plant cover, rocks, cleanliness and room to swim. */
export const comfortParts = (s: WorldState): ComfortParts => {
  const cover = plantCover(s);
  const plantScore = cover < 0.25 ? cover / 0.25 : cover <= 0.6 ? 1 : clamp01(1 - (cover - 0.6) / 0.6);
  const decorScore = clamp01(coverCount(s) / 2);
  const clean = 1 - dirtOf(s);
  const space = s.fish ? clamp01(1 - crampFor(s.fish.growth, tankTier(s).short) * 2) : 1;
  return { plantScore, decorScore, clean, space, total: 0.35 * plantScore + 0.2 * decorScore + 0.3 * clean + 0.15 * space };
};

export const comfortOf = (s: WorldState): number => comfortParts(s).total;

export const mindStageOf = (fish: FishState): number => {
  let byPoints = 0;
  for (let i = 0; i < MIND_THRESHOLDS.length; i++) if (fish.mind >= MIND_THRESHOLDS[i]) byPoints = i;
  return Math.min(byPoints, MIND_CAP_BY_STAGE[fish.stage]);
};

export const effectiveStress = (fish: FishState): number => clamp01(fish.stress + fish.acuteStress);

/**
 * How well fed the fish looks, from -1 gaunt to 1 well fed, by the food it digested over the
 * last day against what it needed. Ordinary meals, whose share swings through the day, look
 * neither; a day of short rations shows, and so does a fish fed far beyond its need.
 */
export const conditionOf = (fish: FishState): number => {
  const share = fish.digestedRolling / Math.max(fish.needRolling, 1e-6);
  if (share < 0.75) return -Math.min(1, (0.75 - share) / 0.35);
  if (share > 1.2) return Math.min(1, (share - 1.2) / 0.6);
  return 0;
};

/** Whether the owner can ask the fish for things: its mind has woken, or the developer allowed it early. */
export const wishesOpen = (s: WorldState): boolean => {
  const fish = s.fish;
  if (!fish?.alive) return false;
  return mindStageOf(fish) >= 1 || !!s.debug.wishesEarly;
};

const hashUnit = (text: string): number => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};

/** Whether a wished home, a thing with an opening, stands in the tank. */
const homeStands = (s: WorldState): boolean => s.decor.some((d) => d.kind === 'wish' && wishHasHole(s, d.wishId));

/** Whether the fish had a treat in the last three days. */
const treatLately = (s: WorldState): boolean => s.ledger.treatDay !== undefined && s.ledger.dayIndex - s.ledger.treatDay < 3;

/** Whether something new went into the tank in the last three days. */
const addedLately = (s: WorldState): boolean => s.ledger.lastDecorAt !== undefined && s.simTime - s.ledger.lastDecorAt < 3 * 86_400_000;

/** How strongly the fish wants each kind of thing now, 0 to 1, from its temperament and what it has lacked. */
export const wantDrives = (s: WorldState): Record<WishKind, number> => {
  const fish = s.fish!;
  const t = fish.traits;
  const L = s.ledger;
  const h = hourOfDay(s);
  return {
    food: treatLately(s) ? 0 : t.greed,
    decor: homeStands(s) ? 0 : (1 - t.boldness) * Math.min(1, (L.startlesToday ?? 0) / 3),
    game: L.gamesToday === 0 && h >= 8 && h < 20 ? t.playfulness : 0,
    thing: addedLately(s) ? 0 : t.curiosity,
  };
};

/**
 * Whether the owner has given what a want of this kind lacked: a treat eaten,
 * a game played today, a wished home standing in the tank, something new put in.
 * The test is the lack itself, not the drive, which also fades by the clock.
 */
const needMet = (s: WorldState, want: Want): boolean => {
  switch (want.kind) {
    case 'food':
      return treatLately(s);
    case 'game':
      return s.ledger.gamesToday > 0;
    case 'decor':
      // A want of a coral is met by a coral standing in the tank, any other by a home.
      return want.what === 'coral' ? coralStands(s) : homeStands(s);
    case 'thing':
      return addedLately(s);
  }
};

/** Ends a want once the owner has met it, so the fish stops asking for what it has just been given. */
export const settleWant = (s: WorldState): void => {
  if (s.want && needMet(s, s.want)) s.want = null;
};

/**
 * How strongly the fish wants a coral, 0 to 1, while none stands in the tank:
 * a shy fish for somewhere to shelter among, a curious one for something new.
 */
export const coralDrive = (s: WorldState): number => {
  const t = s.fish!.traits;
  return coralStands(s) ? 0 : 0.5 * (1 - t.boldness) + 0.5 * t.curiosity;
};

/**
 * Once an hour a fish that can wish may start to want something by itself,
 * from what it lacks and what it is like; a want lasts a day at most, and
 * wants come at least half a day apart. The roll is a hash of the fish and
 * the hour, so wants leave the world's random sequence untouched.
 */
const stepWants = (s: WorldState, hourNow: number): void => {
  if (!wishesOpen(s)) {
    s.want = null;
    return;
  }
  if (s.want && s.simTime - s.want.since > 86_400_000) s.want = null;
  settleWant(s);
  if (s.want || (s.wantAt !== undefined && s.simTime - s.wantAt < 12 * 3_600_000)) return;
  const want = rollWant(s, hourNow);
  if (want) {
    s.want = want;
    s.wantAt = s.simTime;
  }
};

/**
 * What the fish starts to want this hour, if anything: each kind rolled in a
 * fixed order by a hash of the fish and the hour against its drive, then a
 * coral, a decoration in its own right, rolled after them by its own hash, so
 * their rolls are as they were before coral.
 */
export const rollWant = (s: WorldState, hourNow: number): Want | null => {
  const drives = wantDrives(s);
  for (const kind of ['food', 'decor', 'game', 'thing'] as const)
    if (hashUnit(`${s.fish!.genes.seed}|want|${hourNow}|${kind}`) < 0.03 * drives[kind]) return { kind, since: s.simTime };
  if (hashUnit(`${s.fish!.genes.seed}|want|${hourNow}|coral`) < 0.03 * coralDrive(s)) return { kind: 'decor', what: 'coral', since: s.simTime };
  return null;
};

export const hoursSinceOwner = (s: WorldState): number => (s.simTime - s.owner.lastPresentAt) / 3_600_000;

// ---------------------------------------------------------------- physiology
// The simulation and the developer report share these functions, so the
// report always explains the numbers the simulation uses.

export interface GrowthBreakdown extends NutritionParts {
  health: number;
  comfort: number;
  enrichment: number;
  /** How far the fish has outgrown its tank; 0 when it fits. */
  cramp: number;
  growFactor: number;
  /** How fast a fish of this size changes: growth points a day at its best, falling exponentially with size. */
  pace: number;
  /** Growth points lost per day to underfeeding. */
  shrink: number;
  /** Growth points gained per day; negative when the fish is shrinking. */
  ratePerDay: number;
}

export const growthOf = (s: WorldState, fish: FishState): GrowthBreakdown => {
  const parts = nutritionParts(fish, s.ledger);
  const comfort = comfortOf(s);
  const enrichment = enrichmentOf(s, comfort).total;
  const cramp = crampFor(fish.growth, tankTier(s).short);
  const growFactor = clamp01(1 - 2 * cramp);
  // The bigger the fish, the slower it changes, growing and shrinking alike.
  const pace = GROWTH_PACE * Math.exp(-fish.growth / GROWTH_SLOWING);
  const shrink = pace * 2 * Math.max(0, 0.5 - parts.nutrition);
  const ratePerDay = pace * parts.nutrition * fish.health * (1 + enrichment) * growFactor - shrink;
  return { ...parts, health: fish.health, comfort, enrichment, cramp, growFactor, pace, shrink, ratePerDay };
};

export interface StressBreakdown {
  base: number;
  water: number;
  illness: number;
  cramp: number;
  lonely: number;
  hunger: number;
  /** The level the slow stress moves towards, with a time constant of six hours. */
  target: number;
}

export const stressTargetOf = (s: WorldState, fish: FishState, nutrition: number, cramp: number): StressBreakdown => {
  const w = s.water;
  const ill = fish.illness;
  const base = 0.05;
  const water =
    clamp01((w.ammonia - 0.1) / 0.6) * 0.6 + clamp01((w.nitrite - 0.2) / 0.8) * 0.5 + clamp01((w.nitrate - 30) / 50) * 0.4;
  const illness = 0.3 * (ill.ich + ill.finrot + ill.swimBladder);
  const crampStress = clamp01(cramp * 1.5) * 0.5;
  const lonely = clamp01((hoursSinceOwner(s) - 24) / 72) * 0.3 * fish.traits.sociability;
  const hunger = clamp01(0.6 - nutrition) * 0.5;
  return {
    base,
    water,
    illness,
    cramp: crampStress,
    lonely,
    hunger,
    target: clamp01(base + water + illness + crampStress + lonely + hunger),
  };
};

/** Dirtiness that drives fin rot, in [0, 1]; fin rot grows above 0.35 and heals below it. */
export const finrotDirtOf = (s: WorldState): number => {
  const w = s.water;
  return clamp01(w.ammonia / 0.8 + w.nitrite / 1.5 + Math.max(0, w.nitrate - 40) / 60 + w.detritus / (tankTier(s).volume * 0.04));
};

export interface HealthFlow {
  ammonia: number;
  nitrite: number;
  nitrate: number;
  starvation: number;
  ich: number;
  finrot: number;
  swimBladder: number;
  cramp: number;
  /** Total health lost per hour. */
  damage: number;
  /** Health regained per hour, which happens only while nothing does damage. */
  recovery: number;
  netPerHour: number;
}

export const healthFlowOf = (s: WorldState, fish: FishState, nutrition: number, cramp: number, stress: number): HealthFlow => {
  const w = s.water;
  const ill = fish.illness;
  const parts = {
    ammonia: 0.03 * Math.max(0, w.ammonia - 0.25),
    nitrite: 0.025 * Math.max(0, w.nitrite - 0.5),
    nitrate: 0.0003 * Math.max(0, w.nitrate - 50),
    starvation: 0.025 * Math.max(0, 0.45 - nutrition),
    ich: 0.012 * Math.max(0, ill.ich - 0.3),
    finrot: 0.01 * Math.max(0, ill.finrot - 0.3),
    swimBladder: 0.006 * Math.max(0, ill.swimBladder - 0.4),
    cramp: 0.003 * clamp01(cramp),
  };
  const damage =
    parts.ammonia + parts.nitrite + parts.nitrate + parts.starvation + parts.ich + parts.finrot + parts.swimBladder + parts.cramp;
  const recovery = damage < 0.001 && nutrition > 0.6 ? 0.012 * (1 - stress * 0.7) : 0;
  return { ...parts, damage, recovery, netPerHour: recovery - damage };
};

// ---------------------------------------------------------------- records

export const logCare = (s: WorldState, kind: CareKind, amount?: number, detail?: string, auto = false): void => {
  const entry: CareEntry = { t: s.simTime, kind };
  if (amount !== undefined) entry.amount = Math.round(amount * 1000) / 1000;
  if (detail) entry.detail = detail;
  if (auto) entry.auto = true;
  s.careLog.push(entry);
  s.lastCareAt[kind] = s.simTime;
  if (s.careLog.length > CARE_LOG_MAX) s.careLog.splice(0, s.careLog.length - CARE_LOG_MAX);
};

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

export type PearlSource = 'visit' | 'meal' | 'water' | 'vacuum' | 'wipe' | 'trim' | 'game';

/** Every pearl earned goes through here, so the report can say where pearls come from. */
export const grantPearls = (s: WorldState, n: number, source: PearlSource): void => {
  if (n <= 0) return;
  s.pearls += n;
  const L = s.ledger;
  L.pearlsEarned[source] = (L.pearlsEarned[source] ?? 0) + n;
  L.day.pearls = (L.day.pearls ?? 0) + n;
};

/** Records one reading per simulated hour, keeping the last three days. */
const sampleHistory = (s: WorldState): void => {
  const hour = Math.floor(s.simTime / 3_600_000);
  if (hour === s.historyHour) return;
  s.historyHour = hour;
  const w = s.water;
  const fish = s.fish?.alive ? s.fish : null;
  const sample: Sample = {
    t: s.simTime,
    ammonia: r3(w.ammonia),
    nitrite: r3(w.nitrite),
    nitrate: r3(w.nitrate),
    algae: r3(w.algae),
    detritus: r3(w.detritus),
    foodDropped: r3(s.ledger.foodDropped),
    foodEaten: r3(s.ledger.foodEaten),
    foodRotted: r3(s.ledger.foodRotted),
    foodVacuumed: r3(s.ledger.foodVacuumed),
    foodOver: r3(s.ledger.foodOver),
    ammoniaMade: r3(s.ledger.ammoniaMade),
    nitrateMade: r3(s.ledger.nitrateMade),
    nitrateTaken: r3(s.ledger.nitrateTaken),
    nitrateChanged: r3(s.ledger.nitrateChanged),
    growth: fish ? r3(fish.growth) : null,
    health: fish ? r3(fish.health) : null,
    stress: fish ? r3(effectiveStress(fish)) : null,
    nutrition: fish ? r3(nutritionOf(fish, s.ledger)) : null,
    bond: fish ? r3(fish.bond) : null,
  };
  s.history.push(sample);
  if (s.history.length > HISTORY_HOURS) s.history.splice(0, s.history.length - HISTORY_HOURS);
};

// ---------------------------------------------------------------- stepping

export const advance = (s: WorldState, dtSec: number, ctx: StepContext): void => {
  let remaining = Math.max(0, dtSec);
  while (remaining > 1e-9) {
    const dt = Math.min(remaining, MAX_STEP_S);
    step(s, dt, ctx);
    remaining -= dt;
  }
};

const step = (s: WorldState, dt: number, ctx: StepContext): void => {
  s.simTime += dt * 1000;
  const h = dt / 3600;
  rollLedger(s, h);
  if (ctx.ownerPresent) notePresence(s, dt, ctx.speed ?? 1);
  runAutoCare(s);
  stepPellets(s, dt);
  stepMods(s, dt);
  stepCompanions(s, dt);
  const waste = stepFish(s, h, ctx);
  stepChemistry(s, h, waste);
  trackDayWater(s, h);
  checkWarnings(s);
  stepPlants(s, h);
  stepSnails(s, dt, h);
  stepEgg(s, h);
  if (stepBottle(s, ctx.ownerPresent).wrote) emit(s, 'info', `${label(s.fish!)} PUT A MESSAGE IN THE BOTTLE.`);
  sampleHistory(s);
};

const rollLedger = (s: WorldState, h: number): void => {
  const L = s.ledger;
  const hourNow = Math.floor(s.simTime / 3_600_000);
  if (hourNow !== L.bucketHour) {
    const steps = Math.min(24, hourNow - L.bucketHour);
    for (let k = 1; k <= steps; k++) {
      const idx = (((L.bucketHour + k) % 24) + 24) % 24;
      for (const ch of CHANNEL_KEYS) L.buckets[ch][idx] = 0;
      L.accelPresence[idx] = 0;
    }
    L.bucketHour = hourNow;
    stepWants(s, hourNow);
    // Corals grow by the day; their stage is read again each hour.
    stepCorals(s);
  }
  const decay = Math.exp(-h / (7 * 24));
  for (let i = 0; i < 24; i++) L.feedHours[i] *= decay;
  const day = dayIndexOf(s);
  if (day !== L.dayIndex) {
    closeDay(s, L.dayIndex);
    L.dayIndex = day;
    L.pearlMealsToday = 0;
    L.gamesToday = 0;
    L.startlesToday = 0;
    L.staminaToday = 0;
    L.leapsToday = 0;
    L.lessonsToday = 0;
  }
};

/** Writes the day that just ended to the daybook and starts a new one. */
const closeDay = (s: WorldState, dayIndex: number): void => {
  const d = s.ledger.day;
  const fish = s.fish?.alive ? s.fish : null;
  const sameFish = !!fish && fish.bornAt <= d.start.t;
  s.daybook.push({
    day: dayIndex,
    t: s.simTime,
    generation: s.generation,
    stage: fish ? fish.stage : null,
    growth: fish ? r3(fish.growth) : null,
    growthGained: fish && sameFish && d.start.growth !== null ? r3(fish.growth - d.start.growth) : null,
    healthMin: d.healthMin === null ? null : r3(d.healthMin),
    stressMax: d.stressMax === null ? null : r3(d.stressMax),
    ammoniaMax: r3(d.ammoniaMax),
    nitriteMax: r3(d.nitriteMax),
    nitrateMax: r3(d.nitrateMax),
    enrichMean: d.fishHours > 0 ? r3(d.enrichHours / d.fishHours) : null,
    foodDropped: r3(s.ledger.foodDropped - d.start.foodDropped),
    foodEaten: r3(s.ledger.foodEaten - d.start.foodEaten),
    foodRotted: r3(s.ledger.foodRotted - d.start.foodRotted),
    foodVacuumed: r3(s.ledger.foodVacuumed - (d.start.foodVacuumed ?? s.ledger.foodVacuumed)),
    waterChanges: s.ledger.waterChanges - d.start.waterChanges,
    presenceMin: r3(d.presenceMin),
    accelMin: r3(d.accelMin),
    pearls: d.pearls,
  });
  if (s.daybook.length > DAYBOOK_DAYS) s.daybook.splice(0, s.daybook.length - DAYBOOK_DAYS);
  s.ledger.day = freshDay(s);
};

const trackDayWater = (s: WorldState, h: number): void => {
  const d = s.ledger.day;
  const w = s.water;
  d.hours += h;
  d.ammoniaMax = Math.max(d.ammoniaMax, w.ammonia);
  d.nitriteMax = Math.max(d.nitriteMax, w.nitrite);
  d.nitrateMax = Math.max(d.nitrateMax, w.nitrate);
};

/** Adds an amount to an enrichment channel in the current hour's bucket. */
export const addToChannel = (s: WorldState, ch: Channel, amount: number): void => {
  const L = s.ledger;
  const idx = ((L.bucketHour % 24) + 24) % 24;
  L.buckets[ch][idx] += amount;
};

const notePresence = (s: WorldState, dt: number, speed: number): void => {
  addToChannel(s, 'presence', dt / 60);
  // At a time speed above 1, most of this simulated presence was never lived by the owner.
  const inflated = speed > 1 ? (dt / 60) * (1 - 1 / speed) : 0;
  const L = s.ledger;
  L.accelPresence[((L.bucketHour % 24) + 24) % 24] += inflated;
  L.day.presenceMin += dt / 60;
  L.day.accelMin += inflated;
  s.owner.lastPresentAt = s.simTime;
  const day = dayIndexOf(s);
  if (day !== s.owner.lastVisitDay) {
    s.owner.lastVisitDay = day;
    grantPearls(s, 1, 'visit');
    emit(s, 'pearls', 'DAILY VISIT. +1 PEARL.');
  }
};

const runAutoCare = (s: WorldState): void => {
  const auto = s.debug.autoCare;
  if (!auto) return;
  const hour = hourOfDay(s);
  const day = dayIndexOf(s);
  if (auto.feed && s.fish?.alive) {
    const slot = hour >= 19 ? day * 2 + 1 : hour >= 8 ? day * 2 : day * 2 - 1;
    if (slot > s.ledger.lastAutoFeedSlot) {
      s.ledger.lastAutoFeedSlot = slot;
      recordFeedTime(s);
      const meal = mealSize(s.fish.growth);
      logCare(s, 'feed', meal, 'AUTO', true);
      feedDirect(s, meal);
    }
  }
  if (auto.waterChangeEveryDays > 0 && hour >= 10 && day - s.ledger.lastAutoWaterDay >= auto.waterChangeEveryDays) {
    s.ledger.lastAutoWaterDay = day;
    waterChange(s, true);
    vacuumGravel(s, true);
    wipeGlass(s, true);
  }
};

const stepPellets = (s: WorldState, dt: number): void => {
  const keep = [];
  for (const p of s.pellets) {
    // Live food moves by itself, and goes by itself when it is not eaten in time.
    if (p.live) {
      if (stepLive(s, p, dt)) keep.push(p);
      continue;
    }
    if (s.simTime < p.floatUntil) {
      p.fx = clamp(p.fx + Math.sin(s.simTime / 1700 + p.id) * 0.0006 * Math.min(dt, 2), 0.02, 0.98);
      keep.push(p);
      continue;
    }
    if (p.settledAt === null) {
      p.fy += p.vy * dt;
      if (p.fy >= 1) {
        p.fy = 1;
        p.settledAt = s.simTime;
      }
      keep.push(p);
      continue;
    }
    if (s.simTime - p.settledAt > PELLET_ROT_MS) {
      s.water.detritus += p.value;
      s.ledger.foodRotted += p.value;
      continue;
    }
    keep.push(p);
  }
  s.pellets = keep;
};

/** Returns the ammonia-producing waste, in waste units, released this step. */
const stepFish = (s: WorldState, h: number, ctx: StepContext): number => {
  const fish = s.fish;
  if (!fish) return 0;
  if (!fish.alive) {
    if (fish.diedAt !== null && s.simTime - fish.diedAt > CORPSE_MINUTES * 60_000) layEggFrom(s, fish);
    return 0;
  }
  const w = s.water;

  // Digestion.
  const digest = fish.stomach * (1 - Math.exp(-h / 4));
  fish.stomach -= digest;
  const keep = Math.exp(-h / 24);
  fish.digestedRolling = fish.digestedRolling * keep + digest;
  fish.needRolling = fish.needRolling * keep + (needDaily(fish.growth) * h) / 24;
  w.detritus += digest * 0.03;
  const waste = digest * 2 + massFor(fish.growth) * 0.08 * h;

  // Growth.
  const g = growthOf(s, fish);
  const { nutrition, comfort, cramp } = g;
  fish.growth = Math.max(0, fish.growth + (g.ratePerDay * h) / 24);
  fish.mind += (mindRateOf(s.ledger) * h) / 24;

  // Stress moves slowly towards a target; acute stress from taps fades fast.
  const sinceOwner = hoursSinceOwner(s);
  const ill = fish.illness;
  const target = stressTargetOf(s, fish, nutrition, cramp).target;
  fish.stress += (target - fish.stress) * approach(h, 6);
  fish.acuteStress *= Math.exp(-h / 0.5);
  const eff = effectiveStress(fish);

  // Illness.
  if (eff > 0.55) ill.ich = clamp01(ill.ich + h * 0.02 * (eff - 0.55));
  else ill.ich = clamp01(ill.ich - h * 0.008 * (1 - eff));
  const dirt = finrotDirtOf(s);
  if (dirt > 0.35) ill.finrot = clamp01(ill.finrot + h * 0.015 * (dirt - 0.35));
  else ill.finrot = clamp01(ill.finrot - h * 0.006);
  if (fish.stomach < capacity(fish.growth) * 0.25) ill.swimBladder = clamp01(ill.swimBladder - h * 0.01);
  // Fin rot leaves the fins torn as badly as it got; they mend over about a week once it clears.
  if (ill.finrot > 0 || fish.torn !== undefined) {
    const torn = Math.max(fish.torn ?? 0, ill.finrot);
    fish.torn = ill.finrot < 0.1 ? Math.max(0, torn - h / (24 * 7)) : torn;
  }

  // Health.
  const flow = healthFlowOf(s, fish, nutrition, cramp, eff);
  fish.health = clamp01(fish.health + flow.netPerHour * h);

  const day = s.ledger.day;
  day.fishHours += h;
  day.enrichHours += g.enrichment * h;
  day.healthMin = day.healthMin === null ? fish.health : Math.min(day.healthMin, fish.health);
  day.stressMax = day.stressMax === null ? eff : Math.max(day.stressMax, eff);

  // Bond.
  if (ctx.ownerPresent) fish.bond = clamp01(fish.bond + 0.03 * h * (1 - fish.bond));
  else if (sinceOwner > 24) fish.bond = clamp01(fish.bond - 0.004 * h);

  // Temperament drifts slowly with how the fish is kept.
  driftTraits(s, fish, h, nutrition);
  // What it practised fades without practice, by half in about three weeks; so do the games it was taught.
  fadeAbilities(fish.abilities, h);
  for (const g of s.taught) g.skill = fadeLevel(g.skill, h);
  // While nobody watches, a fish that builds goes on adding to its favourite mound, slowly, by day.
  if (!ctx.ownerPresent) growMoundAway(s, fish, h);

  // The juvenile's care decides the adult form.
  if (fish.stage === 'juvenile') {
    for (const ch of CHANNEL_KEYS) fish.care[ch] += CHANNELS[ch].weight * channelSaturation(s.ledger, ch) * h;
    fish.care.comfort += 0.2 * comfort * h;
    // Background dirt in a kept tank is not neglect; only dirt beyond it counts.
    fish.care.neglect += 0.3 * (Math.max(0, 0.7 - nutrition) + Math.max(0, 0.7 - fish.health) + Math.max(0, dirt - 0.2) * 0.5) * h;
  }

  // Stages never regress, although a starving fish shrinks.
  const st = stageFor(fish.growth);
  if (STAGES.indexOf(st) > STAGES.indexOf(fish.stage)) {
    fish.stage = st;
    fish.stageLog.push({ stage: st, t: s.simTime });
    if (st === 'adult' && !fish.form) fish.form = formFrom(fish.care, juvenileHours(fish, s.simTime));
    const article = st === 'adult' ? 'AN' : 'A';
    emit(s, 'stage', `${label(fish)} IS NOW ${article} ${st.toUpperCase()}.`);
    turningPoint(s, 'stage', `${label(fish)} IS NOW ${article} ${st.toUpperCase()}.`);
  }

  // The flag lives on the fish, so illness raised between steps (overeating) also counts.
  const unwell = ill.ich > 0.3 || ill.finrot > 0.3 || ill.swimBladder > 0.3;
  if (unwell && !fish.unwell) {
    emit(s, 'ill', `${label(fish)} LOOKS UNWELL.`);
    turningPoint(s, 'ill', `${label(fish)} LOOKS UNWELL.`);
  }
  fish.unwell = unwell;

  if (fish.health <= 0) killFish(s);
  return waste;
};

/** Ends the fish's life; its body dissolves and leaves an egg. */
export const killFish = (s: WorldState, byDev = false): void => {
  const fish = s.fish;
  if (!fish?.alive) return;
  const g = growthOf(s, fish);
  const flow = healthFlowOf(s, fish, g.nutrition, g.cramp, effectiveStress(fish));
  s.deaths.push({
    t: s.simTime,
    generation: s.generation,
    name: fish.name,
    ageDays: r3((s.simTime - fish.bornAt) / 86_400_000),
    stage: fish.stage,
    lengthPx: Math.round(lengthFor(fish.growth)),
    tank: tankTier(s).name,
    byDev,
    drains: drainsOf(flow).slice(0, 4),
    readings: snapshotReadings(s),
  });
  if (s.deaths.length > DEATHS_MAX) s.deaths.splice(0, s.deaths.length - DEATHS_MAX);
  turningPoint(s, 'death', `${label(fish)} DIED${byDev ? ' (DEV)' : ''}.`);
  fish.health = 0;
  fish.alive = false;
  fish.diedAt = s.simTime;
  emit(s, 'death', `${label(fish)} DIED.`);
};

/** Health drains per day, largest first, with plain names. */
export const drainsOf = (flow: HealthFlow): [string, number][] =>
  (
    [
      ['AMMONIA', flow.ammonia],
      ['NITRITE', flow.nitrite],
      ['NITRATE', flow.nitrate],
      ['STARVING', flow.starvation],
      ['WHITE SPOT', flow.ich],
      ['FIN ROT', flow.finrot],
      ['SWIM BLADDER', flow.swimBladder],
      ['CRAMPED TANK', flow.cramp],
    ] as [string, number][]
  )
    .filter(([, v]) => v > 0)
    .map(([k, v]) => [k, r3(v * 24)] as [string, number])
    .sort((a, b) => b[1] - a[1]);

/** Readings worth keeping at a turning point. */
const snapshotReadings = (s: WorldState): Record<string, number> => {
  const w = s.water;
  const out: Record<string, number> = {
    ammonia: r3(w.ammonia),
    nitrite: r3(w.nitrite),
    nitrate: r3(w.nitrate),
    algae: r3(w.algae),
    detritus: r3(w.detritus),
    finrotDirt: r3(finrotDirtOf(s)),
  };
  const fish = s.fish;
  if (fish?.alive) {
    const g = growthOf(s, fish);
    const eff = effectiveStress(fish);
    const flow = healthFlowOf(s, fish, g.nutrition, g.cramp, eff);
    Object.assign(out, {
      growthRate: r3(g.ratePerDay),
      nutrition: r3(g.nutrition),
      health: r3(fish.health),
      healthNetPerDay: r3(flow.netPerHour * 24),
      stress: r3(eff),
      cramp: r3(g.cramp),
      ich: r3(fish.illness.ich),
      finrot: r3(fish.illness.finrot),
      swimBladder: r3(fish.illness.swimBladder),
      bond: r3(fish.bond),
    });
  }
  return out;
};

const turningPoint = (s: WorldState, event: string, text: string): void => {
  const readings: Record<string, number | string> = snapshotReadings(s);
  const fish = s.fish;
  if (fish?.alive) {
    const g = growthOf(s, fish);
    const flow = healthFlowOf(s, fish, g.nutrition, g.cramp, effectiveStress(fish));
    readings.topDrain = drainsOf(flow)[0]?.[0] ?? 'NONE';
  }
  s.turningPoints.push({ t: s.simTime, event, text, readings });
  if (s.turningPoints.length > TURNING_POINTS_MAX) s.turningPoints.splice(0, s.turningPoints.length - TURNING_POINTS_MAX);
};

/** Records a developer intervention, so the report can mark the numbers it distorted. */
export const logDev = (s: WorldState, detail: string): void => logCare(s, 'dev', undefined, detail.toUpperCase());

const label = (fish: FishState): string => (fish.name ? fish.name.toUpperCase() : 'YOUR FISH');

/** Hours a fish has spent as a juvenile, up to now or to the day it grew up. */
export const juvenileHours = (fish: FishState, now: number): number => {
  const start = fish.stageLog.find((e) => e.stage === 'juvenile')?.t;
  if (start === undefined) return 0;
  const end = fish.stageLog.find((e) => e.stage === 'adult')?.t ?? now;
  return Math.max(0, (end - start) / 3_600_000);
};

/**
 * The adult form, from how much of each kind of care the juvenile had, each by
 * its own level: the share of the juvenile's hours it was given at its full
 * rate, where about 60% counts as plenty. So an owner who does many things well
 * raises a fish marked by all of them, and neglect leaves its own marks,
 * instead of every kind of care averaging out.
 */
export const formFrom = (care: CareProfile, hours: number): AdultForm => {
  const h = Math.max(1, hours);
  const full = (sum: number, rate: number) => clamp01(sum / (rate * h) / 0.6);
  const lv = (ch: Channel) => full(care[ch], CHANNELS[ch].weight);
  return {
    eyeScale: 1 + 0.8 * ((lv('presence') + lv('teach') + lv('kind')) / 3),
    finScale: 1 + 1.2 * lv('music'),
    tailScale: 1 + (lv('steps') + lv('outdoors')) / 2,
    barbels: lv('play'),
    blotches: clamp01((full(care.comfort, 0.2) - 0.5) * 2),
    scars: full(care.neglect, 0.3),
  };
};

/** How far a trait can drift in a day of the strongest care or neglect, and how far in all from the temperament the fish hatched with. */
export const TRAIT_DRIFT_PER_DAY = 0.012;
export const TRAIT_DRIFT_REACH = 0.2;

/**
 * Lets the fish's temperament drift with how it is kept, a little each hour, as the design
 * record intends. Time together and kind words over the last day make it bolder and more
 * sociable; a day or more alone, short rations and frights (knocks on the glass that startled
 * it today, and the fear they leave) make it shyer. At the strongest a trait moves about a
 * hundredth a day, so a change shows over weeks, and never further than a fixed reach from the
 * temperament it hatched with. It reads only the world, never its random numbers.
 */
export const driftTraits = (s: WorldState, fish: FishState, h: number, nutrition: number): void => {
  const L = s.ledger;
  const warmth = clamp01(0.75 * channelSaturation(L, 'presence') + 0.5 * channelSaturation(L, 'kind'));
  const neglect = Math.max(clamp01((hoursSinceOwner(s) - 24) / 48), clamp01((0.6 - nutrition) / 0.4));
  const fright = Math.max(clamp01(fish.acuteStress / 0.25), clamp01((L.startlesToday ?? 0) / 6));
  const step = (TRAIT_DRIFT_PER_DAY * h) / 24;
  const move = (k: keyof Traits, by: number): void => shiftTrait(fish, k, clamp(by, -1, 1) * step);
  move('boldness', warmth - neglect - fright);
  // Company makes it seek company; being left alone does not make it want company less.
  move('sociability', warmth);
  // A tank that has stayed the same for many days dulls its curiosity, slowly.
  const unchangedDays = (s.simTime - Math.max(L.lastDecorAt ?? fish.bornAt, fish.bornAt)) / 86_400_000;
  if (unchangedDays > CURIOSITY_STALE_DAYS) move('curiosity', -0.5);
};

/**
 * Moves a trait by `by`, never further than its reach from the temperament the fish hatched
 * with. A trait already outside its reach (an older save, a developer's change) is only
 * drawn back toward it.
 */
const shiftTrait = (fish: FishState, k: keyof Traits, by: number): void => {
  const born = fish.genes.traits;
  const lo = Math.max(0.05, born[k] - TRAIT_DRIFT_REACH);
  const hi = Math.min(0.95, born[k] + TRAIT_DRIFT_REACH);
  const v = fish.traits[k] + by;
  fish.traits[k] = v < lo ? Math.max(v, Math.min(fish.traits[k], lo)) : v > hi ? Math.min(v, Math.max(fish.traits[k], hi)) : v;
};

/** Days a tank may stay the same before the fish's curiosity begins to dull. */
export const CURIOSITY_STALE_DAYS = 5;
/** How much each new thing the fish meets, a wish it took or a new decoration, wakes its curiosity. */
export const CURIOSITY_BUMP = 0.02;

/** Something new came into the fish's life: its curiosity grows a little, within the reach of the drift. */
export const meetNew = (s: WorldState): void => {
  const fish = s.fish;
  if (fish?.alive) shiftTrait(fish, 'curiosity', CURIOSITY_BUMP);
};

const mutate = (s: WorldState, traits: Traits): Traits => {
  const t = { ...traits };
  for (const k of Object.keys(t) as (keyof Traits)[]) t[k] = clamp(t[k] + range(s.rng, -0.1, 0.1), 0.05, 0.95);
  return t;
};

const layEggFrom = (s: WorldState, fish: FishState): void => {
  const seed = int(s.rng, 1, 1e9);
  const genes: Genes = {
    seed,
    // The body, the face and the markings come from the parent's, mixed by a generator of the
    // egg's own, so the world's random numbers run as they did before eggs carried a genome.
    genome: inheritGenome(genomeOf(fish.genes), seed),
    traits: mutate(s, fish.traits),
    generation: fish.genes.generation + 1,
    parentName: fish.name || null,
  };
  s.fish = null;
  s.generation = genes.generation;
  s.egg = { genes, progress: 0, fx: clamp(fish.lastFx, 0.1, 0.9), laidAt: s.simTime };
  emit(s, 'egg', 'AN EGG REMAINS WHERE IT RESTED.');
};

const stepEgg = (s: WorldState, h: number): void => {
  const egg = s.egg;
  if (!egg) return;
  const ok = s.water.ammonia < 0.5 && s.water.nitrite < 1;
  egg.progress = Math.min(1, egg.progress + (h / EGG_HOURS) * (ok ? 1 : 0.4));
  if (egg.progress >= 1) {
    s.fish = newFish(s, egg);
    s.egg = null;
    // The owner's games stay, and the new fish learns each of them from the start.
    for (const g of s.taught) {
      g.skill = 0;
      g.lessons = 0;
      g.told = 0;
      g.lastPractised = s.simTime;
    }
    emit(s, 'hatch', 'THE EGG HATCHED.');
  }
};

const stepChemistry = (s: WorldState, h: number, fishWaste: number): void => {
  const w = s.water;
  const V = tankTier(s).volume;
  const light = isLightOn(s) ? 1 : 0;

  const rot = w.detritus * (1 - Math.exp(-h / 10));
  w.detritus -= rot;
  const made = (fishWaste + rot * 8) / V;
  w.ammonia += made;
  s.ledger.ammoniaMade += made;

  const fA = w.ammonia / (0.15 + w.ammonia);
  const convA = Math.min(w.ammonia, w.aob * 0.15 * fA * h);
  w.ammonia -= convA;
  w.nitrite += convA;
  w.aob = clamp(w.aob + w.aob * (0.12 * fA - 0.03) * h, 0.01, 6);

  const fN = w.nitrite / (0.15 + w.nitrite);
  const convN = Math.min(w.nitrite, w.nob * 0.15 * fN * h);
  w.nitrite -= convN;
  w.nitrate += convN;
  s.ledger.nitrateMade += convN;
  w.nob = clamp(w.nob + w.nob * (0.12 * fN - 0.03) * h, 0.01, 6);

  const biomass = s.plants.reduce((a, p) => a + Math.min(p.growth, 1.6) * p.health * plantMass[p.species], 0);
  const scale = 40 / V;
  const taken = Math.min(w.nitrate, 0.012 * biomass * light * (w.nitrate / (w.nitrate + 5)) * scale * h);
  w.nitrate -= taken;
  s.ledger.nitrateTaken += taken;
  w.ammonia -= Math.min(w.ammonia, 0.004 * biomass * light * (w.ammonia / (w.ammonia + 0.5)) * scale * h);

  const cover = plantCover(s);
  const snailSize = s.snails.reduce((a, n) => a + n.size, 0);
  // Algae thrives on nitrate beyond what the plants use, and plants shade it out.
  const grow = 0.03 * light * clamp((w.nitrate - 10) / 40, 0, 1.5) * (1.4 - 0.8 * clamp01(cover / 0.5));
  const graze = 0.0006 * snailSize;
  w.algae = clamp(w.algae + w.algae * (grow - 0.004 - graze) * h, 0.01, 1);
};

/** Warns the owner once when a reading crosses into harm, and again only after it has recovered. */
const checkWarnings = (s: WorldState): void => {
  const w = s.water;
  const warn = s.warnings;
  const rules: { key: keyof WorldState['warnings']; on: boolean; off: boolean; text: string }[] = [
    { key: 'ammonia', on: w.ammonia > 0.25, off: w.ammonia < 0.12, text: 'AMMONIA IS RISING. THE WATER NEEDS CHANGING.' },
    { key: 'nitrite', on: w.nitrite > 0.5, off: w.nitrite < 0.25, text: 'NITRITE IS HIGH. THE FILTER IS STRUGGLING.' },
    { key: 'nitrate', on: w.nitrate > 40, off: w.nitrate < 25, text: 'THE WATER IS GROWING STALE. CHANGE SOME OF IT.' },
    { key: 'algae', on: w.algae > 0.3, off: w.algae < 0.15, text: 'ALGAE IS CLOUDING THE GLASS.' },
  ];
  for (const r of rules) {
    if (!warn[r.key] && r.on) {
      warn[r.key] = true;
      emit(s, 'care', r.text);
      turningPoint(s, `warning:${r.key}`, r.text);
    } else if (warn[r.key] && r.off) warn[r.key] = false;
  }
};

const stepPlants = (s: WorldState, h: number): void => {
  const w = s.water;
  const light = isLightOn(s) ? 1 : 0;
  // The substrate feeds the roots a little even when the water holds no nitrate.
  const nutrient = clamp(0.4 + w.nitrate / 12, 0, 1.6);
  const cover = plantCover(s);
  const tier = tankTier(s);
  const rate: Record<PlantSpecies, number> = { stem: 1.3, sword: 0.8, carpet: 1 };
  const born: Plant[] = [];
  const dead: number[] = [];
  for (const p of s.plants) {
    p.growth = Math.min(1.6, p.growth + 0.006 * light * nutrient * p.health * rate[p.species] * h);
    // Plants decline when crowded or smothered by algae.
    const decline = (cover > 1 ? 0.003 : 0) + (w.algae > 0.45 ? 0.006 * (w.algae - 0.45) * 4 : 0);
    p.health = clamp01(p.health + (decline > 0 ? -decline : 0.003) * h);
    if (p.health <= 0) {
      dead.push(p.id);
      continue;
    }
    if (s.plants.length + born.length >= tier.maxPlants) continue;
    if (p.species === 'carpet' && p.growth > 0.8 && chance(s.rng, 0.01 * h * nutrient)) {
      born.push(spawnNear(s, 'carpet', p.fx + (chance(s.rng, 0.5) ? 1 : -1) * range(s.rng, 0.03, 0.07), p.z));
    } else if (p.species === 'stem' && p.growth > 1.2 && chance(s.rng, 0.004 * h * nutrient)) {
      // A cutting drifts and roots anywhere, in either layer.
      const cutting = spawnNear(s, 'stem', range(s.rng, 0.05, 0.95), 0);
      if (!cutting.front && cutting.seed % 3 === 0) cutting.z = 1;
      born.push(cutting);
    } else if (p.species === 'sword' && p.growth > 1.1 && chance(s.rng, 0.002 * h * nutrient)) {
      born.push(spawnNear(s, 'sword', p.fx + range(s.rng, -0.08, 0.08), p.z));
    }
  }
  if (dead.length) {
    for (const id of dead) {
      const p = s.plants.find((q) => q.id === id);
      if (p) w.detritus += p.growth * 0.4;
    }
    s.plants = s.plants.filter((p) => !dead.includes(p.id));
    emit(s, 'plant', dead.length > 1 ? `${dead.length} PLANTS DIED.` : 'A PLANT DIED.');
  }
  if (born.length) {
    s.plants.push(...born);
    emit(s, 'plant', born.length > 1 ? 'NEW PLANTS TOOK ROOT.' : 'A NEW PLANT TOOK ROOT.');
  }
};

const spawnNear = (s: WorldState, species: PlantSpecies, fx: number, z: number): Plant => {
  const p: Plant = {
    id: newId(s),
    species,
    fx: clamp(fx, 0.03, 0.97),
    seed: int(s.rng, 1, 1e9),
    growth: 0.12,
    health: 1,
    front: chance(s.rng, 0.3),
    z: 0,
  };
  // A runner roots in its parent's layer; a plant in front of the fish is always in the front layer.
  p.z = p.front ? 0 : z;
  return p;
};

/** Along its path per second at normal time: a third of a pixel or so, so a snail visibly creeps and crosses the floor in minutes. */
const SNAIL_SPEED = 0.0009;
/** A full change of layer takes a minute, about as fast as it crawls; the snail is drawn in the other layer after half. */
const SNAIL_Z_RATE = 0.017;
/** How far ahead along its path a snail looks for another: far enough to change layer before they meet. */
const SNAIL_AHEAD = 0.09;

/** Whether a snail is pulled into its shell now. */
export const retracted = (s: WorldState, n: Snail): boolean => s.simTime < (n.retractedUntil ?? 0);

/**
 * A fish nudged a snail with its snout. The snail pulls into its shell and stays put for some
 * seconds, by its id and the clock rather than the dice; it comes to no harm. A fish that nudges
 * often makes the snails wary, and wary snails keep to the far glass at the back. Returns
 * whether the nudge landed: a snail already in its shell is left alone.
 */
export const nudgeSnail = (s: WorldState, id: number): boolean => {
  // The fish nudges a companion as it nudges a snail.
  if (!s.snails.some((x) => x.id === id)) return nudgeCompanion(s, id);
  const n = s.snails.find((x) => x.id === id);
  const fish = s.fish;
  if (!n || !fish?.alive || retracted(s, n)) return false;
  n.retractedUntil = s.simTime + (8 + 10 * hashUnit(`${n.id}|tuck|${Math.floor(s.simTime / 1000)}`)) * 1000;
  fish.habits.nudges += 1;
  s.snailWary = Math.min(1, (s.snailWary ?? 0) + 0.2);
  if (s.snailWary > 0.5 && n.zTarget < 0.5 && laneFree(s, n, 1)) n.zTarget = 1;
  return true;
};

/** Each snail keeps its own pace, from its id rather than the dice, so snails crawling together drift apart. */
const snailSpeed = (n: Snail): number => SNAIL_SPEED * (0.85 + 0.3 * ((n.id * 0.6180339887) % 1));
const laneOf = (n: Snail): Layer => (n.zTarget > 0.5 ? 1 : 0);
const laneFree = (s: WorldState, n: Snail, lane: Layer): boolean =>
  !s.snails.some((o) => o !== n && laneOf(o) === lane && Math.abs(o.p - n.p) < SNAIL_AHEAD);

/**
 * Two snails in the same layer that are closing on each other do not push
 * through each other: before they touch, the one that is moving (the smaller,
 * if both are; the faster, if one catches the other up) slides to the other
 * layer, if that is clear, and passes in front of or behind the other. A snail
 * already changing layer is left to finish.
 */
const passSnails = (s: WorldState): void => {
  const list = s.snails;
  const decided = new Set<number>();
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      if (laneOf(a) !== laneOf(b) || decided.has(a.id) || decided.has(b.id)) continue;
      if (Math.abs(a.z - a.zTarget) > 0.05 || Math.abs(b.z - b.zTarget) > 0.05) continue;
      const gap = b.p - a.p;
      if (Math.abs(gap) > SNAIL_AHEAD) continue;
      const va = s.simTime < a.pauseUntil || retracted(s, a) ? 0 : a.dir * snailSpeed(a);
      const vb = s.simTime < b.pauseUntil || retracted(s, b) ? 0 : b.dir * snailSpeed(b);
      // Closing in, or already on top of each other.
      if (gap * (va - vb) <= 0 && Math.abs(gap) > 0.006) continue;
      const first = va === 0 ? b : vb === 0 ? a : Math.sign(va) !== Math.sign(vb) ? (a.size <= b.size ? a : b) : Math.abs(va) > Math.abs(vb) ? a : b;
      const other = first === a ? b : a;
      const lane: Layer = laneOf(first) === 1 ? 0 : 1;
      const mover = laneFree(s, first, lane) ? first : laneFree(s, other, lane) ? other : null;
      if (!mover) continue;
      mover.zTarget = lane;
      decided.add(a.id);
      decided.add(b.id);
    }
};

const stepSnails = (s: WorldState, dt: number, h: number): void => {
  const w = s.water;
  if (s.snailWary) s.snailWary = s.snailWary < 1e-4 ? 0 : s.snailWary * Math.exp(-h / 48);
  const tier = tankTier(s);
  const total = s.snails.reduce((a, n) => a + n.size, 0) || 1;
  const algaeEaten = w.algae * 0.0006 * total * h;
  const detritusEaten = Math.min(w.detritus, 0.004 * total * h);
  w.detritus -= detritusEaten;
  const babies: number[] = [];
  const dead: number[] = [];
  for (const n of s.snails) {
    const share = n.size / total;
    n.food = clamp01(n.food + (algaeEaten * 300 + detritusEaten * 4) * share - 0.003 * h);
    n.starving = n.food <= 0.001 ? n.starving + h : Math.max(0, n.starving - h);
    if (n.starving > 72) {
      dead.push(n.id);
      continue;
    }
    n.size = Math.min(1, n.size + 0.004 * n.food * h);
    if (n.food > 0.6 && n.size > 0.6 && s.snails.length + babies.length < tier.maxSnails && chance(s.rng, 0.004 * h)) {
      n.food -= 0.25;
      babies.push(n.p);
    }
    // Pulled into its shell after a nudge, it stays where it is until it dares come out.
    if (retracted(s, n)) continue;
    // A snail changing layer glides across in a few minutes.
    if (n.z !== n.zTarget) n.z = n.zTarget > n.z ? Math.min(n.zTarget, n.z + SNAIL_Z_RATE * dt) : Math.max(n.zTarget, n.z - SNAIL_Z_RATE * dt);
    if (s.simTime < n.pauseUntil) continue;
    n.p += n.dir * snailSpeed(n) * dt;
    if (n.p < 0) {
      n.p = 0;
      n.dir = 1;
    } else if (n.p > 1) {
      n.p = 1;
      n.dir = -1;
    }
    if (chance(s.rng, 0.0008 * dt)) {
      n.pauseUntil = s.simTime + range(s.rng, 30, 300) * 1000;
      if (chance(s.rng, 0.5)) n.dir = n.dir === 1 ? -1 : 1;
      // Now and then a resting snail wanders to the other layer; the hour and its id decide, not the dice.
      // Snails grown wary of a fish that nudges them stay on the far glass at the back.
      const wary = (s.snailWary ?? 0) > 0.5;
      if ((n.id + Math.floor(s.simTime / 3_600_000)) % 5 === 0 && !(wary && n.zTarget > 0.5)) n.zTarget = n.zTarget > 0.5 ? 0 : 1;
    }
  }
  passSnails(s);
  if (dead.length) {
    w.detritus += 0.05 * dead.length;
    s.snails = s.snails.filter((n) => !dead.includes(n.id));
    emit(s, 'snail', 'A SNAIL DIED.');
  }
  for (const p of babies) {
    addSnail(s, clamp(p + range(s.rng, -0.02, 0.02), 0, 1), 0.25, 0.3);
    emit(s, 'snail', 'A BABY SNAIL APPEARED.');
  }
};

// ---------------------------------------------------------------- owner actions

const recordFeedTime = (s: WorldState): void => {
  const b = Math.floor(hourOfDay(s)) % 24;
  s.ledger.feedHours[b] += 1;
  s.ledger.feedHours[(b + 1) % 24] += 0.25;
  s.ledger.feedHours[(b + 23) % 24] += 0.25;
};

/** The owner drops a pinch of food at a horizontal position. */
/** Drops a pinch of food; `look` makes it a food the fish wished for, by wish id. */
export const dropFood = (s: WorldState, fx: number, look?: number): string | null => {
  // Only a food the fish wished for can be dropped as one; anything else falls as flakes.
  if (look !== undefined && !s.wishes.some((w) => w.id === look && w.kind === 'food')) look = undefined;
  const growth = s.fish?.growth ?? 0;
  const stageIdx = s.fish ? STAGES.indexOf(s.fish.stage) : 0;
  // Flakes fall as a pinch of crumbs; a wished food, each piece as big as a drawing, falls as two or
  // three pieces spread wider, so they do not pile on one another as they sink. The meal is the same.
  const count = look !== undefined ? 2 + Math.floor(stageIdx / 2) : 3 + stageIdx;
  // Live food falls as it lives: a fly floats on the surface a long while, the rest set off at once.
  const live = look !== undefined ? s.wishes.find((w) => w.id === look)?.live : undefined;
  const spread = look !== undefined ? 0.09 : 0.035;
  const value = mealSize(growth) / count;
  for (let i = 0; i < count; i++) {
    s.pellets.push({
      id: newId(s),
      fx: clamp(fx + range(s.rng, -spread, spread), 0.03, 0.97),
      fy: 0,
      vy: range(s.rng, 0.025, 0.045),
      value,
      floatUntil: s.simTime + range(s.rng, 2000, 9000),
      settledAt: null,
      ...(look !== undefined ? { look } : {}),
      ...(live ? { live, born: s.simTime } : {}),
    });
  }
  recordFeedTime(s);
  s.ledger.feedFx = s.ledger.feedFx * 0.7 + clamp(fx, 0, 1) * 0.3;
  s.ledger.foodDropped += value * count;
  logCare(s, 'feed', value * count);
  if (s.fish?.alive) {
    const hungry = s.fish.stomach < capacity(s.fish.growth) * 0.55;
    const spaced = s.simTime - s.ledger.lastMealReward > 3 * 3_600_000;
    if (hungry && spaced && s.ledger.pearlMealsToday < 3) {
      s.ledger.pearlMealsToday += 1;
      s.ledger.lastMealReward = s.simTime;
      grantPearls(s, 1, 'meal');
      return 'A WELL-TIMED MEAL. +1 PEARL.';
    }
  }
  return null;
};

/** The fish's body reports that it reached a pellet; returns whether it ate it. */
export const eatPellet = (s: WorldState, id: number): boolean => {
  const fish = s.fish;
  if (!fish?.alive) return false;
  const i = s.pellets.findIndex((p) => p.id === id);
  if (i < 0) return false;
  if (fish.stomach >= eatingLimit(fish)) return false;
  const pellet = s.pellets[i];
  s.pellets.splice(i, 1);
  eat(s, fish, pellet.value);
  // Food the fish wished for feeds like flakes, and once a day it warms the bond a little.
  if (pellet.look !== undefined && s.ledger.treatDay !== dayIndexOf(s)) {
    s.ledger.treatDay = dayIndexOf(s);
    fish.bond = clamp01(fish.bond + 0.02);
    settleWant(s);
  }
  return true;
};

const eat = (s: WorldState, fish: FishState, amount: number): void => {
  s.ledger.foodEaten += amount;
  const cap = capacity(fish.growth);
  const before = fish.stomach;
  fish.stomach += amount;
  const over = Math.max(0, fish.stomach - Math.max(cap, before));
  s.ledger.foodOver += over;
  if (over > 0) fish.illness.swimBladder = clamp01(fish.illness.swimBladder + (over / mealSize(fish.growth)) * 0.25);
  fish.bond = clamp01(fish.bond + 0.004);
};

/** Food that reaches the stomach directly; used by automatic care and tests. */
export const feedDirect = (s: WorldState, amount: number): void => {
  if (!s.fish?.alive) return;
  s.ledger.foodDropped += amount;
  eat(s, s.fish, amount);
};

/** A treat in a lesson is a tiny bite: this share of a meal. Eight in a lesson come to under a third of a meal. */
export const TREAT_SHARE = 0.04;

/**
 * Drops a treat in a lesson beside the fish, at fx across the tank and fy down the water: a tiny
 * food item that sinks at once and that the fish may eat. It is not a meal, so it earns no pearl
 * and teaches no feeding time; one it leaves rots into the water like any food. Returns its id.
 */
export const dropTreat = (s: WorldState, fx: number, fy: number): number | null => {
  if (!s.fish?.alive) return null;
  const value = mealSize(s.fish.growth) * TREAT_SHARE;
  const id = newId(s);
  s.pellets.push({ id, fx: clamp(fx, 0.03, 0.97), fy: clamp(fy, 0, 1), vy: 0.03, value, floatUntil: s.simTime, settledAt: null });
  s.ledger.foodDropped += value;
  return id;
};

export const wantsFood = (s: WorldState): boolean => !!s.fish?.alive && s.fish.stomach < eatingLimit(s.fish);

export const waterChange = (s: WorldState, auto = false): string => {
  const w = s.water;
  logCare(s, 'water', undefined, `${auto ? 'AUTO ' : ''}NO3 ${w.nitrate.toFixed(1)}>${(w.nitrate * 0.7).toFixed(1)}`, auto);
  const dirty = w.nitrate > 15 || w.ammonia > 0.25 || w.nitrite > 0.4;
  s.ledger.nitrateChanged += w.nitrate * 0.3;
  s.ledger.waterChanges += 1;
  w.ammonia *= 0.7;
  w.nitrite *= 0.7;
  w.nitrate *= 0.7;
  w.detritus *= 0.9;
  if (s.fish?.alive) s.fish.acuteStress = clamp01(s.fish.acuteStress + 0.05);
  if (dirty && s.simTime - s.ledger.lastWaterReward > 2 * 86_400_000) {
    s.ledger.lastWaterReward = s.simTime;
    grantPearls(s, 2, 'water');
    return 'CHANGED 30% OF THE WATER. +2 PEARLS.';
  }
  return 'CHANGED 30% OF THE WATER.';
};

export const vacuumGravel = (s: WorldState, auto = false): string => {
  const w = s.water;
  logCare(s, 'vacuum', undefined, `${auto ? 'AUTO ' : ''}DEBRIS ${w.detritus.toFixed(2)}>${(w.detritus * 0.25).toFixed(2)}`, auto);
  const settled = s.pellets.filter((p) => p.settledAt !== null);
  const removed = settled.reduce((a, p) => a + p.value, 0);
  s.ledger.foodVacuumed += removed;
  s.pellets = s.pellets.filter((p) => p.settledAt === null);
  const worth = w.detritus + removed > 0.5;
  w.detritus *= 0.25;
  // The vacuum levels the fish's mounds; it will start again.
  const levelled = s.mounds.length > 0;
  s.mounds = [];
  const and = levelled ? ' AND LEVELLED THE MOUNDS' : '';
  if (worth) {
    grantPearls(s, 1, 'vacuum');
    return `VACUUMED THE GRAVEL${and}. +1 PEARL.`;
  }
  return `VACUUMED THE GRAVEL${and}.`;
};

export const wipeGlass = (s: WorldState, auto = false): string => {
  logCare(s, 'wipe', undefined, `${auto ? 'AUTO ' : ''}ALGAE ${s.water.algae.toFixed(2)}>${Math.max(0.01, s.water.algae * 0.35).toFixed(2)}`, auto);
  const worth = s.water.algae > 0.15;
  s.water.algae = Math.max(0.01, s.water.algae * 0.35);
  if (worth) {
    grantPearls(s, 1, 'wipe');
    return 'WIPED THE ALGAE OFF THE GLASS. +1 PEARL.';
  }
  return 'WIPED THE GLASS.';
};

/** The layout revision of saves this build writes. */
export const SCHEMA = 2;
/** How many things the store holds. */
export const STORE_LIMIT = 12;

/** Whether a wished decoration has an opening a fish can swim into. */
export const wishHasHole = (s: WorldState, wishId: number | undefined): boolean =>
  !!s.wishes.find((w) => w.id === wishId)?.sprite.some((row) => row.includes('o'));

/** How much cover the decorations give: rocks, caves and wished things standing in the tank count; things on the glass do not. */
export const coverCount = (s: WorldState): number =>
  s.decor.reduce((a, d) => a + (d.kind !== 'wish' ? 1 : s.wishes.find((w) => w.id === d.wishId)?.kind === 'decor' ? 1 : 0), 0);

/** Caves and wished homes stand at the back, where the fish goes into them, and so do tall corals. */
const holeLayer = (s: WorldState, kind: string, wishId: number | undefined, z: number): Layer =>
  kind === 'cave' || (kind === 'wish' && (wishHasHole(s, wishId) || coralAtBack(s.wishes.find((w) => w.id === wishId)))) ? 1 : layerOf(z);

/**
 * How the owner placed a decoration: its size and turn, and, for a rock bought from the shop,
 * the seed and scale of the rock they saw while placing it.
 */
export interface DecorLook {
  size?: number;
  angle?: number;
  seed?: number;
  scale?: number;
}

/** A size and a turn worth keeping on a decoration: an unchanged one is left off. */
export const lookOf = (look: DecorLook): { size?: number; angle?: number } => {
  const out: { size?: number; angle?: number } = {};
  if (look.size !== undefined && Number.isFinite(look.size) && Math.abs(look.size - 1) > 1e-3) out.size = clamp(look.size, 0.5, 2.5);
  if (look.angle !== undefined && Number.isFinite(look.angle)) {
    const a = Math.atan2(Math.sin(look.angle), Math.cos(look.angle));
    if (Math.abs(a) > 1e-3) out.angle = a;
  }
  return out;
};

/** The layer a decoration of this kind stands in when put down at z: caves, homes and tall corals at the back, hung things on the back glass. */
export const decorLayer = (s: WorldState, kind: string, wishId: number | undefined, z: number): Layer => {
  if (kind === 'wish' && s.wishes.find((w) => w.id === wishId)?.kind === 'thing') return 1;
  return holeLayer(s, kind, wishId, z);
};

/**
 * Moves, resizes or turns a decoration already in the tank, as the owner arranges it: where
 * across it stands, its layer (caves, homes and tall corals keep to the back), its height on the
 * back glass for a hung thing, its size and its turn.
 */
export const adjustDecor = (s: WorldState, id: number, to: { fx: number; z: number; lift?: number } & DecorLook): string => {
  const d = s.decor.find((x) => x.id === id);
  if (!d) return 'THERE IS NOTHING THERE TO MOVE.';
  const wish = d.kind === 'wish' ? s.wishes.find((w) => w.id === d.wishId) : undefined;
  const coral = coralTypeOf(wish);
  const layer = decorLayer(s, d.kind, d.wishId, to.z);
  if (coral && layer !== d.z && !coralFits(s, coral, layer)) return NO_FLOOR;
  d.fx = clamp(to.fx, 0.08, 0.92);
  d.z = layer;
  if (wish?.kind === 'thing') d.lift = clamp(to.lift ?? d.lift ?? 0.5, 0.15, 0.8);
  delete d.size;
  delete d.angle;
  if (!coral) Object.assign(d, lookOf({ size: to.size, angle: to.angle }));
  s.ledger.lastDecorAt = s.simTime;
  const label = itemLabel(s, d);
  logCare(s, 'arrange', undefined, `MOVED ${label}`);
  return `THE ${label} STANDS THERE NOW.`;
};

/** The name a stored or placed thing goes by in messages. */
export const itemLabel = (s: WorldState, item: { kind: string; wishId?: number; species?: PlantSpecies }): string => {
  if (item.kind === 'wish') return s.wishes.find((w) => w.id === item.wishId)?.name ?? 'THING';
  if (item.kind === 'plant') return `${(item.species ?? 'plant').toUpperCase()} CUTTING`;
  return item.kind === 'cave' ? 'CAVE' : 'ROCK';
};

/**
 * Takes a rock, the cave or a wished thing out of the tank and keeps it to be
 * placed again. The cave and each wished thing exist once, so the store always
 * takes them; a plain rock taken out of a tank whose store is full is thrown
 * away, as a lifted plant goes to compost. So a full store never locks the tank.
 */
export const removeDecor = (s: WorldState, id: number): string => {
  const d = s.decor.find((x) => x.id === id);
  if (!d) return 'THERE IS NOTHING THERE TO TAKE OUT.';
  const cover = coverCount(s);
  // Rocks and homes are cover; the fish feels the loss when the tank has fewer than two.
  const lessCover = () => (coverCount(s) < Math.min(2, cover) ? ' THE FISH HAS LESS COVER NOW.' : '');
  if (s.stored.length >= STORE_LIMIT && d.kind === 'rock') {
    s.decor = s.decor.filter((x) => x.id !== id);
    logCare(s, 'arrange', undefined, 'THREW AWAY A ROCK');
    return `THE STORE IS FULL, SO THE ROCK WAS THROWN AWAY.${lessCover()}`;
  }
  s.decor = s.decor.filter((x) => x.id !== id);
  const item = {
    kind: d.kind,
    seed: d.seed,
    scale: d.scale,
    ...(d.wishId !== undefined ? { wishId: d.wishId } : {}),
    ...(d.lift !== undefined ? { lift: d.lift } : {}),
    ...(d.size !== undefined ? { size: d.size } : {}),
    ...(d.angle !== undefined ? { angle: d.angle } : {}),
  };
  s.stored.push(item);
  const label = itemLabel(s, item);
  logCare(s, 'arrange', undefined, `TOOK OUT ${label}`);
  return `TOOK OUT THE ${label}. IT WAITS IN THE SHOP.${lessCover()}`;
};

/** Lifts a plant out to move it; it waits in the store as it was. */
export const removePlant = (s: WorldState, id: number): string => {
  const p = s.plants.find((q) => q.id === id);
  if (!p) return 'THERE IS NO PLANT THERE.';
  s.plants = s.plants.filter((q) => q.id !== id);
  if (s.stored.length >= STORE_LIMIT) {
    // No room to keep it: it goes to compost, and rots like trimmings.
    s.water.detritus += p.growth * 0.4;
    logCare(s, 'arrange', undefined, `COMPOSTED ${p.species.toUpperCase()}`);
    return `THE STORE IS FULL, SO THE ${p.species.toUpperCase()} PLANT WENT TO COMPOST.`;
  }
  s.stored.push({ kind: 'plant', seed: p.seed, scale: 1, species: p.species, growth: p.growth, health: p.health });
  logCare(s, 'arrange', undefined, `LIFTED ${p.species.toUpperCase()}`);
  return `LIFTED THE ${p.species.toUpperCase()} PLANT. IT WAITS IN THE SHOP.`;
};

/**
 * Places a stored thing again, for free; fx is where across the tank, z its
 * layer, lift its height on the back glass for a hung thing. Caves and homes
 * always stand at the back; a hung thing keeps its old height unless given one.
 */
export const placeStored = (s: WorldState, index: number, fx: number, z: number, lift?: number, look: DecorLook = {}): { ok: boolean; text: string } => {
  const item = s.stored[index];
  if (!item) return { ok: false, text: 'THAT IS NO LONGER STORED.' };
  const label = itemLabel(s, item);
  let back = layerOf(z) === 1;
  if (item.kind === 'plant') {
    if (s.plants.length >= tankTier(s).maxPlants) return { ok: false, text: 'THE TANK HAS NO ROOM FOR MORE PLANTS.' };
    s.stored.splice(index, 1);
    const p = addPlant(s, item.species ?? 'stem', fx, Math.max(0.12, item.growth ?? 0.15), back ? false : undefined, back ? 1 : 0);
    p.seed = item.seed;
    p.health = item.health ?? p.health;
  } else {
    if (s.decor.length >= decorLimit(s)) return { ok: false, text: 'THE TANK HAS NO ROOM FOR MORE.' };
    const wish = item.kind === 'wish' ? s.wishes.find((w) => w.id === item.wishId) : undefined;
    const hung = wish?.kind === 'thing';
    const layer: Layer = hung ? 1 : holeLayer(s, item.kind, item.wishId, z);
    back = layer === 1;
    const coral = coralTypeOf(wish);
    if (coral && !coralFits(s, coral, layer)) return { ok: false, text: NO_FLOOR };
    if (coral) plantCoral(s, wish!);
    s.stored.splice(index, 1);
    const height = hung ? clamp(lift ?? item.lift ?? 0.5, 0.15, 0.8) : undefined;
    s.decor.push({
      id: newId(s),
      kind: item.kind,
      fx: clamp(fx, 0.08, 0.92),
      seed: item.seed,
      // A coral grew on while it waited in the shop.
      scale: coral ? coralStageAt(wish!, s.simTime) / CORAL_LAST_STAGE : item.scale,
      z: layer,
      ...(item.wishId !== undefined ? { wishId: item.wishId } : {}),
      ...(height !== undefined ? { lift: height } : {}),
      ...lookOf(coral ? {} : { size: look.size ?? item.size, angle: look.angle ?? item.angle }),
    });
  }
  s.ledger.lastDecorAt = s.simTime;
  settleWant(s);
  logCare(s, 'arrange', undefined, `PLACED ${label}${back ? ' AT THE BACK' : ''}`);
  return { ok: true, text: `PLACED THE ${label}${back ? ' AT THE BACK' : ''}.` };
};

export const trimPlant = (s: WorldState, id: number): string | null => {
  const p = s.plants.find((q) => q.id === id);
  if (!p) return null;
  if (p.growth <= 0.65) return 'THAT PLANT IS SHORT ALREADY.';
  const cut = p.growth - 0.65;
  p.growth = 0.65;
  logCare(s, 'trim', cut, p.species.toUpperCase());
  s.water.detritus += cut * 0.3;
  if (cut > 0.35) {
    grantPearls(s, 1, 'trim');
    return 'TRIMMED AN OVERGROWN PLANT. +1 PEARL.';
  }
  return 'TRIMMED A PLANT.';
};

export const nextTankPrice = (s: WorldState): number | null => TANK_TIERS[s.tankTier + 1]?.price ?? null;

export const priceOf = (s: WorldState, id: ShopId): number | null => {
  if (id === 'tank') return nextTankPrice(s);
  return SHOP_ITEMS.find((i) => i.id === id)?.price ?? null;
};

/** How many rocks, caves and wished things the tank holds. */
export const decorLimit = (s: WorldState): number => 4 + s.tankTier;

/** Buys an item; fx is where it goes across the tank and z its layer (0 front, 1 back). */
export const buy = (s: WorldState, id: ShopId, fx = 0.5, z = 0, look: DecorLook = {}): { ok: boolean; text: string } => {
  // The price is read before buying: a tank upgrade changes the price of the next one.
  const price = priceOf(s, id);
  const result = buyItem(s, id, fx, z, look);
  if (result.ok) {
    logCare(s, 'buy', price ?? undefined, id.toUpperCase());
    s.ledger.pearlsSpent += price ?? 0;
    if (id === 'rock' || id.startsWith('seed-')) {
      s.ledger.lastDecorAt = s.simTime;
      settleWant(s);
      meetNew(s);
    }
  }
  return result;
};

const buyItem = (s: WorldState, id: ShopId, fx: number, z: number, look: DecorLook = {}): { ok: boolean; text: string } => {
  const price = priceOf(s, id);
  if (price === null) return { ok: false, text: 'NOT AVAILABLE.' };
  if (s.pearls < price) return { ok: false, text: `YOU NEED ${price} PEARLS.` };
  const tier = tankTier(s);
  switch (id) {
    case 'seed-stem':
    case 'seed-sword':
    case 'seed-carpet': {
      if (s.plants.length >= tier.maxPlants) return { ok: false, text: 'THE TANK HAS NO ROOM FOR MORE PLANTS.' };
      addPlant(s, id.slice(5) as PlantSpecies, fx, 0.15, z > 0.5 ? false : undefined, z > 0.5 ? 1 : 0);
      s.pearls -= price;
      return { ok: true, text: z > 0.5 ? 'PLANTED AT THE BACK.' : 'PLANTED.' };
    }
    case 'rock': {
      if (s.decor.length >= decorLimit(s)) return { ok: false, text: 'THE TANK HAS NO ROOM FOR MORE ROCKS.' };
      s.decor.push({ id: newId(s), kind: 'rock', fx: clamp(fx, 0.08, 0.92), seed: look.seed ?? int(s.rng, 1, 1e9), scale: look.scale ?? range(s.rng, 0.8, 1.3), z: layerOf(z), ...lookOf(look) });
      s.pearls -= price;
      return { ok: true, text: z > 0.5 ? 'PLACED A ROCK AT THE BACK.' : 'PLACED A ROCK.' };
    }
    case 'snail': {
      if (s.snails.length >= tier.maxSnails) return { ok: false, text: 'THE TANK HAS ENOUGH SNAILS.' };
      addSnail(s, range(s.rng, 0.3, 0.7), 0.5, 0.6, s.snails.length % 2);
      s.pearls -= price;
      return { ok: true, text: 'A SNAIL JOINED THE TANK.' };
    }
    case 'medicine': {
      const fish = s.fish;
      if (!fish?.alive) return { ok: false, text: 'THERE IS NO FISH TO TREAT.' };
      fish.illness.ich *= 0.3;
      fish.illness.finrot *= 0.4;
      s.pearls -= price;
      return { ok: true, text: 'MEDICINE ADDED TO THE WATER.' };
    }
    case 'tank': {
      const oldV = tier.volume;
      s.tankTier += 1;
      const newV = tankTier(s).volume;
      const f = oldV / newV;
      s.water.ammonia *= f;
      s.water.nitrite *= f;
      s.water.nitrate *= f;
      s.pearls -= price;
      emit(s, 'care', `MOVED INTO THE ${tankTier(s).name} TANK.`);
      return { ok: true, text: `THE TANK IS NOW ${tankTier(s).name}.` };
    }
  }
};

/**
 * Records a finished mini-game and returns the pearls it earned. Chasing the
 * bubbles trains the fish's speed and agility, by how well the game went.
 */
export const recordGame = (s: WorldState, score: number, fishScore = 0): number => {
  const L = s.ledger;
  const pearls = L.gamesToday < 3 ? Math.min(5, Math.floor(score / 8)) : Math.min(1, Math.floor(score / 16));
  if (s.fish?.alive) practiseFromGame(s.fish.abilities, score, fishScore, L.gamesToday);
  L.gamesToday += 1;
  settleWant(s);
  grantPearls(s, pearls, 'game');
  addToChannel(s, 'play', 1);
  logCare(s, 'game', score);
  if (s.fish?.alive) s.fish.bond = clamp01(s.fish.bond + 0.02);
  return pearls;
};

/** What a fish must be able to do, at least, to leap out of the water: reachable only with practice from games. */
export const LEAP_SPEED = 0.7;
export const LEAP_AGILITY = 0.65;
/** Only a bold and playful fish leaps. */
export const LEAP_TEMPER = 0.5;
/** A leap stays rare: a few a day at most, and hours apart. */
export const LEAPS_PER_DAY = 3;
export const LEAP_COOLDOWN_H = 2;

/**
 * Whether the fish could leap out of the water now: a bold, playful fish whose practised speed and
 * agility are high (an unpractised fish has barely half what it needs), by day, no more than a few
 * times a day and hours apart. The fish itself decides when, and seldom does.
 */
export const leapReady = (s: WorldState): boolean => {
  const fish = s.fish;
  if (!fish?.alive || !isLightOn(s)) return false;
  if (fish.traits.boldness < LEAP_TEMPER || fish.traits.playfulness < LEAP_TEMPER) return false;
  if ((s.ledger.leapsToday ?? 0) >= LEAPS_PER_DAY) return false;
  if (fish.habits.lastLeapAt !== undefined && s.simTime - fish.habits.lastLeapAt < LEAP_COOLDOWN_H * 3_600_000) return false;
  const eff = effectiveAbilities(fish, s.ledger);
  return eff.speed >= LEAP_SPEED && eff.agility >= LEAP_AGILITY;
};

/** The fish leapt out of the water. The first time is something the owner hears about. */
export const recordLeap = (s: WorldState): void => {
  const fish = s.fish;
  if (!fish?.alive) return;
  fish.habits.leaps += 1;
  fish.habits.lastLeapAt = s.simTime;
  s.ledger.leapsToday = (s.ledger.leapsToday ?? 0) + 1;
  if (fish.habits.leaps === 1) {
    emit(s, 'info', `${label(fish)} LEAPT OUT OF THE WATER.`);
    turningPoint(s, 'leap', `${label(fish)} LEAPT OUT OF THE WATER.`);
  }
};

/** The most mounds the fish keeps at once, and what one speck of gravel adds to a mound. */
export const MAX_MOUNDS = 3;
export const SPECK = 0.02;
/** What a building fish adds to its favourite mound in a day of daylight while nobody watches, at most. */
export const MOUND_PER_DAY = 0.06;
/** How near, as a share of the width, a dropped speck must land to a mound to add to it. */
const MOUND_REACH = 0.05;

/**
 * The fish dropped a speck of gravel it carried at fx in layer z: it adds to the mound there, or
 * starts a new one if the tank has fewer than MAX_MOUNDS, or else goes on the nearest in that layer.
 * A mound grows over days, not minutes.
 */
export const dropSpeck = (s: WorldState, fx: number, z: number): void => {
  const fish = s.fish;
  if (!fish?.alive) return;
  const layer = layerOf(z);
  fx = clamp(fx, 0.04, 0.96);
  const same = s.mounds.filter((m) => m.z === layer);
  const nearest = same.reduce<Mound | null>((a, m) => (!a || Math.abs(m.fx - fx) < Math.abs(a.fx - fx) ? m : a), null);
  if (nearest && (Math.abs(nearest.fx - fx) < MOUND_REACH || s.mounds.length >= MAX_MOUNDS)) nearest.size = Math.min(1, nearest.size + SPECK);
  else if (s.mounds.length < MAX_MOUNDS) s.mounds.push({ fx, z: layer, size: SPECK });
  fish.habits.specks += 1;
};

/** The fish's favourite mound: the biggest it has built. */
export const favouriteMound = (s: WorldState): Mound | null => s.mounds.reduce<Mound | null>((a, m) => (!a || m.size > a.size ? m : a), null);

/** Away from the owner, a fish given to building adds to its favourite mound a little, by day. */
const growMoundAway = (s: WorldState, fish: FishState, h: number): void => {
  const fav = favouriteMound(s);
  if (!fav || !isLightOn(s)) return;
  const builder = clamp01((fish.traits.curiosity + fish.traits.greed) / 2);
  fav.size = Math.min(1, fav.size + (MOUND_PER_DAY * builder * h) / 12);
};

/** The fish rode the bubble stream up to the surface; it learns to, and each ride makes the next more likely. */
export const recordRide = (s: WorldState): void => {
  if (s.fish?.alive) s.fish.habits.rides += 1;
};

/** The fish made a burst of energy on its own, which trains its stamina a little; strength is how full a burst it was. */
export const recordBurst = (s: WorldState, strength = 1): void => {
  if (s.fish?.alive) practiseFromBurst(s.fish.abilities, s.ledger, strength);
};

export const recordTap = (s: WorldState, startled: boolean): void => {
  const fish = s.fish;
  if (!fish?.alive) return;
  fish.acuteStress = clamp01(fish.acuteStress + (startled ? 0.04 : 0.01));
  if (startled) s.ledger.startlesToday = (s.ledger.startlesToday ?? 0) + 1;
};

export const reportFishPosition = (s: WorldState, fx: number): void => {
  if (s.fish) s.fish.lastFx = clamp01(fx);
};

export const nameFish = (s: WorldState, name: string): void => {
  if (!s.fish) return;
  s.fish.name = name.trim().slice(0, 12);
  logCare(s, 'name', undefined, s.fish.name.toUpperCase());
  emit(s, 'info', `YOU NAMED YOUR FISH ${s.fish.name.toUpperCase()}.`);
};

export const stageIndex = (stage: Stage): number => STAGES.indexOf(stage);

/** A short random number for seeding a new world. */
export const freshSeed = (): number => Math.floor(Math.random() * 1e9) + 1;

