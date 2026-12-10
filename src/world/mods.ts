/**
 * Mods: what a wished decoration or thing does, besides how it looks. The mind describes the
 * thing's behaviour in the words below, as data, never as code; this module checks every word
 * and holds every number to its range, and drops anything it does not know. The world acts on
 * the parts that change the fish's life (crumbs of food, calm or unease near the thing); the tank
 * and the fish act on the rest (motion, glow, bubbles, currents, and rules that fire on events).
 *
 * Mods are on only where the build turns them on (the sandbox prototype); elsewhere a judgement
 * that carries one keeps none of it, and a thing saved with one simply has it, harmlessly.
 */
import { clamp, clamp01 } from '../util/math';
import type { Decor, WishItem, WorldState } from './types';

export const MOD_MOTIONS = ['bob', 'sway', 'spin', 'pulse', 'drift'] as const;
export const MOD_DIRS = ['up', 'down', 'left', 'right', 'away', 'toward'] as const;
export const MOD_WHEN = ['near', 'touch', 'tap', 'night', 'day', 'feeding', 'every'] as const;
export const MOD_THEN = ['glow', 'bubbles', 'spin', 'jump', 'flash', 'feed', 'call', 'scare', 'sparkle', 'snow', 'sound', 'dim', 'pearl', 'clean'] as const;
export const MOD_PARTICLES = ['snow', 'sparkle', 'rain'] as const;

export type ModMotion = (typeof MOD_MOTIONS)[number];
export type ModDir = (typeof MOD_DIRS)[number];
export type ModWhen = (typeof MOD_WHEN)[number];
export type ModThen = (typeof MOD_THEN)[number];
export type ModParticles = (typeof MOD_PARTICLES)[number];

export interface ModRule {
  when: ModWhen;
  then: ModThen;
  /** How long what it does lasts, in seconds. */
  seconds: number;
  /** For "every": the seconds between firings, 10 to 600. */
  every?: number;
}

export interface ModSpec {
  /** A motion of its own, drawn only, at a speed from 0 to 1. */
  motion?: { kind: ModMotion; speed: number };
  /** A soft light round it, 0 to 1, brighter by night. */
  glow?: number;
  /** Bubbles rising from its top, 0 to 1 of three a second. */
  bubbles?: number;
  /** It moves the water near it, carrying the fish and the food, 0 to 1. */
  current?: { dir: ModDir; strength: number };
  /** Every so many minutes, 10 to 240, it lets out a crumb of food. */
  feeds?: number;
  /** How it draws the fish, from -1 (keeps it off) to 1 (calls it over now and then). */
  appeal?: number;
  /** Near it the fish grows calmer (above 0) or uneasy (below 0), -1 to 1. */
  calm?: number;
  /** Specks in the water round it or across the tank: snow falling, sparkles about it, rain streaking down; 0 to 1. */
  particles?: { kind: ModParticles; amount: number };
  /** It keeps the water clean, as a filter or a cleaner snail does, 0 to 1. */
  cleans?: number;
  /** It feeds the plants, as a fertiliser does, 0 to 1. */
  grows?: number;
  /** What it does when something happens, at most four rules. */
  rules?: ModRule[];
}

/** The most crumbs mods may let out in a day, all things together, so a mod cannot overfeed the fish. */
export const MOD_CRUMBS_A_DAY = 6;
/** The most pearls mods may give in a day, all things together, and the most one-off cleans. */
export const MOD_PEARLS_A_DAY = 1;
export const MOD_CLEANS_A_DAY = 3;

declare const __MODS__: boolean;
/** Whether this build turns mods on: MODS=1 at build time (see vite.config.ts); never for the site or the server. */
export const MODS_BUILD = typeof __MODS__ !== 'undefined' && __MODS__ === true;

let enabled = false;
/** Turns mods on for this build; off by default, so the live site never acts on one. */
export const setModsEnabled = (on: boolean): void => {
  enabled = on;
};
export const modsEnabled = (): boolean => enabled;

const num = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : undefined);
const pick = <T extends string>(v: unknown, list: readonly T[]): T | undefined => (typeof v === 'string' ? list.find((x) => x === v.toLowerCase()) : undefined);

/**
 * A mod as code accepts it: each part checked and held to its range, unknown parts dropped,
 * nothing kept when nothing is left. Null where mods are off or nothing in it is usable.
 */
export const validMod = (raw: unknown, kind: WishItem['kind']): ModSpec | null => {
  if (!enabled || (kind !== 'decor' && kind !== 'thing')) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const out: ModSpec = {};
  const m = o.motion as Record<string, unknown> | undefined;
  const motion = m && typeof m === 'object' ? pick(m.kind, MOD_MOTIONS) : undefined;
  if (motion) out.motion = { kind: motion, speed: num(m!.speed, 0, 1) ?? 0.5 };
  const glow = num(o.glow, 0, 1);
  if (glow) out.glow = glow;
  const bubbles = num(o.bubbles, 0, 1);
  if (bubbles) out.bubbles = bubbles;
  const c = o.current as Record<string, unknown> | undefined;
  const dir = c && typeof c === 'object' ? pick(c.dir, MOD_DIRS) : undefined;
  const strength = c && typeof c === 'object' ? num(c.strength, 0, 1) : undefined;
  if (dir && strength) out.current = { dir, strength };
  const feeds = num(o.feeds, 10, 240);
  if (feeds) out.feeds = Math.round(feeds);
  const appeal = num(o.appeal, -1, 1);
  if (appeal) out.appeal = appeal;
  const calm = num(o.calm, -1, 1);
  if (calm) out.calm = calm;
  const pa = o.particles as Record<string, unknown> | undefined;
  const pkind = pa && typeof pa === 'object' ? pick(pa.kind, MOD_PARTICLES) : undefined;
  const amount = pa && typeof pa === 'object' ? num(pa.amount, 0, 1) : undefined;
  if (pkind && amount) out.particles = { kind: pkind, amount };
  const cleans = num(o.cleans, 0, 1);
  if (cleans) out.cleans = cleans;
  const grows = num(o.grows, 0, 1);
  if (grows) out.grows = grows;
  if (Array.isArray(o.rules)) {
    const rules: ModRule[] = [];
    for (const r of o.rules.slice(0, 8)) {
      if (!r || typeof r !== 'object') continue;
      const rr = r as Record<string, unknown>;
      const when = pick(rr.when, MOD_WHEN);
      const then = pick(rr.then, MOD_THEN);
      if (!when || !then) continue;
      const every = when === 'every' ? Math.round(num(rr.every, 10, 600) ?? 60) : undefined;
      rules.push({ when, then, seconds: Math.round(num(rr.seconds, 1, 20) ?? 4), ...(every ? { every } : {}) });
      if (rules.length >= 4) break;
    }
    if (rules.length) out.rules = rules;
  }
  return Object.keys(out).length ? out : null;
};

/** The mod of a decoration in the tank, or null. */
export const modOf = (s: Pick<WorldState, 'wishes'>, d: Decor): ModSpec | null => {
  if (d.kind !== 'wish') return null;
  return s.wishes.find((w) => w.id === d.wishId)?.mod ?? null;
};

/** What a mod does, in a few plain words for the owner, or '' for none. */
export const describeMod = (m: ModSpec | null | undefined): string => {
  if (!m) return '';
  const parts: string[] = [];
  if (m.motion) parts.push({ bob: 'BOBS', sway: 'SWAYS', spin: 'SPINS', pulse: 'PULSES', drift: 'DRIFTS TO AND FRO' }[m.motion.kind]);
  if (m.glow) parts.push('GLOWS');
  if (m.bubbles) parts.push('GIVES OFF BUBBLES');
  if (m.current) parts.push(m.current.dir === 'away' ? 'PUSHES THE WATER AWAY' : m.current.dir === 'toward' ? 'DRAWS THE WATER IN' : `MOVES THE WATER ${m.current.dir.toUpperCase()}`);
  if (m.feeds) parts.push(`LETS OUT FOOD EVERY ${m.feeds} MINUTES`);
  if (m.appeal) parts.push(m.appeal > 0 ? 'DRAWS THE FISH' : 'KEEPS THE FISH OFF');
  if (m.calm) parts.push(m.calm > 0 ? 'CALMS THE FISH' : 'UNSETTLES THE FISH');
  if (m.particles) parts.push({ snow: 'LETS SNOW FALL', sparkle: 'SPARKLES', rain: 'MAKES IT RAIN' }[m.particles.kind]);
  if (m.cleans) parts.push('KEEPS THE WATER CLEAN');
  if (m.grows) parts.push('FEEDS THE PLANTS');
  for (const r of m.rules ?? []) {
    const when = { near: 'WHEN THE FISH COMES NEAR', touch: 'WHEN THE FISH TOUCHES IT', tap: 'WHEN YOU TAP IT', night: 'AT NIGHTFALL', day: 'AT DAYBREAK', feeding: 'WHEN FOOD FALLS', every: `EVERY ${everyWords(r.every ?? 60)}` }[r.when];
    const then = { glow: 'GLOWS', bubbles: 'BUBBLES', spin: 'SPINS', jump: 'JUMPS', flash: 'FLASHES', feed: 'LETS OUT FOOD', call: 'CALLS THE FISH', scare: 'SCARES THE FISH', sparkle: 'SPARKLES', snow: 'LETS SNOW FALL', sound: 'SOUNDS', dim: 'DIMS THE LIGHT', pearl: 'GIVES A PEARL', clean: 'CLEANS THE WATER' }[r.then];
    parts.push(`${then} ${when}`);
  }
  return parts.join(', ');
};

const everyWords = (sec: number): string => (sec >= 120 ? `${Math.round(sec / 60)} MINUTES` : sec >= 60 ? 'MINUTE' : `${sec} SECONDS`);

/** A count kept for the day, by the tank's local day: whether there is room for one more, which it then takes. */
const daily = (s: WorldState, key: 'modCrumbs' | 'modPearls' | 'modCleans', cap: number): boolean => {
  const L = s.ledger as WorldState['ledger'] & Partial<Record<typeof key, { day: number; n: number }>>;
  const day = Math.floor((s.simTime + s.tzOffsetMin * 60_000) / 86_400_000);
  const kept = L[key];
  if (!kept || kept.day !== day) L[key] = { day, n: 0 };
  if (L[key]!.n >= cap) return false;
  L[key]!.n += 1;
  return true;
};

/** A pearl from a wished thing, at most one a day from all of them. Whether it gave one. */
export const modPearl = (s: WorldState): boolean => {
  if (!daily(s, 'modPearls', MOD_PEARLS_A_DAY)) return false;
  s.pearls += 1;
  s.ledger.pearlsEarned.mod = (s.ledger.pearlsEarned.mod ?? 0) + 1;
  return true;
};

/** A quick clean from a wished thing: a little less ammonia, nitrite and algae, at most three a day. Whether it cleaned. */
export const modClean = (s: WorldState): boolean => {
  if (!daily(s, 'modCleans', MOD_CLEANS_A_DAY)) return false;
  const w = s.water;
  w.ammonia *= 0.8;
  w.nitrite *= 0.8;
  w.algae = clamp(w.algae - 0.03, 0.01, 1);
  return true;
};

/** Lets out one crumb of food at a place across the tank, if the day's crumbs are not used up; whether it did. */
export const modCrumb = (s: WorldState, fx: number, fy: number): boolean => {
  if (!daily(s, 'modCrumbs', MOD_CRUMBS_A_DAY)) return false;
  const L = s.ledger;
  const value = 0.004;
  s.nextId += 1;
  s.pellets.push({ id: s.nextId, fx: clamp(fx, 0.03, 0.97), fy: clamp01(fy), vy: 0.03, value, floatUntil: s.simTime, settledAt: null });
  L.foodDropped += value;
  return true;
};

/**
 * The world's part of the mods, each step: things that feed let out a crumb when their time
 * comes, and a fish near a calming or unsettling thing grows calmer or uneasy. The fish's place
 * across the tank is the one it last reported, about once a second.
 */
export const stepMods = (s: WorldState, dtSec: number): void => {
  if (!s.decor.some((d) => d.kind === 'wish')) return;
  const fish = s.fish;
  const h = dtSec / 3600;
  // Cleaning and feeding the plants, all things together, count as much as one thing doing it fully.
  let cleans = 0;
  let grows = 0;
  for (const d of s.decor) {
    const m = modOf(s, d);
    if (!m) continue;
    if (m.feeds) {
      const due = (d.modFedAt ?? s.simTime) + m.feeds * 60_000;
      if (d.modFedAt === undefined) d.modFedAt = s.simTime;
      else if (s.simTime >= due) {
        d.modFedAt = s.simTime;
        modCrumb(s, d.fx, 0.55);
      }
    }
    if (m.calm && fish?.alive && Math.abs(fish.lastFx - d.fx) < 0.18) {
      // A calming thing takes up to a tenth of the stress away an hour nearby; an unsettling one adds as much.
      fish.stress = clamp01(fish.stress - (m.calm * 0.1 * dtSec) / 3600);
    }
    cleans += m.cleans ?? 0;
    grows += m.grows ?? 0;
  }
  if (cleans > 0) {
    // A filter at full strength takes about a quarter of the ammonia and nitrite an hour, and keeps algae down.
    const k = Math.min(1, cleans);
    const w = s.water;
    w.ammonia *= Math.exp(-0.3 * k * h);
    w.nitrite *= Math.exp(-0.3 * k * h);
    w.algae = clamp(w.algae - 0.01 * k * h, 0.01, 1);
  }
  if (grows > 0) {
    // A fertiliser adds up to half again to the plants' growth by day.
    const k = Math.min(1, grows);
    const lit = nightOf(s) < 0.5 ? 1 : 0;
    for (const p of s.plants) p.growth = Math.min(1.6, p.growth + 0.003 * k * lit * p.health * h);
  }
};

/** 0 by day, 1 by night, by the tank's light hours (as world.nightness has it, which this module cannot import). */
const nightOf = (s: WorldState): number => {
  const hour = (((s.simTime / 3_600_000 + s.tzOffsetMin / 60) % 24) + 24) % 24;
  return hour >= 8 && hour < 20 ? 0 : 1;
};
