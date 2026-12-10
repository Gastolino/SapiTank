/**
 * Companions and live food: small animals that live in the tank as the fish's friends, and food
 * that is alive and moves. Both come from the owner's offers, as the mind describes them in a
 * fixed vocabulary that code checks (see world/mods.ts for the same idea applied to things).
 *
 * A companion is one of a few animals, each with movement of its own: crawlers on the snails'
 * paths (a crab scuttling sideways along the gravel, a cherry shrimp picking at it and hopping, a
 * starfish creeping over the glass), a diving beetle that swims up for air, a water strider that
 * skates on the surface, and a seahorse that clings to the plants. Each eats what its diet says,
 * starves after four days without it, and darts off or stands its ground when the fish comes
 * near, by its temper. A companion is a friend and is never eaten.
 *
 * Live food wriggles, hops or floats, dodges the fish's snout, and is eaten as food is; what is
 * not eaten burrows into the gravel, hatches or flies away, and never fouls the water as flakes do.
 *
 * Everything here is in the world's own fractions, with no picture of the tank: across its layer
 * (fx, 0 to 1), down the water (fy, 0 the surface, 1 the floor), and for a crawler its place on the
 * snails' path (p: down the left glass, along the gravel, up the right glass).
 */
import { clamp, clamp01 } from '../util/math';
import { modsEnabled } from './mods';
import type { Pellet, WishItem, WorldState } from './types';

export const COMPANION_KINDS = ['crab', 'shrimp', 'starfish', 'beetle', 'strider', 'seahorse'] as const;
export const TEMPERS = ['shy', 'bold', 'busy'] as const;
export const DIETS = ['algae', 'leftovers', 'none'] as const;
export const LIVE_KINDS = ['worm', 'larva', 'flea', 'fly'] as const;

export type CompanionKind = (typeof COMPANION_KINDS)[number];
export type Temper = (typeof TEMPERS)[number];
export type Diet = (typeof DIETS)[number];
export type LiveKind = (typeof LIVE_KINDS)[number];

/** A companion as the mind describes it on a wished decoration. */
export interface CompanionSpec {
  animal: CompanionKind;
  temper: Temper;
  diet: Diet;
  /** How many come when it is released, 1 to 3. */
  count: number;
}

/** What a companion is doing: going about, resting, up for air, darting off, or standing its ground. */
export type CompanionMode = 'go' | 'rest' | 'air' | 'flee' | 'stand';

export interface Companion {
  id: number;
  kind: CompanionKind;
  /** The wished thing it came from. */
  wishId: number;
  temper: Temper;
  diet: Diet;
  /** Where it is: a crawler by p on the snails' path, the rest by fx and fy; and its depth. */
  p: number;
  fx: number;
  fy: number;
  z: number;
  zTarget: number;
  dir: 1 | -1;
  size: number;
  food: number;
  starving: number;
  mode: CompanionMode;
  /** Until when, by the tank's clock, it keeps its mode. */
  until: number;
  /** Where a swimmer is going. */
  tx: number;
  ty: number;
  /** When a beetle next goes up for air. */
  airAt: number;
}

const CRAWLERS: readonly CompanionKind[] = ['crab', 'shrimp', 'starfish'];
export const crawls = (k: CompanionKind): boolean => CRAWLERS.includes(k);

/** How long a companion lasts without food before it dies, in hours. */
export const STARVE_HOURS = 96;

const pick = <T extends string>(v: unknown, list: readonly T[]): T | undefined => (typeof v === 'string' ? list.find((x) => x === v.toLowerCase()) : undefined);

/** A companion as code accepts it, on a decor, where the build turns these on; null otherwise. */
export const validCompanion = (raw: unknown, kind: WishItem['kind']): CompanionSpec | null => {
  if (!modsEnabled() || kind !== 'decor' || !raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const animal = pick(o.animal, COMPANION_KINDS);
  if (!animal) return null;
  const count = typeof o.count === 'number' && Number.isFinite(o.count) ? Math.round(clamp(o.count, 1, 3)) : 1;
  return { animal, temper: pick(o.temper, TEMPERS) ?? 'busy', diet: pick(o.diet, DIETS) ?? 'leftovers', count };
};

/** A live food as code accepts it, on a food, where the build turns these on; null otherwise. */
export const validLive = (raw: unknown, kind: WishItem['kind']): LiveKind | null => (modsEnabled() && kind === 'food' ? (pick(raw, LIVE_KINDS) ?? null) : null);

// ------------------------------------------------------------ chance without the dice

/** A number from 0 to 1 fixed by the companion, the moment and a salt, so the world's dice are left alone. */
const roll = (id: number, t: number, salt: number): number => {
  let h = (Math.imul(id, 2654435761) ^ Math.imul(Math.floor(t), 1597334677) ^ Math.imul(salt, 362437)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

// ------------------------------------------------------------ where a crawler is

/** A crawler's place across the tank and down the water, from its place on the snails' path. */
export const crawlerSpot = (p: number): { fx: number; fy: number } => {
  if (p < 0.25) return { fx: 0, fy: p / 0.25 };
  if (p > 0.75) return { fx: 1, fy: 1 - (p - 0.75) / 0.25 };
  return { fx: (p - 0.25) / 0.5, fy: 1 };
};

/** How far along the path each crawler may go: a crab and a shrimp keep to the floor, a starfish goes up the glass too. */
const crawlRange = (k: CompanionKind): [number, number] => (k === 'starfish' ? [0.02, 0.98] : k === 'shrimp' ? [0.22, 0.78] : [0.26, 0.74]);

/** A crawler's pace along the path, a share of it a second. */
const crawlSpeed = (c: Companion): number => (c.kind === 'starfish' ? 0.0004 : c.kind === 'crab' ? 0.006 : 0.004) * (c.temper === 'busy' ? 1.3 : 1);

// ------------------------------------------------------------ releasing

/** Companions and snails share the tank's room for small creatures. */
export const creatureRoom = (s: WorldState, maxSnails: number): number => maxSnails - s.snails.length - (s.companions?.length ?? 0);

/**
 * Releases a wished companion into the tank, as many as it comes in, near a place across the
 * floor; the owner pays its price the first time. Refused while some of it still live in the
 * tank, when the tank has no room, or when the owner cannot pay.
 */
export const releaseCompanion = (s: WorldState, wishId: number, fx: number, maxSnails: number, newId: () => number): { ok: boolean; text: string } => {
  const item = s.wishes.find((w) => w.id === wishId);
  const spec = item?.companion;
  if (!item || !spec) return { ok: false, text: 'THAT IS NOT AN ANIMAL.' };
  const list = (s.companions ??= []);
  if (list.some((c) => c.wishId === wishId)) return { ok: false, text: `THE ${item.name} IS IN THE TANK ALREADY.` };
  if (creatureRoom(s, maxSnails) < spec.count) return { ok: false, text: 'THE TANK HAS NO ROOM FOR MORE CREATURES.' };
  const price = item.released ? 0 : item.price;
  if (s.pearls < price) return { ok: false, text: `YOU NEED ${price} PEARLS.` };
  s.pearls -= price;
  s.ledger.pearlsSpent += price;
  item.released = true;
  for (let i = 0; i < spec.count; i++) {
    const id = newId();
    const x = clamp(fx + (i - (spec.count - 1) / 2) * 0.06, 0.05, 0.95);
    const z = i % 2 === 1 ? 1 : 0;
    const kind = spec.animal;
    list.push({
      id,
      kind,
      wishId,
      temper: spec.temper,
      diet: spec.diet,
      p: 0.25 + x * 0.5,
      fx: x,
      fy: kind === 'strider' ? 0 : kind === 'beetle' || kind === 'seahorse' ? 0.4 : 1,
      z,
      zTarget: z,
      dir: roll(id, s.simTime, 1) < 0.5 ? 1 : -1,
      size: 0.8 + roll(id, s.simTime, 2) * 0.4,
      food: 0.7,
      starving: 0,
      mode: 'go',
      until: s.simTime + 2000,
      tx: x,
      ty: 0.5,
      airAt: s.simTime + 40_000 + roll(id, s.simTime, 3) * 60_000,
    });
  }
  return { ok: true, text: spec.count > 1 ? `${spec.count} ${item.name} ARE IN THE TANK.` : `THE ${item.name} IS IN THE TANK.` };
};

// ------------------------------------------------------------ living

/**
 * A step of the companions' lives: each eats by its diet, starves without it, and moves by its
 * kind: crawlers along the path in bursts and pauses, swimmers toward places they choose, the
 * strider in darts along the surface, the beetle up for air now and then.
 */
export const stepCompanions = (s: WorldState, dt: number): void => {
  const list = s.companions;
  if (!list?.length) return;
  const h = dt / 3600;
  const now = s.simTime;
  const dead: Companion[] = [];
  for (const c of list) {
    // Eating: algae grazed off the glass and the plants, leftovers picked from the floor, or nothing needed.
    if (c.diet === 'none') c.food = 1;
    else {
      let got = 0;
      if (c.diet === 'algae') got = s.water.algae * 0.6 * h;
      else {
        got = Math.min(s.water.detritus, 0.002 * h) * 40;
        s.water.detritus = Math.max(0, s.water.detritus - got / 40);
        const at = crawls(c.kind) ? crawlerSpot(c.p) : { fx: c.fx, fy: c.fy };
        const near = s.pellets.findIndex((p) => p.settledAt !== null && !p.live && Math.abs(p.fx - at.fx) < 0.05);
        if (near >= 0 && c.food < 0.8 && at.fy > 0.8) {
          s.pellets.splice(near, 1);
          got += 0.3;
        }
      }
      c.food = clamp01(c.food + got - 0.01 * h);
      c.starving = c.food <= 0.001 ? c.starving + h : Math.max(0, c.starving - h);
      if (c.starving > STARVE_HOURS) {
        dead.push(c);
        continue;
      }
    }
    if (c.z !== c.zTarget) c.z = c.zTarget > c.z ? Math.min(c.zTarget, c.z + 0.08 * dt) : Math.max(c.zTarget, c.z - 0.08 * dt);
    if (crawls(c.kind)) stepCrawler(c, now, dt);
    else if (c.kind === 'strider') stepStrider(c, now, dt);
    else stepSwimmer(s, c, now, dt);
  }
  if (dead.length) {
    s.companions = list.filter((c) => !dead.includes(c));
    for (const c of dead) {
      const name = s.wishes.find((w) => w.id === c.wishId)?.name ?? 'COMPANION';
      s.eventSeq += 1;
      s.events.push({ seq: s.eventSeq, t: now, type: 'info', text: `THE ${name} DIED. IT HAD NOTHING TO EAT.` });
    }
  }
};

const newMode = (c: Companion, now: number, salt: number): void => {
  const r = roll(c.id, now / 997, salt);
  const busy = c.temper === 'busy' ? 0.2 : 0;
  if (r < 0.45 + busy) {
    c.mode = 'go';
    c.until = now + (1000 + roll(c.id, now, salt + 1) * 3000) * (c.kind === 'starfish' ? 6 : 1);
    if (roll(c.id, now, salt + 2) < 0.35) c.dir = c.dir === 1 ? -1 : 1;
  } else {
    c.mode = 'rest';
    c.until = now + (1500 + roll(c.id, now, salt + 3) * 4000) * (c.kind === 'starfish' ? 4 : 1);
  }
};

const stepCrawler = (c: Companion, now: number, dt: number): void => {
  if (now >= c.until) newMode(c, now, 10);
  const [lo, hi] = crawlRange(c.kind);
  const speed = crawlSpeed(c) * (c.mode === 'flee' ? 3 : c.mode === 'go' ? 1 : 0);
  if (speed > 0) {
    c.p += c.dir * speed * dt;
    if (c.p < lo || c.p > hi) {
      c.p = clamp(c.p, lo, hi);
      c.dir = c.dir === 1 ? -1 : 1;
    }
  }
  const at = crawlerSpot(c.p);
  c.fx = at.fx;
  c.fy = at.fy;
};

const stepStrider = (c: Companion, now: number, dt: number): void => {
  if (now >= c.until) {
    // Darts: a quick skate, then stillness on the film of the surface.
    if (c.mode === 'go' || c.mode === 'flee') {
      c.mode = 'rest';
      c.until = now + 800 + roll(c.id, now, 20) * 2500;
    } else {
      c.mode = 'go';
      c.until = now + 300 + roll(c.id, now, 21) * 400;
      if (roll(c.id, now, 22) < 0.4) c.dir = c.dir === 1 ? -1 : 1;
    }
  }
  if (c.mode === 'go' || c.mode === 'flee') c.fx += c.dir * (c.mode === 'flee' ? 0.3 : 0.16) * dt;
  if (c.fx < 0.04 || c.fx > 0.96) {
    c.fx = clamp(c.fx, 0.04, 0.96);
    c.dir = c.dir === 1 ? -1 : 1;
  }
  c.fy = 0;
};

const stepSwimmer = (s: WorldState, c: Companion, now: number, dt: number): void => {
  const beetle = c.kind === 'beetle';
  if (beetle && c.mode !== 'air' && c.mode !== 'flee' && now >= c.airAt) {
    // Up for a bubble of air at the surface, then down again.
    c.mode = 'air';
    c.tx = c.fx;
    c.ty = 0;
    c.until = now + 12_000;
    c.airAt = now + 60_000 + roll(c.id, now, 30) * 60_000;
  }
  if (now >= c.until) {
    if (c.kind === 'seahorse') {
      // To a plant in its layer, to cling to it a while; with none, to a place in the middle water.
      const plants = s.plants.filter((p) => (p.z > 0.5 ? 1 : 0) === (c.zTarget > 0.5 ? 1 : 0));
      const plant = plants.length ? plants[Math.floor(roll(c.id, now, 31) * plants.length)] : null;
      c.tx = plant ? plant.fx : 0.2 + roll(c.id, now, 32) * 0.6;
      c.ty = 0.35 + roll(c.id, now, 33) * 0.4;
      c.mode = 'go';
      c.until = now + 15_000 + roll(c.id, now, 34) * 20_000;
    } else {
      // A beetle swims to a place low in the water or rests on the floor.
      c.tx = 0.1 + roll(c.id, now, 35) * 0.8;
      c.ty = roll(c.id, now, 36) < 0.5 ? 1 : 0.5 + roll(c.id, now, 37) * 0.4;
      c.mode = roll(c.id, now, 38) < 0.3 ? 'rest' : 'go';
      c.until = now + 4000 + roll(c.id, now, 39) * 6000;
    }
  }
  if (c.mode === 'rest') return;
  const speed = c.kind === 'seahorse' ? 0.012 : c.mode === 'flee' ? 0.18 : c.mode === 'air' ? 0.08 : 0.06;
  const dx = c.tx - c.fx;
  const dy = c.ty - c.fy;
  const d = Math.hypot(dx, dy);
  if (d < 0.01) {
    if (c.mode === 'air' && c.ty === 0) {
      // A breath taken at the surface; down it goes.
      c.ty = 0.7 + roll(c.id, now, 40) * 0.3;
    } else if (c.mode === 'flee') c.mode = 'rest';
    return;
  }
  const step = Math.min(d, speed * dt);
  c.fx = clamp01(c.fx + (dx / d) * step);
  c.fy = clamp01(c.fy + (dy / d) * step);
  if (Math.abs(dx) > 0.002) c.dir = dx > 0 ? 1 : -1;
};

/**
 * The fish has come near: each companion close to its snout darts off or stands its ground, by its
 * temper. A shy one minds the fish from further off; a bold crab raises its claws instead.
 * fx and fy are the fish's snout in the world's fractions, z its depth.
 */
export const companionsMeet = (s: WorldState, fx: number, fy: number, z: number): void => {
  const list = s.companions;
  if (!list?.length) return;
  const now = s.simTime;
  for (const c of list) {
    if (c.mode === 'flee' || c.mode === 'stand') continue;
    if (Math.abs((c.z > 0.5 ? 1 : 0) - (z > 0.5 ? 1 : 0)) > 0) continue;
    const reach = c.temper === 'shy' ? 0.18 : c.temper === 'bold' ? 0.08 : 0.12;
    const d = Math.hypot(c.fx - fx, (c.fy - fy) * 0.7);
    if (d > reach) continue;
    if (c.kind === 'crab' && c.temper === 'bold') {
      c.mode = 'stand';
      c.until = now + 2000;
      continue;
    }
    if (c.kind === 'seahorse') continue;
    c.mode = 'flee';
    c.until = now + 1500;
    c.dir = c.fx >= fx ? 1 : -1;
    if (!crawls(c.kind) && c.kind !== 'strider') {
      // A beetle dives for the floor, away from the snout.
      c.tx = clamp01(c.fx + c.dir * 0.25);
      c.ty = c.kind === 'beetle' ? 1 : c.fy;
    }
  }
};

/** The fish nudged a companion as it nudges a snail: it darts off, or a bold crab stands its ground. Whether there was one. */
export const nudgeCompanion = (s: WorldState, id: number): boolean => {
  const c = s.companions?.find((x) => x.id === id);
  if (!c) return false;
  c.mode = c.kind === 'crab' && c.temper !== 'shy' ? 'stand' : 'flee';
  c.until = s.simTime + 2000;
  c.dir = c.dir === 1 ? -1 : 1;
  if (s.fish?.alive) s.fish.habits.nudges += 1;
  return true;
};

// ------------------------------------------------------------ live food

/** How long live food lasts uneaten before it burrows, hatches or flies away. */
const LIVE_MS: Record<LiveKind, number> = { worm: 20 * 60_000, larva: 30 * 60_000, flea: 15 * 60_000, fly: 10 * 60_000 };

/**
 * A step of a live food: a worm sinks wriggling and wriggles on the gravel, a larva wriggles up to
 * the surface and down again, a flea hops in little jerks as it sinks, a fly floats on the surface
 * twitching. Whether it is still there; what is not eaten in time goes without fouling the water.
 */
export const stepLive = (s: WorldState, p: Pellet, dt: number): boolean => {
  const kind = p.live!;
  const age = s.simTime - (p.born ?? s.simTime);
  if (p.born === undefined) p.born = s.simTime;
  if (age > LIVE_MS[kind]) return false;
  const t = s.simTime / 1000;
  const wig = Math.sin(t * 5 + p.id) * 0.004 * dt;
  if (kind === 'worm') {
    if (p.settledAt === null) {
      p.fy += p.vy * 0.5 * dt;
      p.fx = clamp(p.fx + wig, 0.02, 0.98);
      if (p.fy >= 1) {
        p.fy = 1;
        p.settledAt = s.simTime;
      }
    }
  } else if (kind === 'larva') {
    // It rises to breathe and sinks again, wriggling all the way.
    const up = Math.floor(age / 8000) % 2 === 0;
    p.fy = clamp(p.fy + (up ? -0.03 : 0.025) * dt, 0.02, 0.85);
    p.fx = clamp(p.fx + wig, 0.02, 0.98);
  } else if (kind === 'flea') {
    const hop = Math.floor(t * 2 + p.id) % 3 === 0 ? 0.04 : 0;
    p.fy = clamp(p.fy + (0.012 - hop) * dt, 0.02, 1);
    p.fx = clamp(p.fx + Math.sin(t * 1.3 + p.id * 7) * 0.01 * dt, 0.02, 0.98);
  } else {
    p.fy = 0;
    p.fx = clamp(p.fx + Math.sin(t * 9 + p.id) * 0.002 * dt, 0.02, 0.98);
  }
  return true;
};

/** Live food near the fish's snout jerks away from it, so the fish has to hunt it; fx and fy as for companionsMeet. */
export const liveDodge = (s: WorldState, fx: number, fy: number): void => {
  for (const p of s.pellets) {
    if (!p.live || p.live === 'fly') continue;
    const dx = p.fx - fx;
    const dy = p.fy - fy;
    const d = Math.hypot(dx, dy);
    if (d > 0.06 || d < 1e-4) continue;
    // A short jerk away, not an escape: the fish catches it on the next try or the one after.
    p.fx = clamp(p.fx + (dx / d) * 0.012, 0.02, 0.98);
    p.fy = clamp(p.fy + (dy / d) * 0.012, 0.02, 1);
  }
};
