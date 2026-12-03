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
  return { w, h, surfaceY, gravelY: h - gravelH - reserveBottom, left: 2, right: w - 3 };
};

/** Horizontal pixel position for a world fraction. */
export const toX = (g: TankGeom, fx: number): number => g.left + 1 + fx * (g.right - g.left - 2);
export const fromX = (g: TankGeom, x: number): number => clamp((x - g.left - 1) / (g.right - g.left - 2), 0, 1);

/** Vertical pixel position for a depth fraction: 0 at the surface, 1 resting on the gravel. */
export const toY = (g: TankGeom, fy: number): number => g.surfaceY + 2 + fy * (g.gravelY - g.surfaceY - 3);

/** Position along the snails' path: down the left wall, across the gravel, up the right wall. */
export const snailPos = (g: TankGeom, p: number): { x: number; y: number; wall: -1 | 0 | 1 } => {
  const top = g.surfaceY + 6;
  const floor = g.gravelY - 1;
  if (p < 0.25) return { x: g.left, y: top + (p / 0.25) * (floor - top), wall: -1 };
  if (p > 0.75) return { x: g.right, y: floor - ((p - 0.75) / 0.25) * (floor - top), wall: 1 };
  return { x: g.left + ((p - 0.25) / 0.5) * (g.right - g.left), y: floor, wall: 0 };
};
