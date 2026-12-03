import { hash2 } from './math';

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/** Smooth one-dimensional value noise in [-1, 1]. */
export const noise1 = (x: number, seed = 0): number => {
  const i = Math.floor(x);
  const f = x - i;
  const a = hash2(i, 0, seed) * 2 - 1;
  const b = hash2(i + 1, 0, seed) * 2 - 1;
  return a + (b - a) * fade(f);
};

/** Smooth two-dimensional value noise in [-1, 1]. */
export const noise2 = (x: number, y: number, seed = 0): number => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const v00 = hash2(ix, iy, seed);
  const v10 = hash2(ix + 1, iy, seed);
  const v01 = hash2(ix, iy + 1, seed);
  const v11 = hash2(ix + 1, iy + 1, seed);
  const a = v00 + (v10 - v00) * fx;
  const b = v01 + (v11 - v01) * fx;
  return (a + (b - a) * fy) * 2 - 1;
};

/** Fractal noise built from several octaves of noise1. */
export const fbm1 = (x: number, seed = 0, octaves = 3): number => {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise1(x * freq, seed + o * 101) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
};
