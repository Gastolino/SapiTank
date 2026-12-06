/**
 * What the fish has practised: speed, stamina and agility, each a level from 0
 * to 1. Games train speed and agility; the bursts of energy the fish makes on
 * its own train stamina. Every level fades toward nothing without practice, by
 * half in about three weeks, so a fish that stops playing loses its edge over
 * weeks, not days. The owner never sees these numbers: they show only in how
 * the fish moves. The developer report shows them to testers.
 *
 * What the body can do with its practice also depends on its stage and its
 * condition: a fry darts but tires at once, a juvenile has the most energy and
 * the least control, an adult has full power and control, and a behemoth is
 * strong but slow to get going. A hungry, ill or stressed fish has less to give.
 */
import { clamp01 } from '../util/math';
import { hungerOf } from './biology';
import type { Stage } from './constants';
import type { Abilities, FishState, Ledger } from './types';

/** Days for an unpractised level to fall by half. */
export const ABILITY_HALF_LIFE_DAYS = 21;
/** The most stamina a day of the fish's own bursts can add, so it is built over weeks, not in one lively evening. */
export const STAMINA_PER_DAY = 0.025;
/** What one burst adds to stamina, before the daily cap and the diminishing return. */
export const STAMINA_PER_BURST = 0.006;
/** What one game played as well as it can be adds to speed and to agility, before the diminishing return. */
export const GAME_SPEED = 0.08;
export const GAME_AGILITY = 0.07;
/** The score in a game, the owner's plus twice the fish's own, at which it teaches all it can. */
export const GAME_FULL_SCORE = 40;

export const noAbilities = (): Abilities => ({ speed: 0, stamina: 0, agility: 0 });

/** What each stage brings, as a factor on each ability, and how quickly it gets up to speed. */
export const STAGE_ABILITY: Record<Stage, { speed: number; stamina: number; agility: number; accel: number }> = {
  fry: { speed: 0.8, stamina: 0.3, agility: 0.85, accel: 1.4 },
  juvenile: { speed: 0.95, stamina: 1, agility: 0.6, accel: 1.15 },
  adult: { speed: 1, stamina: 0.85, agility: 1, accel: 1 },
  behemoth: { speed: 0.9, stamina: 0.8, agility: 0.75, accel: 0.5 },
};

/** Lets every level fade over h hours without practice. */
export const fadeAbilities = (a: Abilities, h: number): void => {
  const k = Math.pow(0.5, h / (ABILITY_HALF_LIFE_DAYS * 24));
  a.speed *= k;
  a.stamina *= k;
  a.agility *= k;
};

/** A single practised level after h hours without practice: it halves in ABILITY_HALF_LIFE_DAYS, as speed and agility do. */
export const fadeLevel = (level: number, h: number): number => level * Math.pow(0.5, h / (ABILITY_HALF_LIFE_DAYS * 24));

/** Practice with diminishing returns: the nearer a level is to its best, the less a lesson adds. */
const practise = (level: number, gain: number): number => clamp01(level + gain * (1 - level));

/**
 * A finished game trains speed and agility by how well it went: the owner's
 * score and, twice over, the bubbles the fish caught itself. Past the third game
 * of a day a game teaches half as much, so a fish is trained over days.
 */
export const practiseFromGame = (a: Abilities, score: number, fishScore: number, gamesBefore: number): void => {
  const effort = clamp01((Math.max(0, score) + 2 * Math.max(0, fishScore)) / GAME_FULL_SCORE);
  const fresh = gamesBefore < 3 ? 1 : 0.5;
  a.speed = practise(a.speed, GAME_SPEED * effort * fresh);
  a.agility = practise(a.agility, GAME_AGILITY * effort * fresh);
};

/** A burst the fish made on its own trains its stamina a little, up to a cap each day. Returns what it added. */
export const practiseFromBurst = (a: Abilities, ledger: Ledger, strength = 1): number => {
  const left = Math.max(0, STAMINA_PER_DAY - (ledger.staminaToday ?? 0));
  const gain = Math.min(left, STAMINA_PER_BURST * clamp01(strength) * (1 - a.stamina));
  a.stamina = clamp01(a.stamina + gain);
  ledger.staminaToday = (ledger.staminaToday ?? 0) + gain;
  return gain;
};

/** How fit the fish is to use what it has practised, 0 to 1: health, a hungry belly and stress all take from it. */
export const conditionFactor = (fish: FishState, ledger: Ledger): number => {
  const hunger = hungerOf(fish, ledger);
  const stress = clamp01(fish.stress + fish.acuteStress);
  return clamp01((0.3 + 0.7 * fish.health) * (1 - 0.45 * clamp01((hunger - 0.6) / 0.4)) * (1 - 0.4 * stress));
};

export interface EffectiveAbilities {
  speed: number;
  stamina: number;
  agility: number;
  /** How quickly it gets up to speed: the stage's character, a little less when it is out of sorts. */
  accel: number;
  condition: number;
}

/**
 * What the fish can do now, each 0 to about 1: the stage's factor, times its
 * practice (an unpractised fish has a little over a third of what practice
 * gives), times its condition. Behaviour reads these; nothing shows them.
 */
export const effectiveAbilities = (fish: FishState, ledger: Ledger): EffectiveAbilities => {
  const st = STAGE_ABILITY[fish.stage];
  const a = fish.abilities ?? noAbilities();
  const c = conditionFactor(fish, ledger);
  const lift = (p: number) => 0.35 + 0.65 * clamp01(p);
  return {
    speed: st.speed * lift(a.speed) * c,
    stamina: st.stamina * lift(a.stamina) * c,
    agility: st.agility * lift(a.agility) * c,
    accel: st.accel * (0.7 + 0.3 * c),
    condition: c,
  };
};
