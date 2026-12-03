/**
 * Small seeded random number generator (mulberry32). The world keeps its
 * generator state inside its own serialisable state, so a run can be
 * replayed exactly on a server later.
 */
export interface RngState {
  s: number;
}

export const makeRng = (seed: number): RngState => ({ s: seed >>> 0 || 0x9e3779b9 });

export const next = (r: RngState): number => {
  r.s = (r.s + 0x6d2b79f5) | 0;
  let t = r.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export const range = (r: RngState, lo: number, hi: number): number => lo + (hi - lo) * next(r);
export const chance = (r: RngState, p: number): boolean => next(r) < p;
export const pick = <T>(r: RngState, items: readonly T[]): T => items[Math.floor(next(r) * items.length) % items.length];
export const int = (r: RngState, lo: number, hiInclusive: number): number =>
  lo + Math.floor(next(r) * (hiInclusive - lo + 1));

/** Unseeded helper for purely visual randomness on the client. */
export const visualRandom = (): number => Math.random();
