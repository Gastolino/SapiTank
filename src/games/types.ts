import type { Raster } from '../render/raster';
import type { TankGeom } from '../tank/geom';

/** A target in the tank that the fish may chase during a game. */
export interface GameTarget {
  id: number;
  x: number;
  y: number;
  r: number;
}

export interface GameResult {
  /** The owner's score. */
  score: number;
  /** The fish's score, where the fish competes. */
  fishScore: number;
  lines: string[];
}

/**
 * A mini-game played in the tank. Games draw into the tank layer, receive taps
 * in tank coordinates, and expose targets so the fish can take part. Games the
 * owner teaches the fish later will implement the same interface.
 */
export interface MiniGame {
  readonly id: string;
  readonly title: string;
  readonly over: boolean;
  /** Seconds left, for the scoreboard. */
  readonly timeLeft: number;
  readonly score: number;
  readonly fishScore: number;
  update(dt: number, g: TankGeom): void;
  draw(r: Raster, g: TankGeom): void;
  /** Returns true if the tap hit something in the game. */
  tap(x: number, y: number): boolean;
  /** Targets the fish may chase. */
  targets(): GameTarget[];
  /** The fish reached a target. */
  fishPop(id: number): void;
  result(): GameResult;
}

export interface GameInfo {
  id: string;
  title: string;
  blurb: string;
  available: boolean;
  create: (g: TankGeom, playfulness: number, skin?: string[] | null) => MiniGame;
}
