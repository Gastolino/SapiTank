import { clamp01, lerp } from '../util/math';
import type { Raster } from './raster';

export type RGB = [number, number, number];

export interface Palette {
  paper: RGB;
  ink: RGB;
}

/** The two colours of the tank in each mood. The art never uses more than two at once. */
export const MOODS = {
  day: { paper: [21, 16, 30], ink: [219, 233, 207] } as Palette,
  night: { paper: [6, 9, 22], ink: [116, 146, 196] } as Palette,
  murky: { paper: [22, 25, 12], ink: [168, 178, 112] } as Palette,
  ailing: { paper: [28, 14, 18], ink: [214, 186, 170] } as Palette,
};

const mixRGB = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

const mix = (a: Palette, b: Palette, t: number): Palette => ({
  paper: mixRGB(a.paper, b.paper, t),
  ink: mixRGB(a.ink, b.ink, t),
});

/**
 * The palette for the tank's current state: night cools it, dirty water turns
 * it olive, and a sick fish warms it.
 */
export const paletteFor = (nightness: number, murk: number, ailing: number): Palette => {
  let p = mix(MOODS.day, MOODS.murky, clamp01(murk) * 0.85);
  p = mix(p, MOODS.ailing, clamp01(ailing) * 0.5);
  return mix(p, MOODS.night, clamp01(nightness) * 0.85);
};

export const cssColor = (c: RGB): string => `rgb(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])})`;

const pack = (c: RGB): number => (255 << 24) | (Math.round(c[2]) << 16) | (Math.round(c[1]) << 8) | Math.round(c[0]);

/** Writes a raster into RGBA pixels with the palette; transparent pixels stay transparent. */
export const blitToImageData = (r: Raster, img: ImageData, pal: Palette): void => {
  const out = new Uint32Array(img.data.buffer);
  const paper = pack(pal.paper);
  const ink = pack(pal.ink);
  const n = Math.min(out.length, r.px.length);
  for (let i = 0; i < n; i++) {
    const v = r.px[i];
    out[i] = v === 2 ? ink : v === 1 ? paper : 0;
  }
};
