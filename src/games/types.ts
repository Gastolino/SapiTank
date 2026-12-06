import type { Raster } from '../render/raster';
import type { TankGeom } from '../tank/geom';
import type { ToyKind } from '../world/types';
import type { Look } from '../art/look';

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
  /** The heading of the result panel; Bubble Tap's when absent. */
  title?: string;
}

/** The fish's snout this frame, which a toy feels: where it is, how it moves, and how big the fish is. */
export interface SnoutView {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Which way the snout points, in radians. */
  heading: number;
  /** Depth: 0 the front layer, where the toys are. */
  z: number;
  length: number;
  /** Half the fish's height with its fins (maxHalfWidth). */
  half: number;
}

/**
 * What a toy asks of the fish, for the brain: where the toy is, what the task is (the goal for a
 * ball, the way through a hoop, a bell that has rung), how well the fish knows the game, whether
 * this is a lesson, and how strongly recent treats draw it back to the toy.
 */
export interface ToyTask {
  kind: ToyKind;
  lesson: boolean;
  /** The fish's skill in this game, 0 to 1. */
  skill: number;
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  /** For the ball: the point inside the goal's mouth the ball should go to. */
  goal?: { x: number; y: number };
  /** For the hoop: the way through, 1 left to right, -1 right to left. */
  through?: 1 | -1;
  /** For the bell: it has rung and waits to be touched. */
  cued?: boolean;
  /** In a lesson, 1 just after a treat, fading over some seconds; 0 in a game. */
  pull: number;
}

/** A part of the score box: a label and its value, with room kept for so many characters. */
export interface BoardPart {
  label: string;
  value: string;
  digits?: number;
}

/**
 * A mini-game played in the tank. Games draw into the tank layer, receive taps
 * in tank coordinates, and either expose targets the fish may chase (Bubble Tap)
 * or a toy with a task (the games the owner teaches the fish).
 */
export interface MiniGame {
  readonly id: string;
  readonly title: string;
  readonly over: boolean;
  /** Seconds left, for the scoreboard. */
  readonly timeLeft: number;
  readonly score: number;
  readonly fishScore: number;
  /** A lesson, which shows the lesson bar instead of the score box. */
  readonly lesson?: boolean;
  update(dt: number, g: TankGeom): void;
  draw(r: Raster, g: TankGeom): void;
  /** What lies behind a fish swimming in the front layer, such as the far side of a hoop. */
  drawBack?(r: Raster, g: TankGeom): void;
  /** Returns true if the tap hit something in the game. */
  tap(x: number, y: number): boolean;
  /** A finger held and dragged in the water, for games that use it. */
  drag?(x: number, y: number): void;
  /** Targets the fish may chase. */
  targets(): GameTarget[];
  /** The fish reached a target. */
  fishPop(id: number): void;
  /** A toy's task for the fish, or null for a game of targets. */
  task?(): ToyTask | null;
  /** The fish's snout after it moved this frame, so a toy can feel pushes, passes and touches. */
  feel?(snout: SnoutView): void;
  /** The parts of the score box; TIME, YOU and FISH when absent. */
  board?(): BoardPart[];
  result(): GameResult;
}

export interface GameInfo {
  id: string;
  title: string;
  blurb: string;
  available: boolean;
  /** Opens a page instead of starting a game, as TEACH A GAME does. */
  page?: boolean;
  create?: (g: TankGeom, playfulness: number, skin?: Look | null) => MiniGame;
}
