/**
 * The scenarios the movement page plays: each starts from the owner's saved tank, sets the
 * clock and the fish's size, and at set seconds does what an owner would do (drop food, hold a
 * finger in the water, tap the glass, write in the bottle). Everything after that is the game's
 * own code; a scenario only sets the scene and acts as the owner.
 */
import type { PointerView } from '../creature/brain';
import type { Creature } from '../creature/creature';
import type { TankGeom } from '../tank/geom';
import type { TankScene } from '../tank/scene';
import { fromXAt, toX } from '../tank/geom';
import type { WorldState } from '../world/types';
import { dropFood } from '../world/world';
import { ownerWrite } from '../world/bottle';

export interface ScenarioCtx {
  s: WorldState;
  g: TankGeom;
  scene: TankScene;
  creature: Creature;
}

export interface Scenario {
  id: string;
  title: string;
  /** What the owner should watch for, in a sentence or two. */
  watch: string;
  seconds: number;
  /** The tank's local hour at the start. */
  hour: number;
  /** The fish's growth; the saved fish is 25, an adult. */
  growth?: number;
  /** Which screen the tank is laid out for when the scenario opens. */
  shape?: 'phone' | 'computer';
  /** Called once, after the save is loaded and before the first frame. */
  setup?: (c: ScenarioCtx) => void;
  /** What the owner does, at the second given. */
  events?: { at: number; label: string; run: (c: ScenarioCtx) => void }[];
  /** Where a finger or a cursor is at second t, or null when there is none. */
  pointer?: (t: number, c: ScenarioCtx) => PointerView | null;
}

/** Sets the tank's clock to this local hour, keeping the moment the save was made. */
export const setHour = (s: WorldState, hour: number): void => {
  const utc = (((s.simTime / 3_600_000) % 24) + 24) % 24;
  s.tzOffsetMin = Math.round((hour - utc) * 60);
};

/** The share of the tank's width the fish's snout is at, and the way it faces: 1 right, -1 left. */
const fishAt = (c: ScenarioCtx): { fx: number; facing: number } => {
  const b = c.creature.body;
  if (!b) return { fx: 0.5, facing: 1 };
  return { fx: Math.min(1, Math.max(0, fromXAt(c.g, b.x, Math.min(1, b.z)))), facing: Math.cos(b.heading) >= 0 ? 1 : -1 };
};

const clampFx = (fx: number): number => Math.min(0.95, Math.max(0.05, fx));
const hungry = (c: ScenarioCtx): void => {
  if (c.s.fish) c.s.fish.stomach = 0;
};

const finger = (x: number, y: number): PointerView => ({ x, y, down: true, dragging: true, idleFor: 0, hover: false });
const cursor = (x: number, y: number, idleFor: number): PointerView => ({ x, y, down: false, dragging: false, idleFor, hover: true });
const waterY = (g: TankGeom, share: number): number => g.surfaceY + (g.gravelY - g.surfaceY) * share;

export const SCENARIOS: Scenario[] = [
  {
    id: 'free-day',
    title: 'On its own, by day',
    watch: 'Nothing is done to the tank. This is how the fish swims when it chooses everything itself: cruising, crossing to the back, turning at the glass, resting.',
    seconds: 60,
    hour: 13,
  },
  {
    id: 'food-ahead',
    title: 'Food dropped ahead of it',
    watch: 'A hungry fish; food falls a third of the tank ahead of its snout. Watch how it sets off, rises or dives to the food, and eats.',
    seconds: 30,
    hour: 13,
    setup: hungry,
    events: [{ at: 3, label: 'food ahead', run: (c) => { const f = fishAt(c); dropFood(c.s, clampFx(f.fx + f.facing * 0.33)); } }],
  },
  {
    id: 'food-behind',
    title: 'Food dropped behind it',
    watch: 'A hungry fish; food falls a third of the tank behind its tail. It has to turn round through the depth to reach it.',
    seconds: 30,
    hour: 13,
    setup: hungry,
    events: [{ at: 3, label: 'food behind', run: (c) => { const f = fishAt(c); dropFood(c.s, clampFx(f.fx - f.facing * 0.33)); } }],
  },
  {
    id: 'food-sides',
    title: 'Food at one side, then the other',
    watch: 'Food near the left glass, then near the right glass while it is still eating. Two long swims and turns near the glass.',
    seconds: 40,
    hour: 13,
    setup: hungry,
    events: [
      { at: 3, label: 'food left', run: (c) => dropFood(c.s, 0.08) },
      { at: 14, label: 'food right', run: (c) => dropFood(c.s, 0.92) },
    ],
  },
  {
    id: 'finger-slow',
    title: 'Following your finger, slowly',
    watch: 'A finger held in the water and moved slowly round a loop for twenty seconds, then lifted.',
    seconds: 32,
    hour: 13,
    pointer: (t, c) => {
      if (t < 2 || t > 22) return null;
      const g = c.g;
      const a = (t - 2) * 0.35;
      return finger(toX(g, 0.5 + 0.3 * Math.cos(a)), waterY(g, 0.45 + 0.25 * Math.sin(2 * a)));
    },
  },
  {
    id: 'finger-fast',
    title: 'A finger swept quickly back and forth',
    watch: 'A finger dragged across the tank and back every two seconds. It asks for quick reversals.',
    seconds: 24,
    hour: 13,
    pointer: (t, c) => {
      if (t < 2 || t > 16) return null;
      const g = c.g;
      const phase = ((t - 2) % 4) / 4;
      const fx = phase < 0.5 ? 0.15 + 1.4 * phase : 0.85 - 1.4 * (phase - 0.5);
      return finger(toX(g, fx), waterY(g, 0.5));
    },
  },
  {
    id: 'cursor-still',
    title: 'A mouse cursor resting in the water',
    watch: 'On a computer: a cursor left still in the middle of the water. This fish is shy, so it keeps its distance and watches.',
    seconds: 40,
    hour: 13,
    shape: 'computer',
    pointer: (t, c) => (t < 2 ? null : cursor(toX(c.g, 0.55), waterY(c.g, 0.45), t - 2)),
  },
  {
    id: 'cursor-moving',
    title: 'A mouse cursor moving about',
    watch: 'On a computer: a cursor drifting round the water. A playful fish chases it in short bursts and tires of it.',
    seconds: 45,
    hour: 13,
    shape: 'computer',
    pointer: (t, c) => (t < 2 ? null : cursor(toX(c.g, 0.5 + 0.35 * Math.sin(t * 0.7)), waterY(c.g, 0.45 + 0.25 * Math.sin(t * 1.1)), 0)),
  },
  {
    id: 'tap',
    title: 'A tap on the glass',
    watch: 'A tap right by its head at four seconds, and one far from it at eighteen. A startle and a dash away, or a curious look.',
    seconds: 32,
    hour: 13,
    events: [
      {
        at: 4,
        label: 'tap by its head',
        run: (c) => {
          const b = c.creature.body;
          if (b) c.creature.tap({ x: b.x + Math.cos(b.heading) * 6, y: b.y }, c.s, c.g, c.scene, null);
        },
      },
      {
        at: 18,
        label: 'tap far away',
        run: (c) => {
          const b = c.creature.body;
          const fx = b && fromXAt(c.g, b.x, Math.min(1, b.z)) > 0.5 ? 0.08 : 0.92;
          c.creature.tap({ x: toX(c.g, fx), y: waterY(c.g, 0.3) }, c.s, c.g, c.scene, null);
        },
      },
    ],
  },
  {
    id: 'night',
    title: 'Night falls: going home',
    watch: 'The light goes out at two seconds. It makes for its cave, turns at the mouth, backs in and settles for the night.',
    seconds: 60,
    hour: 14,
    events: [{ at: 2, label: 'lights out', run: (c) => setHour(c.s, 20.5) }],
  },
  {
    id: 'morning',
    title: 'Morning: coming out of its home',
    watch: 'It starts asleep in the cave; the light comes on at three seconds and it comes out into the tank.',
    seconds: 45,
    hour: 3,
    events: [{ at: 3, label: 'lights on', run: (c) => setHour(c.s, 9.5) }],
  },
  {
    id: 'tired',
    title: 'Tired by day: resting',
    watch: 'A tired fish by day. It finds a place to rest and hangs there, straightening and levelling out.',
    seconds: 45,
    hour: 13,
    setup: (c) => {
      c.creature.brain.fatigue = 1;
    },
  },
  {
    id: 'bottle',
    title: 'Reading a message in the bottle',
    watch: 'A message goes into the bottle at one second. After a while it swims over, comes in from the side and noses the cork.',
    seconds: 60,
    hour: 13,
    events: [{ at: 1, label: 'message in', run: (c) => void ownerWrite(c.s, 'HELLO') }],
  },
  {
    id: 'young',
    title: 'The same fish young (juvenile)',
    watch: 'Its own body at growth 10, swimming on its own by day, to compare a small fish with the adult.',
    seconds: 45,
    hour: 13,
    growth: 10,
  },
  {
    id: 'behemoth',
    title: 'The same fish full grown (behemoth)',
    watch: 'Its own body at growth 40, the largest stage, in the same first tank. The tank view draws back to fit it.',
    seconds: 60,
    hour: 13,
    growth: 40,
  },
];
