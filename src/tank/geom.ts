import { clamp } from '../util/math';

/** Pixel geometry of the tank at the current internal resolution. */
export interface TankGeom {
  w: number;
  h: number;
  /** Row of the water's surface. */
  surfaceY: number;
  /** First row of gravel. */
  gravelY: number;
  /** Inner horizontal bounds of the water. */
  left: number;
  right: number;
  /** How many pixels higher the floor of the back layer sits than the front gravel. */
  rise: number;
  /** How far the walls of the back layer sit inside the front glass. */
  inset: number;
}

/**
 * Builds the geometry for a tank of w by h pixels. The gravel bed starts
 * above `reserveBottom` rows, which the toolbar covers, and the water's
 * surface sits below `reserveTop` rows of air, where the status bar is, so
 * nothing that matters sits under the controls.
 */
export const makeGeom = (w: number, h: number, reserveBottom = 0, reserveTop = 4): TankGeom => {
  const surfaceY = reserveTop + 3;
  const gravelH = Math.max(9, Math.round(h * 0.07));
  const gravelY = h - gravelH - reserveBottom;
  return {
    w,
    h,
    surfaceY,
    gravelY,
    left: 2,
    right: w - 3,
    rise: Math.max(4, Math.round((gravelY - surfaceY) * 0.07)),
    inset: Math.max(4, Math.round(w * 0.05)),
  };
};

// ------------------------------------------------------------ depth
// The tank has two layers: the front one, where the fish meets the owner,
// and a shaded one behind it. A depth k runs from 0 (front) to 1 (back); a
// fish deeper than 1 has gone into a cave.

/** How much smaller things in the back layer are drawn. */
export const BACK_SCALE = 0.82;

/** Drawn size at depth k. */
export const scaleAt = (k: number): number => 1 - (1 - BACK_SCALE) * clamp(k, 0, 1);

/** The floor row at depth k: the back floor sits higher, as the far side of a box does. */
export const floorAt = (g: TankGeom, k: number): number => g.gravelY - g.rise * clamp(k, 0, 1);
/**
 * The water's surface at depth k, seen from inside the tank: the eye is below
 * it, so its far edge sits lower, by as much as the far floor sits higher.
 */
export const surfaceAt = (g: TankGeom, k: number): number => g.surfaceY + g.rise * clamp(k, 0, 1);

/** The side walls at depth k. */
export const leftAt = (g: TankGeom, k: number): number => g.left + g.inset * clamp(k, 0, 1);
export const rightAt = (g: TankGeom, k: number): number => g.right - g.inset * clamp(k, 0, 1);

/** Horizontal pixel position for a world fraction at depth k. */
export const toXAt = (g: TankGeom, fx: number, k: number): number => {
  const l = leftAt(g, k);
  return l + 1 + fx * (rightAt(g, k) - l - 2);
};

/** World fraction for a horizontal pixel position at depth k. */
export const fromXAt = (g: TankGeom, x: number, k: number): number => {
  const l = leftAt(g, k);
  return clamp((x - l - 1) / (rightAt(g, k) - l - 2), 0, 1);
};

/** Horizontal pixel position for a world fraction. */
export const toX = (g: TankGeom, fx: number): number => g.left + 1 + fx * (g.right - g.left - 2);
export const fromX = (g: TankGeom, x: number): number => clamp((x - g.left - 1) / (g.right - g.left - 2), 0, 1);

/** Vertical pixel position for a depth fraction: 0 at the surface, 1 resting on the gravel. */
export const toY = (g: TankGeom, fy: number): number => g.surfaceY + 2 + fy * (g.gravelY - g.surfaceY - 3);

/**
 * Position along the snails' path at depth k: down the left wall, across the
 * floor, up the right wall. The floor here is flat; the scene lifts a snail
 * over the rocks in its layer.
 */
export const snailPos = (g: TankGeom, p: number, k = 0): { x: number; y: number; wall: -1 | 0 | 1 } => {
  const top = g.surfaceY + 6;
  const floor = floorAt(g, k) - 1;
  const left = leftAt(g, k);
  const right = rightAt(g, k);
  if (p < 0.25) return { x: left, y: top + (p / 0.25) * (floor - top), wall: -1 };
  if (p > 0.75) return { x: right, y: floor - ((p - 0.75) / 0.25) * (floor - top), wall: 1 };
  return { x: left + ((p - 0.25) / 0.5) * (right - left), y: floor, wall: 0 };
};
