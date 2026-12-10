/**
 * The fish's behaviour. Each behaviour gets a score from the fish's drives
 * and personality; a behaviour loses score for a while after the fish has
 * performed it (habituation), and the choice among the best few is random in
 * proportion to their scores. Claude will later set the mood and interests
 * that bias these scores; the body itself never waits on Claude.
 */
import { angleDiff, clamp, clamp01, dist } from '../util/math';
import { noise1 } from '../util/noise';
import type { Pt } from '../render/raster';
import type { Stage } from '../world/constants';
import type { Traits, WishKind } from '../world/types';
import type { EffectiveAbilities } from '../world/abilities';
import { MID_PIVOT } from './body';
import type { Bounds, FishBody, MoveCommand } from './body';
import { maxHalfWidth } from './fishRender';
import type { Hole } from '../tank/shapes';
import type { ToyTask } from '../games/types';
import { BottleVisit } from './bottleVisit';
import type { BottleSense } from './bottleVisit';

export type BehaviourId =
  | 'cruise'
  | 'rest'
  | 'investigate'
  | 'forage'
  | 'eat'
  | 'beg'
  | 'hide'
  | 'greet'
  | 'follow'
  | 'bubbles'
  | 'patrol'
  | 'sulk'
  | 'surface'
  | 'startle'
  | 'play'
  | 'ask'
  | 'dash'
  | 'chase'
  | 'snail'
  | 'ride'
  | 'carry'
  | 'leap'
  | 'toy'
  | 'bottle'
  | 'dead';

const CHOOSABLE: BehaviourId[] = [
  'cruise',
  'rest',
  'investigate',
  'forage',
  'eat',
  'beg',
  'hide',
  'greet',
  'follow',
  'bubbles',
  'patrol',
  'sulk',
  'surface',
  'ask',
  'dash',
  'chase',
  'snail',
  'ride',
  'leap',
];
/** In a lesson the toy is one more thing the fish may choose; outside one it is not weighed at all, so ordinary days run as they always have. */
const IN_LESSON: BehaviourId[] = [...CHOOSABLE, 'toy'];

export interface PelletView {
  id: number;
  x: number;
  y: number;
  settled: boolean;
}

export interface Poi {
  key: string;
  x: number;
  y: number;
  kind: 'plant' | 'rock' | 'snail' | 'aerator' | 'egg' | 'tap' | 'hole' | 'thing';
  cover: boolean;
  /** Layer: 0 front, 1 back. */
  z: number;
  /** The opening of a cave or a wished home, for kind 'hole'. */
  hole?: Hole;
  /** Whether the fish is small enough to go in. */
  fits?: boolean;
  /** For a snail: its id, and whether it is pulled into its shell now. */
  id?: number;
  retracted?: boolean;
}

export interface PointerView {
  x: number;
  y: number;
  down: boolean;
  dragging: boolean;
  idleFor: number;
  /** A mouse cursor resting in the water by itself, not pressed and not over the HUD: on a computer the fish may come to it. */
  hover: boolean;
}

export interface Senses {
  time: number;
  bounds: Bounds;
  surfaceY: number;
  /** The front gravel's top row, and the floor of the back layer. */
  gravelY: number;
  backFloorY: number;
  width: number;
  night: number;
  hunger: number;
  stress: number;
  bond: number;
  health: number;
  traits: Traits;
  stage: Stage;
  swimBladder: number;
  pellets: PelletView[];
  pois: Poi[];
  aerator: Pt;
  pointer: PointerView | null;
  anticipation: number;
  feedX: number;
  canEat: boolean;
  game: { id: number; x: number; y: number; r: number }[] | null;
  /** A toy of a game the owner teaches the fish, in a lesson or a game; null otherwise. */
  toy: ToyTask | null;
  /** What the fish wants by itself now, once its mind has woken; null when nothing, or when the owner cannot be asked. */
  want: WishKind | null;
  /** Where the "?" button sits across the tank, where the fish comes to ask; null when unknown. */
  askX: number | null;
  /** What the fish can do now with what it has practised, for its stage and condition (see abilities.ts). */
  abilities: EffectiveAbilities;
  /** Times it has ridden the bubble stream; a fish that has learned to likes to do it again. */
  rides: number;
  /** The mounds of gravel the fish has built: where each is, the floor row it rises from, its layer and size. */
  mounds: { x: number; y: number; z: number; size: number }[];
  /** Whether the fish could leap out of the water now; the world keeps a leap rare (see leapReady). */
  leapReady: boolean;
  /** The message bottle: where its mouth is and whether there is something to read or put in (see bottleVisit.ts). */
  bottle?: BottleSense | null;
}

export interface BrainOutputs {
  /** Pellets the fish reached this frame. */
  eat: number[];
  /** Game bubbles the fish popped this frame. */
  pops: number[];
  /** Horizontal positions where the fish broke the surface. */
  ripples: number[];
  /** Bursts of energy the fish finished this frame, each by how full a burst it was, 0 to 1; they train its stamina. */
  bursts: number[];
  /** Snails the fish nudged with its snout this frame, by id. */
  nudges: number[];
  /** Rides up the bubble stream the fish finished this frame. */
  rides: number;
  /** Specks of gravel the fish dropped this frame, where across the tank and in which layer. */
  drops: { x: number; z: number }[];
  /** Leaps out of the water the fish began this frame. */
  leaps: number;
  /** The fish nosed the bottle and read the owner's message, or put in its own, this frame. */
  bottle?: 'read' | 'write';
}

/** Hints from the mind layer (Claude). Neutral until the mind exists. */
export interface MindHints {
  /** -1 low, 0 neutral, 1 high spirits. */
  mood: number;
  /** A point of interest the fish wants to inspect, by key. */
  interest: string | null;
}

const rnd = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);

/** A steer for a point, as each behaviour asks for one. */
const cmd2 = (x: number, y: number, speed: number, arrive = 10, urgency = 0.1, steep = false, wander = 0.35): MoveCommand => ({
  tx: x,
  ty: y,
  speed,
  arrive,
  urgency,
  steep,
  wander,
});

/** How far a leap carries across for each pixel it rises: under forty degrees from level. */
const LEAP_SLANT = 1.25;

/** Rides after which a fish has learned to love the bubble stream; more rides make it no keener. */
export const RIDES_LEARNED = 12;

/**
 * A yes, shown head-on: two small dips, down and back up, with a breath between them,
 * deep enough to read at a glance on a phone and a little deeper for a big fish.
 * W is the fish's half-height. YES_BOB is how many seconds the two take.
 */
const YES_BOB = 0.86;
const yesDip = (t: number, W: number): number => {
  const u = (t < 0.5 ? t : t - 0.5) / 0.36;
  return u >= 0 && u <= 1 ? clamp(0.5 * W, 2, 4) * Math.sin(Math.PI * u) : 0;
};

/** Asking: two quick nudges down toward the "?" below, a pause, and again. */
const nudgeDip = (t: number, W: number): number => {
  const v = t % 2.5;
  const u = (v < 0.45 ? v : v - 0.45) / 0.25;
  return u >= 0 && u <= 1 ? clamp(0.3 * W, 2, 3) * Math.sin(Math.PI * u) : 0;
};

/** Why the fish started a behaviour: the end of the last one, a better option, or an event. */
export type Trigger = 'done' | 'better' | 'tap-fright' | 'tap-curious' | 'drag' | 'game' | 'food-found' | 'death' | 'wish' | 'speck' | 'mod';

export interface Decision {
  t: number;
  chosen: BehaviourId;
  trigger: Trigger;
  /** The options in contention, after habituation and noise, best first. */
  top: { id: BehaviourId; score: number }[];
  /** The chance the roll gave the chosen option; 1 for an event that forces it. */
  chance: number;
}

/** What has to be true for each behaviour to appear, for testers who have not seen it yet. */
export const BEHAVIOUR_GATES: Record<string, string> = {
  cruise: 'ANY TIME BY DAY WHILE IT IS NOT TIRED.',
  rest: 'WHEN IT IS TIRED, AT NIGHT, OR WHEN IT IS WEAK.',
  investigate: 'WHEN IT IS CURIOUS AND SOMETHING IS NEW; A NEW PLANT OR ROCK HELPS.',
  forage: 'WHEN IT IS HUNGRY; GREEDY FISH FORAGE MORE.',
  eat: 'DROP FOOD WHILE ITS STOMACH IS NOT FULL.',
  beg: 'IN THE HOUR BEFORE A FEEDING TIME IT HAS LEARNED.',
  hide: 'WHEN IT IS STRESSED OR FRIGHTENED; SHY FISH HIDE MORE, AND A FRIGHTENED SMALL FISH MAY GO INTO THE CAVE.',
  greet: 'COME BACK AFTER AT LEAST TWO MINUTES AWAY.',
  follow: 'DRAG A FINGER THROUGH THE WATER; BOLD, BONDED FISH FOLLOW.',
  bubbles: 'BY DAY, IN PLAYFUL FISH THAT ARE NOT TIRED.',
  patrol: 'WHEN STRESS RISES ABOVE 0.35.',
  sulk: 'AFTER MORE THAN A DAY ALONE, IN A FISH WITH A WEAK BOND.',
  surface: 'NOW AND THEN BY DAY; CURIOUS FISH DO IT MORE.',
  ask: 'ONCE ITS MIND HAS WOKEN, WHEN IT WANTS SOMETHING BY ITSELF: THE ? BUTTON GETS A DOT.',
  dash: 'A LIVELY, PLAYFUL FISH NOW AND THEN, MOST OFTEN AFTER A MEAL OR WHEN YOU ARRIVE.',
  chase: 'ON A COMPUTER, REST THE MOUSE IN THE WATER: A BOLD FISH COMES TO LOOK, A PLAYFUL ONE CHASES IT MOVING, A SHY ONE KEEPS AWAY. IT TIRES OF IT.',
  snail: 'A CURIOUS FISH WATCHES A SNAIL FROM CLOSE BY; A BOLD, PLAYFUL ONE NUDGES IT, AND THE SNAIL PULLS INTO ITS SHELL.',
  ride: 'A PLAYFUL FISH NOW AND THEN LETS THE STREAM OF BUBBLES CARRY IT UP; EACH RIDE MAKES THE NEXT MORE LIKELY.',
  carry: 'A CURIOUS OR GREEDY FISH FORAGING NOW AND THEN PICKS UP A SPECK OF GRAVEL AND CARRIES IT TO ITS FAVOURITE SPOT.',
  leap: 'RARELY, BY DAY, A BOLD, PLAYFUL FISH WHOSE SPEED AND AGILITY GAMES HAVE TRAINED HIGH. A FEW TIMES A DAY AT MOST.',
  toy: 'PLAY > TEACH A GAME: IN A LESSON THE FISH COMES TO THE TOY AS IT LEARNS, AND IN A GAME IT PLAYS AS WELL AS IT KNOWS THE GAME.',
  bottle: 'TAP THE BOTTLE ON THE GRAVEL AND WRITE TO THE FISH: IT SWIMS THERE TO READ IT, AND MAY COME BACK TO WRITE.',
};

export class Brain {
  current: BehaviourId = 'cruise';
  private until = 0;
  private target: Pt = { x: 0, y: 0 };
  private anchor: Pt = { x: 0, y: 0 };
  private count = 0;
  private sub = 0;
  private subUntil = 0;
  private poi: Poi | null = null;
  private lastCheck = 0;
  private zoomUntil = 0;
  private fullUntil = 0;
  private greetPending = false;
  private sulkPending = false;
  /** An answer to an offer, waiting until the fish is free to show it. */
  private answer: { kind: 'yes' | 'no' | 'unclear'; at: number; glint?: number } | null = null;
  /** The greeting under way is a yes to an offer. */
  private answerYes = false;
  /** Until then the fish holds still in a three-quarter view, puzzled by an offer. */
  private puzzleUntil = 0;
  /** Until then a fish in its hole that likes an offer glints its eyes, twice. */
  glintUntil = 0;
  /** Showing you something at the glass: until when it may still be stopping or settling side-on (0 once it faces you), and when it began to bob or nudge (0 until it faces you). */
  private stillBy = 0;
  private bobAt = 0;
  private threat: Pt | null = null;
  private wall = 1;
  private currentScore = 0.3;
  /** The depth the current behaviour swims at: 0 front, 1 back. */
  private depthGoal = 0;
  /** When the fish last crossed between the layers, so it does not flit back and forth. */
  private lastCrossAt = -1e9;
  private lastZ = 0;
  /** Which way along the gravel a foraging fish is working, where it has got to, how far its patch reaches, and what it still hopes to find there. */
  private forageDir = 1;
  private forageX = 0;
  private patch = 12;
  private patchValue = 1;
  /** A resting fish settles where it arrives, until it drifts well away. */
  private restLatched = false;
  /**
   * Use of a cave or another hole: going to its mouth, turning into it, going
   * in, staying inside, peeking out, coming out. Null when the fish is out in the tank.
   */
  den: {
    key: string;
    phase: 'approach' | 'turn' | 'in' | 'inside' | 'peek' | 'out';
    since: number;
    /** The longest it means to stay this time, in seconds. */
    cap: number;
    /** It has stayed long enough and will come out whatever it does next. */
    leave: boolean;
    peekUntil: number;
    /** Asleep in its home for the night: it stays in until morning, and only food or death bring it out sooner. */
    sleep?: boolean;
  } | null = null;
  /** The hole the fish calls home, by its key, kept from night to night. */
  homeKey: string | null = null;
  /** A behaviour waiting for the fish to come out of a hole first. */
  private afterDen: { id: BehaviourId; trigger: Trigger } | null = null;
  /** Grows while the fish is in a hole and fades over minutes. */
  denUse = 0;
  /** How well the fish knows each hiding place; a frightened fish flees to the one it knows. */
  private known: Record<string, number> = {};
  fatigue = 0.2;
  curiosity = 0.6;
  fear = 0;
  gulp = 0;
  lookAt: Pt | null = null;
  habituation: Partial<Record<BehaviourId, number>> = {};
  novelty: Record<string, number> = {};
  timeIn: Partial<Record<BehaviourId, number>> = {};
  history: { id: BehaviourId; t: number }[] = [];
  lastScores: { id: BehaviourId; score: number }[] = [];
  /** The last twenty decisions, newest last. */
  decisions: Decision[] = [];
  mind: MindHints = { mood: 0, interest: null };
  /** When the fish last ate and when the owner last arrived, which put it in the mood for a burst of energy. */
  private lastAteAt = -1e9;
  private arrivedAt = -1e9;
  private arrived = false;
  /** A burst of energy: when it ends, how many legs it planned, whether one is under way, and when the next may come. */
  private dashEnd = 0;
  private dashLegs = 0;
  private dashing = false;
  private dashReadyAt = 0;
  /**
   * The cursor on a computer: how tired of it the fish has grown (it rises while the fish plays
   * with it and fades over minutes), how fast it has been moving, and how the fish takes it this
   * time: coming to look, chasing, or keeping away.
   */
  cursorTired = 0;
  private cursorSpeed = 0;
  private cursorAt: Pt | null = null;
  private chaseMode: 'inspect' | 'chase' | 'wary' = 'inspect';
  private chaseBursts = 0;
  private chaseOffSince = 0;
  /** Bursts finished between frames, as a chase ends, waiting to be reported with the next frame's outputs. */
  private spent: number[] = [];
  /** Whether this visit to a snail ends in a nudge. */
  private willNudge = false;
  /** A speck of gravel held in its mouth, drawn as a dot at its snout, and the layer it is taking it to. */
  carrying = false;
  private carryZ = 0;
  /** A leap: which way it goes, how high its snout rises above the surface and how long it is in the air, and when the run for it must be done. */
  private leapPlan = { dir: 1, height: 0, aloft: 0, runBy: 0 };
  /**
   * A toy of a taught game: what the fish means to do with it this time (only look at it, nose
   * it, do the task, or, distracted, swim off for a moment), how far off its aim is this time
   * (a fish that knows the game well aims true), and whether it has seen the bell ring.
   */
  toyPlan: 'look' | 'nose' | 'task' | 'away' = 'look';
  /** Where the snout was when the fish last came out of a turn through the depth, and whether it is turning now. */
  private flipEnd: Pt | null = null;
  private wasFlipping = false;
  private toyAim = 0;
  private toyRang = false;
  /** A trip to the message bottle, to read or to write. */
  private visit = new BottleVisit();

  /** Called when the owner opens the tank after being away. */
  onOwnerArrive(hoursAway: number, bond: number): void {
    if (hoursAway > 24 && bond < 0.6) this.sulkPending = true;
    else this.greetPending = true;
    this.arrived = true;
  }

  /** Whether the fish is in or going into a hole, out of reach. */
  private get tucked(): boolean {
    return !!this.den && (this.den.phase === 'turn' || this.den.phase === 'in' || this.den.phase === 'inside');
  }

  /** Reaction to a tap on the glass. */
  onTap(p: Pt, body: FishBody, s: Senses): 'startled' | 'curious' | 'ignored' {
    if (this.current === 'dead' || this.current === 'play' || (this.current === 'toy' && s.toy && !s.toy.lesson)) return 'ignored';
    if (this.tucked) {
      // In its hole the fish feels the knock and stays put a little longer.
      this.fear = clamp01(this.fear + 0.15);
      if (this.den!.phase === 'inside') this.until += rnd(4, 10);
      return 'ignored';
    }
    const d = dist(body.x, body.y, p.x, p.y);
    const near = 26 + body.length * 0.35;
    // The glass is at the front: a fish in the back layer is further from the knock.
    const threat = clamp01(1 - d / near) * (1 - 0.8 * s.bond) * (1.3 - s.traits.boldness) * (1 - 0.45 * clamp01(body.z));
    if (threat > 0.28) {
      this.fear = clamp01(this.fear + threat);
      this.threat = { ...p };
      this.force('startle', 'tap-fright', body, s);
      return 'startled';
    }
    if (s.bond > 0.3 && d < near * 2.2) {
      this.poi = { key: 'tap', x: p.x, y: p.y, kind: 'tap', cover: false, z: 0 };
      this.force('investigate', 'tap-curious', body, s, true);
      return 'curious';
    }
    return 'ignored';
  }

  /**
   * A wished thing with rules of its own calls the fish to come and look at it, or frightens it
   * off. A fish playing, eating, in its hole or asleep is left as it is.
   */
  onThing(kind: 'call' | 'scare', p: Pt, z: number, body: FishBody, s: Senses): void {
    if (this.current === 'dead' || this.current === 'play' || this.current === 'eat' || this.current === 'toy' || this.den || (this.current === 'rest' && s.night > 0.5)) return;
    if (kind === 'scare') {
      this.fear = clamp01(this.fear + 0.45);
      this.threat = { x: p.x, y: p.y };
      this.force('startle', 'mod', body, s);
      return;
    }
    this.poi = { key: 'mod', x: p.x, y: p.y, kind: 'tap', cover: false, z: z > 0.5 ? 1 : 0 };
    this.force('investigate', 'mod', body, s, true);
  }

  /**
   * The owner has just offered something: a fish free to answer is drawn to come
   * and look while it is judged. One that could not show an answer either, being
   * in its hole, frightened or asleep at night, stays where it is.
   */
  onAsked(night: number): void {
    if (this.current === 'dead' || this.den || this.fear > 0.2 || (this.current === 'rest' && night > 0.5)) return;
    this.greetPending = true;
  }

  /**
   * The fish's answer to an offer, shown without words once it is free to:
   * a yes comes to the glass, faces you with both eyes and bobs; a no turns
   * side-on, away from you, and swims to the back; an offer it did not
   * understand gets a moment's puzzled three-quarter look. A frightened or
   * sleeping fish, or one in its hole, does not drop what it is doing: in its
   * hole, or turning into it, a yes only glints its eyes once it is inside, or
   * is shown at the glass if it comes out first, and an answer not shown in
   * twenty seconds lapses. One on its way to its hole and free to answer turns
   * back to show you a yes.
   */
  onWish(answer: 'yes' | 'no' | 'unclear', body: FishBody, s: Senses): void {
    if (this.current === 'dead') return;
    this.answer = { kind: answer, at: s.time };
    this.showAnswer(body, s);
  }

  private showAnswer(body: FishBody, s: Senses): void {
    const a = this.answer;
    if (!a) return;
    if (s.time - a.at > 20 || this.current === 'dead') {
      this.answer = null;
      return;
    }
    const busy = this.current === 'startle' || this.current === 'play' || this.current === 'toy' || this.current === 'eat' || (this.current === 'rest' && s.night > 0.5);
    // Only on its way to its hole is a fish free to come and show a yes; once it turns in, it stays. One
    // going there to rest keeps going, and glints the yes from inside, so a tired fish still gets its rest.
    const inDen = !!this.den && !(a.kind === 'yes' && this.den.phase === 'approach' && this.current !== 'rest');
    // Frightened is as think() has it: above 0.2 the fish keeps to the back, where it could not show a yes.
    if (this.fear > 0.2 || inDen || busy) {
      // Deep in its hole, where a glint shows, a yes glints its eyes, twice. Turning in or going in, it
      // waits until the fish is inside; a glint cut short by coming out is shown again inside, or the
      // yes is shown at the glass once the fish is out and free.
      if (a.kind === 'yes') {
        if (this.den?.phase !== 'inside') a.glint = undefined;
        else if (a.glint === undefined) {
          a.glint = s.time;
          this.glintUntil = s.time + 1;
        } else if (s.time >= this.glintUntil) this.answer = null;
      }
      return;
    }
    this.answer = null;
    if (a.kind === 'unclear') {
      this.puzzleUntil = s.time + 1.2;
      return;
    }
    if (a.kind === 'yes') {
      this.greetPending = true;
      this.answerYes = true;
      this.force('greet', 'wish', body, s);
      return;
    }
    this.force('cruise', 'wish', body, s);
    this.depthGoal = 1;
    const b = s.bounds;
    this.target = { x: body.x < s.width / 2 ? b.right - 8 : b.left + 8, y: (b.top + s.backFloorY) / 2 };
  }

  /** The fish tried to eat but its stomach was full. */
  full(now: number): void {
    this.fullUntil = now + 25;
    if (this.current === 'eat') this.until = 0;
  }

  think(dt: number, body: FishBody, s: Senses, out: BrainOutputs): MoveCommand {
    const now = s.time;
    if (this.arrived) {
      this.arrived = false;
      this.arrivedAt = now;
    }
    if (this.spent.length) out.bursts.push(...this.spent.splice(0));
    this.updateDrives(dt, body, s);
    this.gulp = Math.max(0, this.gulp - dt);
    if (this.lastZ < 0.5 !== body.z < 0.5) this.lastCrossAt = now;
    if (this.wasFlipping && !body.flipping) this.flipEnd = { x: body.x, y: body.y };
    this.wasFlipping = body.flipping;
    this.lastZ = body.z;

    if (s.game && this.current !== 'play' && this.current !== 'dead') this.force('play', 'game', body, s);
    if (!s.game && this.current === 'play') this.until = 0;
    // A taught game holds the fish's attention as Bubble Tap does; in a lesson the toy is one thing among others it may do.
    if (s.toy && !s.toy.lesson && this.current !== 'toy' && this.current !== 'dead') this.force('toy', 'game', body, s);
    if (!s.toy && this.current === 'toy') this.until = 0;
    if (s.pointer?.down && s.pointer.dragging && this.current !== 'follow' && this.current !== 'startle') {
      if (this.score('follow', body, s) > 0.45) this.force('follow', 'drag', body, s);
    }

    if (now >= this.until) this.decide(body, s);
    else if (now - this.lastCheck > 1.5 && this.current !== 'startle' && this.current !== 'play' && !(this.current === 'toy' && s.toy && !s.toy.lesson)) {
      this.lastCheck = now;
      const scores = this.scoreAll(body, s);
      this.currentScore = scores.find((x) => x.id === this.current)?.score ?? this.currentScore;
      const best = scores[0];
      // A burst of energy lasts seconds and is not cut short by a passing urge; only food or fear stops it.
      // Nor is a snail it has begun to watch: food, fear or you coming draw it away.
      const pressing = best?.id === 'eat' || best?.id === 'hide' || (this.current === 'snail' && best?.id === 'greet');
      const keep = (this.current === 'dash' || this.current === 'leap' || (this.current === 'snail' && this.sub >= 1)) && !pressing;
      if (best && !keep && best.id !== this.current && best.score > this.currentScore * 1.5 + 0.12) this.decide(body, s, scores, 'better');
    }
    if (this.answer) this.showAnswer(body, s);
    let command = this.den ? this.denTick(body, s) ?? this.tick(dt, body, s, out) : this.tick(dt, body, s, out);
    // Puzzled by an offer, it holds still for a moment and looks at you sideways.
    if (!this.den && now < this.puzzleUntil && this.current !== 'startle' && this.current !== 'play' && this.current !== 'toy')
      command = { tx: body.x, ty: body.y, speed: 0, arrive: 6, urgency: 0, steep: true, wander: 0, face: 0.62, near: 4 + body.length * 0.1 };
    if (command.depth === undefined) command.depth = this.depthGoal;
    // A frightened fish keeps to the back until its fear fades; food, play and your finger bring it forward.
    if (this.fear > 0.2 && !this.den && this.current !== 'eat' && this.current !== 'play' && this.current !== 'toy' && this.current !== 'follow')
      command.depth = Math.max(command.depth, 0.55 + 0.45 * this.fear);
    return command;
  }

  private updateDrives(dt: number, body: FishBody, s: Senses): void {
    const t = s.traits;
    this.fatigue = clamp01(this.fatigue + dt * (0.0035 + 0.012 * body.thrust) * (1 + s.night * 0.8));
    const restingInside = this.den?.phase === 'inside';
    if ((this.current === 'rest' && body.speed < body.cruise * 0.35) || restingInside) this.fatigue = clamp01(this.fatigue - dt * 0.025);
    this.curiosity = clamp01(this.curiosity + dt * 0.006 * (0.4 + t.curiosity));
    if (this.current === 'investigate') this.curiosity = clamp01(this.curiosity - dt * 0.05);
    // Fear fades, fastest out of sight in a hole.
    this.fear *= Math.exp(-dt / (restingInside ? 2.5 : this.current === 'hide' ? 4 : 8));
    this.denUse = restingInside ? Math.min(1, this.denUse + dt / 90) : this.denUse * Math.exp(-dt / 240);
    // Playing with the cursor wears its interest down within a minute; away from it, it comes back over minutes.
    this.cursorTired = this.current === 'chase' ? Math.min(1, this.cursorTired + dt * 0.025) : this.cursorTired * Math.exp(-dt / 150);
    const p = s.pointer?.hover ? s.pointer : null;
    if (p && this.cursorAt && dt > 0) this.cursorSpeed += (dist(p.x, p.y, this.cursorAt.x, this.cursorAt.y) / dt - this.cursorSpeed) * (1 - Math.exp(-dt * 4));
    else this.cursorSpeed = 0;
    this.cursorAt = p ? { x: p.x, y: p.y } : null;
    const decay = Math.exp(-dt / 150);
    for (const k of Object.keys(this.habituation) as BehaviourId[]) this.habituation[k]! *= decay;
    this.habituation[this.current] = Math.min(1, (this.habituation[this.current] ?? 0) + dt * 0.02);
    for (const k of Object.keys(this.novelty)) this.novelty[k] = Math.min(1, this.novelty[k] + dt * 0.002);
    this.timeIn[this.current] = (this.timeIn[this.current] ?? 0) + dt;
  }

  private noveltyOf(p: Poi): number {
    if (!(p.key in this.novelty)) this.novelty[p.key] = 1;
    return this.novelty[p.key];
  }

  private score(id: BehaviourId, body: FishBody, s: Senses): number {
    const t = s.traits;
    const night = s.night;
    const ill = s.health < 0.5 ? s.health * 2 : 1;
    const mood = this.mind.mood;
    switch (id) {
      case 'cruise':
        return Math.max(0, 0.32 + 0.25 * t.activity - 0.45 * this.fatigue - 0.35 * night + 0.1 * mood) * ill;
      case 'rest':
        return 0.05 + 0.9 * this.fatigue + 0.7 * night + 0.15 * (1 - t.activity) + (s.health < 0.5 ? 0.3 : 0);
      case 'investigate': {
        let best = 0;
        // Snails are watched as they crawl, by the snail behaviour.
        for (const p of s.pois) if (p.kind !== 'snail') best = Math.max(best, this.noveltyOf(p));
        return (0.1 + 0.6 * this.curiosity) * (0.5 + t.curiosity) * best * (1 - 0.6 * night) * ill;
      }
      case 'forage':
        return (0.06 + 0.45 * s.hunger) * (0.5 + t.greed) * (1 - 0.5 * night);
      case 'eat': {
        const sated = s.time < this.fullUntil && s.hunger < 0.5;
        if (!s.pellets.length || !s.canEat || sated) return 0;
        const appetite = 1.3 * (0.25 + s.hunger) * (0.6 + t.greed);
        // In a lesson the fish knows a treat when one falls beside it.
        return s.toy?.lesson ? Math.max(appetite, 0.9 + 0.5 * s.hunger) : appetite;
      }
      case 'toy': {
        // In a lesson the toy draws a fish more the better it knows the game, a curious fish to a new
        // toy, and most of all a fish that has just had a treat there. New to it, the fish mostly
        // ignores it. In a game the toy holds its attention without a score (see think).
        const k = s.toy;
        if (!k?.lesson) return 0;
        const novelty = this.novelty.toy ?? 1;
        const draw = 0.1 + 0.3 * t.curiosity * novelty + 0.8 * k.skill + 0.9 * k.pull;
        return draw * (0.8 + 0.4 * s.bond) * (1 - 0.6 * night) * ill * (1 - this.fear);
      }
      case 'beg':
        return s.pellets.length ? 0 : s.anticipation * (0.35 + s.hunger) * 1.3;
      case 'hide':
        return (0.6 * s.stress + 0.9 * this.fear) * (1.25 - t.boldness);
      case 'greet':
        return this.greetPending ? (0.5 + s.bond) * (0.5 + t.sociability) * 1.3 : 0;
      case 'ask':
        // A fish that wants something comes to show you, now and then, among everything else it does.
        return s.want && !s.pellets.length ? (0.18 + 0.3 * s.bond) * (0.6 + 0.6 * t.sociability) * (1 - 0.7 * night) * (1 - this.fear) * ill : 0;
      case 'follow':
        return s.pointer?.down && s.pointer.dragging ? (0.3 + s.bond) * (0.4 + t.boldness) * 1.5 : 0;
      case 'bubbles':
        return 0.2 * t.playfulness * (1 - this.fatigue) * (1 - night) * ill * (1 + 0.3 * mood);
      case 'patrol':
        return s.stress > 0.35 ? (s.stress - 0.25) * 0.8 * (0.5 + t.activity) : 0;
      case 'sulk':
        return this.sulkPending ? 0.9 * (1.1 - s.bond) : s.bond < 0.12 ? 0.12 : 0;
      case 'surface':
        return (0.04 + 0.08 * t.curiosity) * (1 - night);
      case 'chase':
        return this.cursorDrive(body, s).score;
      case 'bottle':
        return this.visit.score(s, this.fear, this.current);
      case 'leap': {
        // Only a fish the world finds ready leaps, and even then seldom: a bold, playful fish full of energy,
        // and one already in the upper water, where the surface tempts it.
        if (!s.leapReady) return 0;
        const high = clamp01(1 - (body.y - s.surfaceY - 30) / 60);
        return 0.45 * t.playfulness * t.boldness * high * (1 - this.fatigue) * (1 - night) * ill * (1 - this.fear);
      }
      case 'ride': {
        // A playful fish learns to let the bubbles carry it up: the more it has ridden, the more it likes to, up to a point.
        const learned = Math.min(1, s.rides / RIDES_LEARNED);
        return t.playfulness * (0.04 + 0.3 * learned) * (1 - this.fatigue) * (1 - night) * ill * (1 - this.fear);
      }
      case 'snail': {
        // A curious fish likes to watch a snail crawl, a snail it has not watched lately most.
        const snail = this.pickSnail(body, s);
        if (!snail) return 0;
        return (0.1 + 0.4 * t.curiosity) * (0.4 + 0.6 * this.curiosity) * this.noveltyOf(snail) * (1 - 0.7 * night) * ill * (1 - this.fear);
      }
      case 'dash': {
        // A lively, playful fish sometimes has a burst of energy: now and then, and most of all
        // after a meal or when you come. It needs breath between bursts, more if it has little stamina.
        if (s.time < this.dashReadyAt || this.fear > 0.3) return 0;
        const lively = clamp01(0.55 * t.playfulness + 0.45 * t.activity);
        const spur = (s.time - this.lastAteAt < 40 ? 0.35 : 0) + (s.time - this.arrivedAt < 60 ? 0.3 : 0);
        return (0.1 + 0.25 * lively + spur * lively) * lively * (1 - this.fatigue) * (1 - night) * ill * (1 + 0.3 * mood);
      }
      default:
        return 0;
    }
  }

  private scoreAll(body: FishBody, s: Senses): { id: BehaviourId; score: number }[] {
    const list = (s.toy?.lesson ? IN_LESSON : CHOOSABLE).map((id) => {
      const h = this.habituation[id] ?? 0;
      return { id, score: this.score(id, body, s) * (1 - 0.75 * h) * rnd(0.85, 1.15) };
    }).filter((x) => x.score > 0.005);
    // The bottle is scored apart, and only while there is something there, so it draws no random number otherwise.
    // In a lesson the fish keeps to its toy; it goes to the bottle once the lesson is over.
    const bottle = s.toy?.lesson ? 0 : this.score('bottle', body, s);
    if (bottle > 0.005) list.push({ id: 'bottle', score: bottle * (1 - 0.75 * (this.habituation.bottle ?? 0)) * rnd(0.85, 1.15) });
    list.sort((a, b) => b.score - a.score);
    this.lastScores = list.slice(0, 5);
    return list;
  }

  private record(t: number, chosen: BehaviourId, trigger: Trigger, top: { id: BehaviourId; score: number }[], chance: number): void {
    this.decisions.push({ t, chosen, trigger, top: top.map((x) => ({ id: x.id, score: Math.round(x.score * 100) / 100 })), chance: Math.round(chance * 100) / 100 });
    if (this.decisions.length > 20) this.decisions.shift();
  }

  /** Starts a behaviour that an event forces, and records why. */
  private force(id: BehaviourId, trigger: Trigger, body: FishBody, s: Senses, keepPoi = false): void {
    this.record(s.time, id, trigger, this.lastScores.slice(0, 4), 1);
    this.begin(id, body, s, keepPoi, trigger);
    // The next look for something better comes a while after this start, not against an old score;
    // an answer to an offer is not dropped for anything much less pressing.
    this.lastCheck = s.time;
    if (trigger === 'wish') this.currentScore = Math.max(this.currentScore, 1);
  }

  private decide(body: FishBody, s: Senses, scores = this.scoreAll(body, s), trigger: Trigger = 'done'): void {
    const top = scores.slice(0, 4);
    const total = top.reduce((a, x) => a + x.score * x.score, 0);
    let roll = Math.random() * total;
    let chosen: BehaviourId = 'cruise';
    for (const x of top) {
      roll -= x.score * x.score;
      if (roll <= 0) {
        chosen = x.id;
        break;
      }
    }
    this.currentScore = top.find((x) => x.id === chosen)?.score ?? 0.2;
    this.lastCheck = s.time;
    const picked = top.find((x) => x.id === chosen);
    this.record(s.time, chosen, trigger, top, picked && total > 0 ? (picked.score * picked.score) / total : 1);
    this.begin(chosen, body, s, false, trigger);
  }

  /**
   * Where to hide or rest. Every hole the fish fits, every plant and rock at
   * the back, the back corners and, for rest, the spot it is in are scored:
   * how good a shelter it is (a shy fish weighs that more), how near (a
   * frightened fish takes nearer cover), whether it lies away from a threat,
   * and how well the fish knows it. The pick is drawn in proportion to the
   * squared scores, as behaviours are, so it varies but favours the best.
   */
  private pickCover(body: FishBody, s: Senses, purpose: 'hide' | 'rest', home: Poi | null = null): { poi: Poi | null; x: number; y: number; z: number } {
    const W = maxHalfWidth(body.length, s.stage);
    const back = s.backFloorY;
    const hide = purpose === 'hide';
    const cands: { poi: Poi | null; x: number; y: number; z: number; q: number; key: string }[] = [];
    for (const p of s.pois) {
      if (p.kind === 'hole' && p.fits && p.z === 1) cands.push({ poi: p, x: p.x, y: p.y, z: 1, q: hide ? 1 : 0.3 + 0.5 * s.night, key: p.key });
      else if (p.kind === 'plant' && p.z === 1) cands.push({ poi: p, x: p.x, y: Math.max(p.y, back - W - 8), z: 1, q: hide ? 0.6 : 0.45, key: p.key });
      else if (p.kind === 'rock' && p.z === 1) cands.push({ poi: p, x: p.x, y: Math.max(p.y, back - W - 8), z: 1, q: hide ? 0.5 : 0.35, key: p.key });
      // By day a resting fish is as happy beside a plant or a rock at the front, where you can see it.
      else if (!hide && (p.kind === 'plant' || p.kind === 'rock') && p.z === 0)
        cands.push({ poi: p, x: p.x, y: Math.max(p.y, s.gravelY - W - 8), z: 0.1, q: 0.55 * (1 - 0.6 * s.night), key: p.key });
    }
    for (const side of [-1, 1])
      cands.push({ poi: null, x: side < 0 ? s.bounds.left + 6 : s.bounds.right - 6, y: back - W - 3, z: 1, q: hide ? 0.3 : 0.2, key: `corner${side}` });
    // A home it has outgrown: on the floor at the back, by its door, the best place to sleep.
    if (home && !home.fits) cands.push({ poi: null, x: home.x, y: back - W - 3, z: 1, q: 1, key: home.key });
    if (!hide) cands.push({ poi: null, x: body.x, y: body.y, z: clamp01(body.z), q: 0.5, key: 'here' });
    const reach = 90 * (1 - 0.6 * this.fear);
    const bold = s.traits.boldness;
    const scored = cands.map((c) => {
      const d = Math.hypot(c.x - body.x, c.y - body.y) + 60 * Math.abs(c.z - clamp01(body.z));
      let away = 1;
      if (hide && this.threat) {
        const vx = c.x - body.x;
        const vy = c.y - body.y;
        const tx = body.x - this.threat.x;
        const ty = body.y - this.threat.y;
        away = 1 + (0.5 * (vx * tx + vy * ty)) / ((Math.hypot(vx, vy) || 1) * (Math.hypot(tx, ty) || 1));
      }
      const known = this.known[c.key] ?? 0;
      const recent = c.poi?.kind === 'hole' ? this.denUse : 0;
      // Home is worth the swim from anywhere in the tank.
      const far = home && c.key === home.key ? 0 : d;
      const score = (Math.pow(c.q, 1.5 - bold) / (1 + far / reach)) * away * (0.7 + 0.6 * known) * (1 - 0.5 * recent);
      return { c, w: score * score };
    });
    let roll = Math.random() * scored.reduce((a, x) => a + x.w, 0);
    for (const x of scored) {
      roll -= x.w;
      if (roll <= 0) return x.c;
    }
    return scored[scored.length - 1].c;
  }

  /**
   * The fish's home: a hole at the back, the cave or a wished home with an opening. One it fits
   * comes first, then the one it knows best, and of two it knows as well the newer, so a home the
   * owner gives it becomes its home once it has got to know it by day. A fish too big for any hole
   * keeps the one it knows best and sleeps beside it.
   */
  home(s: Senses): Poi | null {
    const holes = s.pois.filter((p) => p.kind === 'hole' && p.z === 1 && p.hole);
    if (!holes.length) {
      this.homeKey = null;
      return null;
    }
    const idOf = (p: Poi) => Number(p.key.split(':')[1]) || 0;
    let best = holes[0];
    for (const p of holes.slice(1)) {
      const a = [p.fits ? 1 : 0, this.known[p.key] ?? 0, idOf(p)];
      const b = [best.fits ? 1 : 0, this.known[best.key] ?? 0, idOf(best)];
      if (a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2]) best = p;
    }
    this.homeKey = best.key;
    return best;
  }

  /** Behaviours a fish can carry on inside a hole. */
  private static readonly DEN_KEEPS: BehaviourId[] = ['rest', 'hide'];

  /** Begins already deep in a hole: the owner came back to find the fish hiding or asleep in it. */
  startInDen(poi: Poi, s: Senses): void {
    const night = s.night > 0.5;
    this.current = night ? 'rest' : 'hide';
    this.den = { key: poi.key, phase: 'inside', since: s.time, cap: night ? Infinity : rnd(20, 50), leave: false, peekUntil: 0, sleep: night };
    this.depthGoal = 1;
    this.until = s.time + (night ? rnd(60, 160) : rnd(15, 40));
  }

  /** Sets off for a hole's mouth. */
  private enterDen(poi: Poi, s: Senses, stay: number): void {
    const t = s.traits;
    this.den = {
      key: poi.key,
      phase: 'approach',
      since: s.time,
      // At night it may sleep there for minutes; by day fear and shyness set how long it stays.
      cap: s.night > 0.5 ? rnd(90, 180) : 20 + 40 * this.fear + 20 * (1 - t.boldness),
      leave: false,
      peekUntil: 0,
    };
    this.depthGoal = 1;
    this.until = s.time + stay;
  }

  /** Steers the fish into, inside and out of a hole; null hands control back to the behaviour. */
  private denTick(body: FishBody, s: Senses): MoveCommand | null {
    const d = this.den!;
    const now = s.time;
    const poi = s.pois.find((p) => p.key === d.key);
    if (!poi?.hole) {
      // The hole is gone, taken out by the owner: the fish is back in the open.
      this.den = null;
      this.resumeAfterDen(body, s);
      return null;
    }
    const h = poi.hole;
    const base = { tx: h.x, ty: h.y, arrive: 10, urgency: 0, steep: true, wander: 0 };
    switch (d.phase) {
      case 'approach': {
        // A mouth it cannot reach within a while is given up, so it never hangs about in front of it;
        // going home to sleep, it has longer to cross the tank.
        if (now - d.since > (d.sleep ? 45 : 12)) {
          this.den = null;
          this.resumeAfterDen(body, s);
          return null;
        }
        if (dist(body.x, body.y, h.x, h.y) < Math.max(2.5, h.rx * 0.8) && body.z > 0.9) {
          d.phase = 'turn';
          d.since = now;
        }
        const scared = this.current === 'hide';
        this.lookAt = { x: h.x, y: h.y };
        return { ...base, speed: body.cruise * (scared ? 0.9 + this.fear : 0.6), arrive: 14, urgency: scared ? this.fear : 0.05, depth: 1, wander: 0.05, stop: true };
      }
      case 'turn':
        // At the mouth it turns into the depth, away from the glass.
        if (body.face <= 0.16 && dist(body.x, body.y, h.x, h.y) < 1.5) {
          d.phase = 'in';
          d.since = now;
        }
        return { ...base, speed: 0, depth: 1, face: 0.15, pin: true };
      case 'in':
        if (body.z >= 1.3) {
          d.phase = 'inside';
          d.since = now;
        }
        return { ...base, speed: 0, depth: 1.35, face: 0.15, pin: true };
      case 'inside':
        // Asleep at home, it stays until morning comes.
        if (d.sleep && !d.leave && s.night < 0.3) {
          d.leave = true;
          this.until = 0;
        }
        // It has stayed as long as it meant to: whatever comes next, it comes out first.
        if (!d.leave && now - d.since > d.cap) {
          d.leave = true;
          this.until = 0;
        }
        return { ...base, speed: 0, depth: 1.35, face: 0.15, pin: true };
      case 'peek':
        // Head-on at the mouth, looking out.
        if (now >= d.peekUntil) {
          const back = 0.5 * s.night + 0.3 * this.fear - 0.3 * s.hunger;
          if (!d.leave && Math.random() < back) {
            d.phase = 'in';
            d.since = now;
            this.afterDen = null;
            this.until = now + rnd(10, 30);
          } else d.phase = 'out';
        }
        return { ...base, speed: 0, depth: 1.05, face: 0.15, pin: true };
      case 'out':
        if (body.z <= 1.0) {
          // Out of the hole it turns side-on, about its snout, and goes about its business.
          if (now - d.since > 10) this.known[d.key] = Math.min(1, (this.known[d.key] ?? 0) + 0.15);
          this.den = null;
          this.resumeAfterDen(body, s);
          return null;
        }
        return { ...base, speed: 0, depth: 0.97, face: 0.15, pin: true };
    }
  }

  private resumeAfterDen(body: FishBody, s: Senses): void {
    const next = this.afterDen;
    this.afterDen = null;
    if (next) this.begin(next.id, body, s, false, next.trigger);
    else this.until = 0;
  }

  /** The depth to aim for: where the fish already is, if that lies in the range; otherwise just inside it. */
  private within(body: FishBody, lo: number, hi: number): number {
    const z = clamp01(body.z);
    return z >= lo && z <= hi ? z : z < lo ? Math.min(hi, lo + 0.05) : Math.max(lo, hi - 0.05);
  }

  /**
   * Whether the fish has come right up to the front glass to show you something: in the front
   * layer and drawn at its full size there, not mid-turn, so it does not change size as it shows you.
   */
  private atFront(body: FishBody): boolean {
    return body.z < 0.27 && !body.flipping;
  }

  /** Whether the fish crossed between the layers so lately that it should stay put, unless frightened. */
  private settled(s: Senses): boolean {
    return s.time - this.lastCrossAt < 8 && this.fear <= 0.3;
  }

  private begin(id: BehaviourId, body: FishBody, s: Senses, keepPoi = false, trigger: Trigger = 'done'): void {
    const now = s.time;
    // Asleep in its home at night, it sleeps on: only food or death bring it out before morning.
    if (this.den?.sleep && !this.den.leave && this.den.phase !== 'approach' && id !== 'eat' && id !== 'dead') id = 'rest';
    if (this.den && this.den.phase !== 'approach') {
      if (id === 'dead') {
        this.den = null;
      } else if (this.den.phase === 'peek' || this.den.phase === 'out') {
        // Already on its way out: keep the first plan, unless food, a fright or you come first.
        if (!this.afterDen || id === 'eat' || id === 'startle' || id === 'greet') this.afterDen = { id, trigger };
        this.until = Infinity;
        return;
      } else if (Brain.DEN_KEEPS.includes(id) && !this.den.leave) {
        // Still safe in the hole: it stays for another while.
        this.current = id;
        this.until = now + (id === 'rest' ? (s.night > 0.5 ? rnd(60, 160) : rnd(15, 45)) : rnd(10, 30) * (0.6 + this.fear));
        return;
      } else {
        // Anything else starts once the fish has come out; often it peeks first.
        const peek = Math.random() < 0.4 + 0.4 * this.fear && id !== 'startle';
        this.den.phase = peek ? 'peek' : 'out';
        this.den.peekUntil = now + rnd(0.6, 2.5);
        this.afterDen = { id, trigger };
        this.until = Infinity;
        return;
      }
    } else if (this.den) this.den = null;
    if (this.dashing) this.leaveDash(s);
    // Off to do something else, it lets the speck it carried fall where it is.
    this.carrying = false;
    // A chase of the cursor with a few dashes in it was a burst of its own making, too.
    if (this.current === 'chase' && this.chaseBursts >= 2) this.spent.push(0.5);
    this.chaseBursts = 0;
    if (id !== this.current) {
      this.history.push({ id, t: now });
      if (this.history.length > 60) this.history.shift();
    }
    this.current = id;
    if (id !== 'greet') this.answerYes = false;
    this.sub = 0;
    this.count = 0;
    this.subUntil = now;
    this.lookAt = null;
    this.restLatched = false;
    const b = s.bounds;
    const W = maxHalfWidth(body.length, s.stage);
    const t = s.traits;
    const z = clamp01(body.z);
    const floorFor = (k: number) => s.gravelY + (s.backFloorY - s.gravelY) * clamp01(k);
    // The chance a fish picks the shaded back layer for a cruise: shy fish and night favour it, a close bond less so.
    const backWeight = clamp(0.2 + 0.3 * (1 - t.boldness) + 0.15 * s.night - 0.2 * s.bond, 0.05, 0.8);
    switch (id) {
      case 'cruise':
        this.until = now + rnd(6, 14);
        this.count = 1 + Math.floor(Math.random() * 3);
        this.depthGoal = this.cruiseLayer(body, s, backWeight);
        this.pickWaypoint(body, s);
        break;
      case 'rest': {
        this.until = now + (s.night > 0.5 ? rnd(40, 110) : rnd(10, 35));
        // At night it sleeps at home: inside, if it fits, until morning; otherwise beside it, at the back.
        const home = s.night > 0.5 ? this.home(s) : null;
        if (home?.fits && home.hole) {
          this.enterDen(home, s, 600);
          this.den!.sleep = true;
          this.den!.cap = Infinity;
          break;
        }
        // Too big to get in, it chooses where to sleep as it always has, but by its home is the best place of all.
        const spot = this.pickCover(body, s, 'rest', home);
        if (spot.poi?.kind === 'hole') {
          this.enterDen(spot.poi, s, s.night > 0.5 ? rnd(70, 180) : rnd(20, 60));
          break;
        }
        const goBack = Math.random() < (s.night > 0.5 ? 0.5 + 0.3 * (1 - t.boldness) : 0.15 + 0.35 * (1 - t.boldness) - 0.15 * s.bond);
        this.depthGoal = spot.poi || spot.x !== body.x ? spot.z : this.settled(s) ? z : goBack ? 1 : this.within(body, 0, 0.35);
        const floor = floorFor(this.depthGoal);
        this.target =
          spot.poi || spot.x !== body.x
            ? { x: clamp(spot.x + rnd(-6, 6), b.left + 4, b.right - 4), y: Math.min(spot.y, floor - W - 2) }
            : { x: body.x, y: clamp(body.y, b.top + 4, floor - W - 2) };
        break;
      }
      case 'investigate': {
        this.until = now + rnd(6, 14);
        if (!keepPoi) {
          const wanted = this.mind.interest ? s.pois.find((p) => p.key === this.mind.interest) : undefined;
          this.poi = wanted ?? this.pickPoi(s);
        }
        if (!this.poi) {
          this.until = 0;
          break;
        }
        this.depthGoal = this.poi.z;
        // A hole draws a curious, bold fish in now and then; a timid one only noses at the mouth.
        if (this.poi.kind === 'hole' && this.poi.fits && this.poi.z === 1 && Math.random() < this.curiosity * (0.3 + 0.7 * t.boldness) * 0.6 * (1 - 0.75 * this.denUse)) {
          this.enterDen(this.poi, s, rnd(4, 14));
          break;
        }
        const side = body.x < this.poi.x ? -1 : 1;
        this.anchor = { x: this.poi.x + side * (4 + body.length * 0.18), y: this.poi.y };
        this.target = this.anchor;
        break;
      }
      case 'forage': {
        // The giving-up rule ends the bout; this is only a ceiling.
        this.until = now + 30;
        // Hungry fish forage where the food falls, at the front; otherwise where they are.
        this.depthGoal = s.hunger > 0.5 ? this.within(body, 0, 0.3) : z;
        const layer = this.depthGoal >= 0.5 ? 1 : 0;
        const plants = s.pois.filter((p) => p.kind === 'plant' && p.z === layer);
        const x = plants.length && Math.random() < 0.6 ? plants[Math.floor(Math.random() * plants.length)].x + rnd(-8, 8) : rnd(b.left + 8, b.right - 8);
        const floor = floorFor(this.depthGoal);
        this.anchor = { x: clamp(x, b.left + 4, b.right - 4), y: floor - 1 };
        this.target = { x: this.anchor.x, y: floor - W - 4 };
        // It works along the gravel the way it already faces, and turns at the end of its patch.
        this.forageDir = body.facing;
        this.forageX = this.anchor.x;
        this.patch = Math.max(0.75 * body.length + 10, 18);
        this.patchValue = 1;
        break;
      }
      case 'eat':
        this.until = now + 20;
        this.depthGoal = this.within(body, 0, 0.25);
        break;
      case 'beg':
        this.until = now + rnd(8, 20);
        this.depthGoal = this.within(body, 0, 0.25);
        break;
      case 'hide': {
        this.until = now + rnd(10, 30);
        const spot = this.pickCover(body, s, 'hide');
        if (spot.poi?.kind === 'hole') {
          this.enterDen(spot.poi, s, rnd(12, 40) * (0.6 + this.fear));
          break;
        }
        this.depthGoal = this.within(body, 0.75, 1);
        this.target = { x: clamp(spot.x + rnd(-3, 3), b.left + 4, b.right - 4), y: Math.min(spot.y, floorFor(1) - W - 2) };
        break;
      }
      case 'greet':
        this.greetPending = false;
        // A yes has time for a slow fish to come from the far side and show it.
        this.until = now + (this.answerYes ? 15 : rnd(5, 8));
        this.depthGoal = this.within(body, 0, 0.25);
        break;
      case 'ask': {
        // It goes to the glass by the "?" and shows you it wants something. It has time to get
        // there at its own pace; the nudging has its own time once it arrives.
        this.depthGoal = this.within(body, 0, 0.2);
        this.target = { x: clamp(s.askX ?? s.width * 0.86, b.left + 6, b.right - 6), y: Math.max(b.top + 4, s.gravelY - W - 10) };
        const away = dist(body.x, body.y, this.target.x, this.target.y);
        this.until = now + Math.min(25, 4 + away / Math.max(2, 0.5 * body.cruise));
        break;
      }
      case 'follow':
        this.until = now + 600;
        this.depthGoal = this.within(body, 0, 0.25);
        break;
      case 'bubbles':
        this.until = now + rnd(10, 16);
        this.wall = Math.random() < 0.5 ? -1 : 1;
        this.depthGoal = this.within(body, 0, 0.35);
        break;
      case 'patrol':
        this.until = now + rnd(8, 20);
        this.wall = body.x < s.width / 2 ? -1 : 1;
        this.sub = Math.random() < 0.5 ? 0 : 1;
        this.depthGoal = this.within(body, 0, 0.35);
        break;
      case 'sulk': {
        this.sulkPending = false;
        this.until = now + rnd(20, 50);
        // It sulks at the back, away from the glass and from you.
        this.depthGoal = this.within(body, 0.75, 1);
        const farLeft = (s.pointer?.x ?? s.feedX) > s.width / 2;
        this.wall = farLeft ? -1 : 1;
        this.target = { x: farLeft ? b.left + W + 3 : b.right - W - 3, y: floorFor(1) - W - 2 };
        break;
      }
      case 'surface':
        this.until = now + 8;
        this.depthGoal = this.within(body, 0, 0.35);
        this.target = { x: clamp(body.x + rnd(-25, 25), b.left + 6, b.right - 6), y: s.surfaceY + 1 };
        break;
      case 'startle':
        // A knock on the glass sends it away from the glass, into the back; fear keeps it there a while.
        this.until = now + rnd(0.6, 1);
        this.depthGoal = 1;
        break;
      case 'play':
        this.until = now + 1e6;
        this.depthGoal = this.within(body, 0, 0.25);
        break;
      case 'toy':
        // The toys stand in the front layer. A lesson's bout lasts a while; a game holds it throughout.
        this.until = s.toy?.lesson ? now + rnd(10, 20) : now + 1e6;
        this.depthGoal = 0;
        this.planToy(body, s, true);
        break;
      case 'leap': {
        // The arc: as high as the air above the water allows, long enough in the air to read (longer
        // for a higher leap), and launched at under forty degrees, so that a long body, which follows
        // its head over the arc, bends by no more than a right angle from tail to snout.
        const height = clamp(s.surfaceY - 2 - 0.5 * W, 3, 6 + 0.4 * body.length);
        const aloft = clamp(0.5 + 0.025 * height, 0.55, 1);
        // It has time to get to where it starts its run at its own pace, if it is deep.
        this.leapPlan = { dir: 0, height, aloft, runBy: now + 8 + (2 * Math.max(0, body.y - s.surfaceY)) / Math.max(4, body.cruise) };
        this.depthGoal = 0;
        this.until = now + 16;
        break;
      }
      case 'carry': {
        // To its favourite mound, the biggest it has built; with none yet, to a spot by a plant or a
        // rock in the layer it forages in, or failing that by the glass.
        const fav = s.mounds.reduce<Senses['mounds'][number] | null>((a, m) => (!a || m.size > a.size ? m : a), null);
        let spot: { x: number; z: number };
        if (fav) spot = { x: fav.x, z: fav.z };
        else {
          const layer = clamp01(body.z) >= 0.5 ? 1 : 0;
          const by = s.pois.filter((p) => (p.kind === 'plant' || p.kind === 'rock') && p.z === layer);
          const near = by.sort((a, c) => Math.abs(a.x - body.x) - Math.abs(c.x - body.x))[0];
          spot = near ? { x: clamp(near.x + (near.x < s.width / 2 ? 9 : -9), b.left + 6, b.right - 6), z: layer } : { x: body.x < s.width / 2 ? b.left + 10 : b.right - 10, z: layer };
        }
        this.carrying = true;
        this.carryZ = spot.z;
        this.depthGoal = spot.z;
        this.target = { x: spot.x, y: floorFor(spot.z) - W - 2 };
        this.until = now + 25;
        break;
      }
      case 'ride':
        // One ride, or a few in a row for a fish that has learned to love it.
        this.count = 1 + (Math.random() < Math.min(1, s.rides / RIDES_LEARNED) * 0.6 ? 1 + Math.floor(Math.random() * 2) : 0);
        this.until = now + 25 * this.count;
        this.depthGoal = 0;
        this.wall = Math.random() < 0.5 ? -1 : 1;
        break;
      case 'snail': {
        this.poi = this.pickSnail(body, s);
        if (!this.poi) {
          this.until = 0;
          break;
        }
        this.until = now + rnd(9, 16);
        this.depthGoal = this.poi.z;
        // It watches from the side it comes from, and keeps to that side.
        this.wall = body.x <= this.poi.x ? -1 : 1;
        // A bold, playful fish may go on to nudge it; a timid or staid one only watches.
        this.willNudge = Math.random() < clamp01((t.boldness - 0.35) * t.playfulness * 2.4);
        break;
      }
      case 'chase': {
        this.chaseMode = this.cursorDrive(body, s).mode;
        this.chaseBursts = 0;
        this.chaseOffSince = 0;
        this.sub = 0;
        this.subUntil = now;
        // A tired fish gives it less time.
        this.until = now + rnd(5, 12) * (1 - 0.5 * this.cursorTired);
        // The cursor is on the glass: it comes to the front for it, or a shy one draws back from it.
        this.depthGoal = this.chaseMode === 'wary' ? this.within(body, 0.55, 0.9) : this.within(body, 0, 0.2);
        break;
      }
      case 'dash': {
        // Stamina sets how long the burst lasts and how many dashes it strings together.
        const st = s.abilities.stamina;
        this.dashLegs = 1 + Math.floor(st * 2.5 + Math.random() * 1.5);
        this.count = this.dashLegs;
        this.dashEnd = now + 1.2 + 3.5 * st + 0.6 * this.dashLegs;
        this.until = this.dashEnd + 0.5;
        this.dashing = true;
        this.depthGoal = this.within(body, 0, 0.35);
        this.dashLeg(body, s, true);
        break;
      }
      case 'bottle':
        // The bottle lies on the front gravel.
        this.until = this.visit.begin(body, s, rnd);
        this.depthGoal = 0;
        break;
      case 'dead':
        this.until = now + 1e9;
        body.limp = true;
        break;
    }
  }

  /**
   * The layer for the next stretch of a cruise. It drifts back now and then,
   * more often if shy or at night, and comes forward again more readily, so
   * the front stays its home and the back a place it visits.
   */
  private cruiseLayer(body: FishBody, s: Senses, backWeight: number): number {
    const z = clamp01(body.z);
    const atBack = z >= 0.5;
    const keep = atBack ? Math.max(0.6, z) : Math.min(0.4, z);
    if (this.settled(s)) return keep;
    if (atBack) return Math.random() < 0.45 ? rnd(0, 0.2) : keep;
    return Math.random() < 0.4 * backWeight ? rnd(0.8, 1) : keep;
  }

  /**
   * The next dash of a burst. The first goes the way the fish faces, if there is room; each
   * after it turns sharply, either right round (an agile fish snaps round through the depth) or
   * up or down on a slant, as steep as its agility allows, and dashes again.
   */
  private dashLeg(body: FishBody, s: Senses, first: boolean): void {
    const b = s.bounds;
    const ab = s.abilities;
    const span = b.right - b.left;
    const W = maxHalfWidth(body.length, s.stage);
    const room = (dir: number) => (dir > 0 ? b.right - 6 - body.x : body.x - (b.left + 6));
    // Each dash covers what a second or so at its burst speed carries it, and never less than most of
    // its body length, so it never turns back and forth on the spot.
    const fast = 1.6 * body.cruise * (1.3 + 1.1 * ab.speed);
    const least = Math.max(Math.min(16, 0.15 * span), 0.8 * body.length);
    let dir: number = body.facing;
    let reverse = !first && Math.random() < 0.45 + 0.35 * ab.agility && room(-dir) >= least;
    if (!reverse && room(dir) < Math.max(0.25 * span, body.length) && room(-dir) >= least) reverse = true;
    if (reverse) dir = -dir;
    // A fish too big for the room left either way ends its burst with this dash.
    if (room(dir) < least) this.count = Math.min(this.count, 1);
    const run = clamp(fast * rnd(0.8, 1.3), Math.min(least, room(dir)), Math.max(least, Math.min(0.6 * span, room(dir))));
    const slant = reverse ? rnd(-0.25, 0.25) : (Math.random() < 0.5 ? -1 : 1) * rnd(0.2, 0.35 + 0.5 * ab.agility);
    const floor = s.gravelY + (s.backFloorY - s.gravelY) * clamp01(this.depthGoal);
    let y = body.y + slant * run;
    // Near the surface or the floor a slant that would run into it goes the other way.
    if (y < b.top + 6 || y > floor - W - 4) y = body.y - slant * run;
    this.target = { x: clamp(body.x + dir * run, b.left + 6, b.right - 6), y: clamp(y, b.top + 6, Math.max(b.top + 6, floor - W - 4)) };
    // A dash that cannot reach its mark in good time is ended there, turn and all.
    this.subUntil = s.time + 0.8 + run / Math.max(4, 0.6 * fast);
  }

  /**
   * How the fish takes a mouse cursor resting in the water, and how much it wants to: a bold fish
   * comes to look at a still cursor near it, a playful one chases a cursor that moves, a shy one
   * keeps away from one that comes near. Each fades as the fish tires of the cursor.
   */
  private cursorDrive(body: FishBody, s: Senses): { mode: 'inspect' | 'chase' | 'wary'; score: number } {
    const p = s.pointer;
    if (!p?.hover || this.fear > 0.3) return { mode: 'inspect', score: 0 };
    const t = s.traits;
    const near = clamp01(1 - dist(body.x, body.y, p.x, p.y) / (70 + body.length));
    const moving = p.idleFor < 0.5 && this.cursorSpeed > 6;
    const options = [
      { mode: 'inspect' as const, v: moving ? 0 : near * t.boldness * (0.4 + 0.6 * t.curiosity) },
      { mode: 'chase' as const, v: moving ? (0.4 + 0.6 * near) * t.playfulness * (0.5 + 0.5 * t.boldness) : 0 },
      { mode: 'wary' as const, v: near * clamp01((0.45 - t.boldness) / 0.3) },
    ];
    const best = options.reduce((a, b) => (b.v > a.v ? b : a));
    const ill = s.health < 0.5 ? s.health * 2 : 1;
    return { mode: best.mode, score: best.v * 0.9 * (1 - this.cursorTired) * (1 - 0.7 * s.night) * ill };
  }

  /** The snail the fish would go to watch: one it has not watched lately, near it, in its own layer if it can. */
  private pickSnail(body: FishBody, s: Senses): Poi | null {
    let best: Poi | null = null;
    let bestScore = 0;
    for (const p of s.pois) {
      if (p.kind !== 'snail') continue;
      const d = dist(body.x, body.y, p.x, p.y) + 60 * Math.abs(p.z - clamp01(body.z));
      const sc = this.noveltyOf(p) / (1 + d / 80);
      if (sc > bestScore) {
        bestScore = sc;
        best = p;
      }
    }
    return best;
  }

  /**
   * What the fish means to do with the toy next, from how well it knows the game. In a lesson a fish
   * new to it only comes to look (a curious one may nose a new toy), one curious about it noses it,
   * and from GETTING IT it tries the task, more often the better it knows it. In a game it tries the
   * task, and while it is still getting the game it is now and then distracted and swims off a moment.
   * A fish that knows the game well aims true; one still learning it is off by up to its skill's lack.
   */
  private planToy(body: FishBody, s: Senses, first = false): void {
    const k = s.toy;
    if (!k) return;
    const t = s.traits;
    const now = s.time;
    const smooth = (a: number, b: number, x: number) => {
      const u = clamp01((x - a) / (b - a));
      return u * u * (3 - 2 * u);
    };
    let task: number;
    let nose: number;
    let away = 0;
    if (k.lesson) {
      task = smooth(0.3, 0.65, k.skill);
      nose = (1 - task) * Math.max(smooth(0.02, 0.22, k.skill), 0.25 * t.curiosity);
    } else {
      away = first ? 0 : 0.3 * (1 - smooth(0.4, 0.85, k.skill));
      task = (1 - away) * (0.6 + 0.4 * smooth(0.35, 0.75, k.skill));
      nose = 1 - away - task;
    }
    const roll = Math.random();
    this.toyPlan = roll < away ? 'away' : roll < away + task ? 'task' : roll < away + task + nose ? 'nose' : 'look';
    this.toyAim = (1 - clamp01(k.skill)) * rnd(-1, 1);
    this.toyRang = !!k.cued;
    this.sub = 0;
    // It works from the side it comes from: the near side of a toy ahead of it, its own side of one behind it.
    const ahead = (k.x - body.x) * body.facing > 0;
    this.wall = ahead ? -body.facing : body.facing;
    this.subUntil = now + (this.toyPlan === 'look' ? 12 : this.toyPlan === 'away' ? rnd(3, 5) : 14);
    if (this.toyPlan === 'away') {
      const b = s.bounds;
      const span = b.right - b.left;
      // Off to somewhere else in the front of the tank, well away from the toy, for a moment.
      const dir = k.x < (b.left + b.right) / 2 ? 1 : -1;
      this.target = { x: clamp(k.x + dir * rnd(0.35, 0.6) * span, b.left + 8, b.right - 8), y: rnd(b.top + 8, Math.max(b.top + 9, s.gravelY - 14)) };
    }
  }

  /** A burst of energy is over: the fish is a little tired and needs a while before the next, more if it has little stamina. */
  private leaveDash(s: Senses): void {
    this.dashing = false;
    const st = s.abilities.stamina;
    this.fatigue = clamp01(this.fatigue + 0.04 + 0.12 * (1 - st));
    this.dashReadyAt = s.time + (25 + 45 * (1 - st)) * rnd(0.8, 1.3);
  }

  private pickPoi(s: Senses): Poi | null {
    let best: Poi | null = null;
    let bestScore = 0;
    for (const p of s.pois) {
      if (p.kind === 'snail') continue;
      const sc = this.noveltyOf(p) * rnd(0.5, 1.5);
      if (sc > bestScore) {
        bestScore = sc;
        best = p;
      }
    }
    return best;
  }

  /**
   * The next point of a cruise. Mostly it carries on the way it faces, for a
   * run of its own choosing; now and then, and whenever the glass is close, it
   * heads back the other way.
   */
  private pickWaypoint(body: FishBody, s: Senses): void {
    const b = s.bounds;
    const span = b.right - b.left;
    const facing = body.facing;
    const roomOf = (dir: number) => (dir > 0 ? b.right - 8 - body.x : body.x - (b.left + 8));
    const ahead = roomOf(facing);
    const keep = ahead >= Math.max(0.2 * span, 0.5 * body.length) && Math.random() < 0.7 + 0.2 * (1 - s.traits.curiosity);
    const dir = keep ? facing : -facing;
    const room = Math.max(0, roomOf(dir));
    const minRun = Math.min(room, Math.max(0.15 * span, 0.5 * body.length));
    const x = clamp(body.x + dir * rnd(minRun, Math.max(minRun, room)), b.left + 8, b.right - 8);
    const gauss = (Math.random() + Math.random() + Math.random() - 1.5) * 0.5;
    const depth = clamp(s.traits.depth + gauss * 0.5, 0.05, 0.95);
    // The floor of the layer it heads for: the back floor sits higher.
    const floor = s.gravelY + (s.backFloorY - s.gravelY) * clamp01(this.depthGoal);
    const bottom = Math.min(b.bottom, floor - maxHalfWidth(body.length, s.stage) * 0.4 - 1);
    this.target = { x, y: b.top + depth * (bottom - b.top) };
  }

  private tick(dt: number, body: FishBody, s: Senses, out: BrainOutputs): MoveCommand {
    const t = s.traits;
    const now = s.time;
    const W = maxHalfWidth(body.length, s.stage);
    const mod = (0.6 + 0.4 * s.health) * (1 - 0.3 * s.night) * (1 - 0.4 * s.swimBladder) * (1 + 0.15 * this.mind.mood);
    const cruise = body.cruise * mod;
    const reach = 2.5 + W * 0.9;
    const cmd = (x: number, y: number, speed: number, arrive = 10, urgency = 0.1, steep = false, wander = 0.35): MoveCommand => ({
      tx: x,
      ty: y,
      speed,
      arrive,
      urgency,
      steep,
      wander,
    });
    const b = s.bounds;
    const here = (p: Pt, r: number) => dist(body.x, body.y, p.x, p.y) < r;
    const hold = 4 + W;

    switch (this.current) {
      case 'cruise': {
        if (here(this.target, 6 + body.length * 0.1)) {
          this.count -= 1;
          if (this.count <= 0) this.until = 0;
          else {
            const backWeight = clamp(0.2 + 0.3 * (1 - t.boldness) + 0.15 * s.night - 0.2 * s.bond, 0.05, 0.8);
            this.depthGoal = this.cruiseLayer(body, s, backWeight);
            this.pickWaypoint(body, s);
          }
        }
        if (now > this.zoomUntil && Math.random() < dt * 0.03 * t.playfulness) this.zoomUntil = now + rnd(0.6, 1.2);
        const zoom = now < this.zoomUntil;
        return { ...cmd(this.target.x, this.target.y, cruise * (zoom ? 2.4 : 0.75 + 0.4 * t.activity), 12, zoom ? 0.8 : 0.1, false, 0.5), free: true };
      }
      case 'rest': {
        // It glides in, slowing well before its spot, and settles where it arrives until it drifts well away.
        if (!this.restLatched && here(this.target, hold)) {
          this.restLatched = true;
          this.target = { x: body.x, y: body.y };
        } else if (this.restLatched && !here(this.target, 1.5 * body.length)) this.restLatched = false;
        const close = this.restLatched || here(this.target, hold);
        return {
          ...cmd(this.target.x + Math.sin(now * 0.21) * 1.5, this.target.y + Math.sin(now * 0.13) * 1, close ? 0 : cruise * 0.55, 10 + body.length * 0.3, 0, true, 0.1),
          near: hold,
          stop: true,
        };
      }
      case 'investigate': {
        const p = this.poi;
        if (!p) {
          this.until = 0;
          return cmd(body.x, body.y, 0);
        }
        this.lookAt = { x: p.x, y: p.y };
        if (this.sub === 0) {
          if (here(this.anchor, hold)) {
            this.sub = 1;
            this.subUntil = now + rnd(1.2, 2.6);
          }
          return { ...cmd(this.anchor.x, this.anchor.y, cruise * 0.8, 14, 0.05, true, 0.15), stop: true, near: hold };
        }
        if (now > this.subUntil) {
          this.count += 1;
          if (this.count > 2 + Math.floor(t.curiosity * 2)) {
            this.novelty[p.key] = (this.novelty[p.key] ?? 1) * 0.4;
            this.until = 0;
          } else {
            this.sub = this.sub === 1 ? 2 : 1;
            this.subUntil = now + rnd(1, 2.4);
          }
        }
        if (this.sub === 1) return { ...cmd(p.x, p.y, cruise * 0.18, 30, 0, true, 0.05), stop: true, near: hold };
        // It backs off by finning backwards, still facing the thing, instead of turning round.
        return { ...cmd(p.x, p.y, cruise * 0.2, 30, 0, true, 0.05), back: true };
      }
      case 'forage': {
        this.lookAt = { x: this.anchor.x, y: this.anchor.y + 1 };
        const settled = s.pellets.find((p) => p.settled && dist(p.x, p.y, body.x, body.y) < 10 + W);
        if (settled && s.canEat && (now >= this.fullUntil || s.hunger >= 0.5)) {
          this.force('eat', 'food-found', body, s);
          return { ...cmd(settled.x, settled.y, cruise, 4, 0.3, true, 0), free: true };
        }
        if (this.sub === 0) {
          if (here(this.target, hold)) this.sub = 1;
          return { ...cmd(this.target.x, this.target.y, cruise * 0.7, 10, 0.05, true, 0.2), stop: true, near: hold };
        }
        if (now > this.subUntil) {
          this.count += 1;
          // A stride on, by its own length. At the end of its patch it turns back, or moves on to fresh gravel.
          const stride = rnd(0.15, 0.45) * body.length + 2;
          let x = this.forageX + this.forageDir * stride;
          if (Math.abs(x - this.anchor.x) > this.patch || x < b.left + 6 || x > b.right - 6) {
            const onward = this.anchor.x + this.forageDir * this.patch * rnd(1, 2);
            if (Math.random() < 0.4 && onward > b.left + 10 && onward < b.right - 10) this.anchor = { x: onward, y: this.anchor.y };
            else this.forageDir = -this.forageDir as 1 | -1;
            x = this.forageX + this.forageDir * stride;
          }
          this.forageX = clamp(x, b.left + 3, b.right - 3);
          const floor = this.anchor.y + 1;
          const peck = Math.random() < 0.6;
          this.target = { x: this.forageX, y: peck ? floor - 1 - W * 0.3 : floor - W - 3 };
          this.subUntil = now + (peck ? rnd(0.8, 2) : rnd(0.6, 1.2));
          // Pecks that find nothing wear its hope down; a hungrier fish keeps at it longer. Now and
          // then a curious or greedy fish picks up a speck of gravel instead, to take to its favourite spot.
          if (peck) {
            this.patchValue *= 0.85;
            if (Math.random() < 0.2 * ((t.curiosity + t.greed) / 2) * (1 - 0.6 * s.hunger)) {
              this.force('carry', 'speck', body, s);
              return cmd(body.x, body.y, 0);
            }
            if (this.patchValue < 0.35 + 0.3 * (1 - s.hunger)) this.until = 0;
          }
        }
        return { ...cmd(this.target.x, this.target.y, cruise * 0.35, 6, 0, true, 0.05), stop: true, near: 3 };
      }
      case 'eat': {
        if (!s.pellets.length || !s.canEat) {
          this.until = 0;
          return cmd(body.x, body.y, 0);
        }
        let best = s.pellets[0];
        let bestD = Infinity;
        for (const p of s.pellets) {
          const d = dist(body.x, body.y, p.x, p.y) * (p.settled ? 1.3 : 1);
          if (d < bestD) {
            bestD = d;
            best = p;
          }
        }
        this.lookAt = { x: best.x, y: best.y };
        if (dist(body.x, body.y, best.x, best.y) < reach) {
          out.eat.push(best.id);
          this.gulp = 0.25;
          this.lastAteAt = now;
        }
        return { ...cmd(best.x, best.y, cruise * (2 + 0.6 * t.greed), 3, 0.7, true, 0), free: true };
      }
      case 'beg': {
        // It hangs under the feeding spot, drifting a little, looking up.
        const x = clamp(s.feedX + noise1(now * 0.25, body.seed) * 8, b.left + 4, b.right - 4);
        const y = s.surfaceY + 4 + W;
        this.lookAt = { x: s.feedX, y: s.surfaceY };
        return { ...cmd(x, y, here({ x, y }, hold) ? cruise * 0.25 : cruise * 0.75, 12, 0.05, true, 0.1), near: hold };
      }
      case 'hide':
        return {
          ...cmd(this.target.x, this.target.y, here(this.target, hold) ? 0 : cruise * (1 + this.fear), 8, this.fear, true, 0.05),
          near: hold,
          stop: this.fear < 0.5,
        };
      case 'greet': {
        const p = s.pointer && s.pointer.idleFor < 6 ? { x: s.pointer.x, y: s.pointer.y } : { x: s.width / 2, y: s.surfaceY + (s.gravelY - s.surfaceY) * 0.35 };
        this.lookAt = p;
        if (this.sub === 0) {
          // It comes up to the glass where you are. With a yes, at the glass right under or over you
          // is near enough: it shows the yes rather than finish a slow climb on its fins.
          const there = here(p, 10 + W) || (this.answerYes && Math.abs(body.x - p.x) < 10 + W);
          if (there && this.atFront(body)) {
            this.sub = 1;
            this.subUntil = now + (this.answerYes ? 1.4 : rnd(1, 3));
            this.stillBy = now + 0.5;
            this.bobAt = 0;
            // Once it has come all that way to show you, it is not cut short.
            this.until = Math.max(this.until, this.subUntil + 1);
          }
          return { ...cmd(p.x, p.y, cruise * 1.3, 10, 0.3, true, 0.1), stop: true, near: 10 + W };
        }
        if (this.sub === 1) {
          if (now >= this.subUntil) {
            this.sub = 2;
            this.answerYes = false;
            this.target = { x: clamp(p.x + body.facing * (25 + body.length * 0.3), b.left + 6, b.right - 6), y: p.y + rnd(-6, 6) };
          }
          if (this.answerYes) {
            // A yes. It stops where it is, still side-on, so it does not drift once it faces you;
            // then it looks at you with both eyes and, once it faces you, bobs: two small dips.
            const hold: MoveCommand = { ...cmd(body.x, body.y, 0, 6, 0, true, 0), hold: true };
            if (this.stillBy) {
              if (body.speed > 0.15 * body.cruise && now < this.stillBy) return hold;
              this.stillBy = 0;
            }
            if (!this.bobAt && body.face <= 0.15 && !body.flipping) {
              this.bobAt = now;
              this.subUntil = Math.max(this.subUntil, now + YES_BOB + 0.3);
              this.until = Math.max(this.until, this.subUntil + 1);
            }
            return { ...hold, face: 0.15, dip: this.bobAt ? yesDip(now - this.bobAt, W) : 0 };
          }
          // Then it faces you, shimmying a little.
          return { ...cmd(p.x + noise1(now * 1.7, body.seed) * 2, p.y + noise1(now * 1.3, body.seed + 7) * 2, 0, 6, 0, true, 0), face: 0.3, near: 12 + W };
        }
        // And swims a pass along the glass before it goes on its way.
        if (here(this.target, 6 + W)) this.until = 0;
        return { ...cmd(this.target.x, this.target.y, cruise * 0.9, 8, 0.2, true, 0.1), free: true };
      }
      case 'ask': {
        if (!s.want) {
          this.until = 0;
          return cmd(body.x, body.y, 0);
        }
        const p = this.target;
        this.lookAt = { x: p.x, y: s.gravelY + 20 };
        // Facing you, it is drawn about its middle, so by the "?" it brings its middle, not its snout, over it.
        const byButton = s.askX !== null;
        const middleAt = body.x + (body.joints[MID_PIVOT].x - body.x) * body.drawScale;
        if (this.sub === 0) {
          // Its snout goes past the "?" by that much, on the side it faces. A fish already well past that
          // spot turns round and comes from the other side, rather than fin back the whole way.
          const middle = byButton ? MID_PIVOT * body.segLen * body.drawScale : 0;
          let side: number = body.facing;
          if ((body.x - p.x - side * middle) * side > Math.max(4, 0.25 * middle)) side = -side;
          const spot = { x: clamp(p.x + side * middle, b.left + 2, b.right - 2), y: p.y };
          if (here(spot, 8 + W) && this.atFront(body)) {
            this.sub = 1;
            this.stillBy = byButton ? now + 2 : 0;
            this.bobAt = 0;
            this.until = now + rnd(6, 10);
          }
          return { ...cmd(spot.x, spot.y, cruise * 0.9, 10, 0.1, true, 0.05), stop: true, near: 8 + W };
        }
        // At the glass it settles, still side-on: its body straightens behind its snout, and its snout
        // eases along until its middle is over the "?", or as near it as the side glass lets it come.
        if (this.stillBy) {
          const to = clamp(body.x + p.x - middleAt, b.left, b.right);
          const straight = Math.abs(body.x - body.facing * MID_PIVOT * body.segLen * body.drawScale - middleAt) < 1;
          const settled = Math.abs(p.x - middleAt) <= 1 || (Math.abs(to - body.x) < 0.5 && straight);
          if (!settled && now < this.stillBy) return { ...cmd(to, body.y, 0, 6, 0, true, 0), hold: true };
          this.stillBy = 0;
        }
        // Then, facing you, it nudges the glass twice, waits, and nudges again.
        if (!this.bobAt && body.face <= 0.15 && !body.flipping) this.bobAt = now;
        return { ...cmd(body.x, body.y, 0, 6, 0, true, 0), hold: true, face: 0.15, dip: this.bobAt ? nudgeDip(now - this.bobAt, W) : 0 };
      }
      case 'follow': {
        if (!s.pointer?.down) {
          this.until = 0;
          return cmd(body.x, body.y, 0);
        }
        this.lookAt = { x: s.pointer.x, y: s.pointer.y };
        return { ...cmd(s.pointer.x, s.pointer.y, cruise * 1.6, 10 + W, 0.3, true, 0), free: true, near: 6 + W };
      }
      case 'bubbles': {
        const ax = s.aerator.x;
        if (this.sub === 0) {
          const p = { x: ax, y: s.gravelY - 10 - W };
          if (here(p, 6 + W)) this.sub = 1;
          return { ...cmd(p.x, p.y, cruise * 0.9, 8, 0.1, true, 0.1), stop: true };
        }
        if (this.sub === 1) {
          const p = { x: ax + Math.sin(now * 2) * 2, y: s.surfaceY + 6 + W };
          this.lookAt = { x: ax, y: body.y - 10 };
          if (here(p, 5 + W)) {
            this.sub = 2;
            out.ripples.push(body.x);
            // Carried up the stream as it played, it found it could ride it.
            out.rides += 1;
            this.target = { x: clamp(ax + this.wall * (25 + body.length * 0.3), b.left + 4, b.right - 4), y: (s.surfaceY + s.gravelY) / 2 };
          }
          return cmd(p.x, p.y, cruise * 0.55, 4, 0, true, 0.05);
        }
        if (here(this.target, 8 + W)) this.sub = 0;
        return cmd(this.target.x, this.target.y, cruise * 1.1, 8, 0.2, true, 0.2);
      }
      case 'patrol': {
        const x = this.wall < 0 ? b.left + W + 2 : b.right - W - 2;
        const y = this.sub === 0 ? b.top + 6 : b.bottom - 4;
        if (here({ x, y }, 6 + W)) this.sub = 1 - this.sub;
        return { ...cmd(x, y, cruise * 0.9, 6, 0.2, true, 0.05), free: true };
      }
      case 'sulk': {
        this.lookAt = { x: this.wall < 0 ? 0 : s.width, y: this.target.y };
        const close = here(this.target, hold);
        if (close) return { ...cmd(this.target.x + this.wall * 3, this.target.y, 0, 6, 0, true, 0.05), near: hold };
        return { ...cmd(this.target.x, this.target.y, cruise * 0.5, 8, 0, true, 0.1), stop: true, near: hold };
      }
      case 'surface': {
        if (body.y < s.surfaceY + 3 + W * 0.5) {
          out.ripples.push(body.x);
          this.until = 0;
        }
        return cmd(this.target.x, this.target.y, cruise * 0.8, 3, 0.1, true, 0.05);
      }
      case 'startle': {
        const from = this.threat ?? { x: body.x - Math.cos(body.heading), y: body.y };
        const dx = body.x - from.x;
        const dy = body.y - from.y;
        const dl = Math.hypot(dx, dy) || 1;
        // The escape lasts until the fast turn is done and it has burst away.
        if (now >= this.until && !body.flipping) this.until = 0;
        return { ...cmd(body.x + (dx / dl) * 80, body.y + (dy / dl) * 80, cruise * 4, 1, 1, true, 0), free: true };
      }
      case 'play': {
        const targets = s.game ?? [];
        if (!targets.length) return cmd(s.width / 2, (s.surfaceY + s.gravelY) / 2, cruise * 0.6, 10, 0.1, true, 0.3);
        let best = targets[0];
        let bestD = Infinity;
        for (const g of targets) {
          const d = dist(body.x, body.y, g.x, g.y);
          if (d < bestD) {
            bestD = d;
            best = g;
          }
        }
        this.lookAt = { x: best.x, y: best.y };
        if (bestD < W + best.r + 2) out.pops.push(best.id);
        return { ...cmd(best.x, best.y, cruise * (0.7 + 1.1 * t.playfulness), 3, 0.5, true, 0), free: true };
      }
      case 'leap': {
        const plan = this.leapPlan;
        const ab = s.abilities;
        // The run slants up from where the fish is, through the surface, the flight carries it on, and
        // it needs room to dive back in and swim on: that much open water ahead of it.
        const depth = Math.max(0, body.y - s.surfaceY);
        // From where its snout leaves the water, just under the surface, up to the top of the arc.
        const rise = (from: number) => Math.max(2, from - (s.surfaceY - plan.height));
        // Across the water, a leap carries about five times as far as its snout rises (a launch at under forty degrees).
        const under = b.top + 1 - s.surfaceY;
        const room = (d: number) => (d > 0 ? b.right - body.x : body.x - b.left);
        // The highest it can leap the way d from depth dep, with room to run, fly and dive back in. A fish
        // long for its tank, as an adult in a narrow tank on a phone, seldom finds the room.
        const highest = (d: number, dep: number) => (room(d) - dep * LEAP_SLANT - 0.5 * body.length) / (4 * LEAP_SLANT) - under;
        if (this.sub === 0) {
          if (now > plan.runBy) {
            this.until = 0;
            return cmd(body.x, body.y, 0);
          }
          // It starts its run from a little way under the surface, facing open water. A fish deep down
          // first rises there on a slant across what room it has; then it settles which way it will leap and keeps to it.
          const start = Math.min(30, 0.35 * (s.gravelY - s.surfaceY));
          const startY = s.surfaceY + start;
          const f = body.facing;
          if (depth > start + 8 && !plan.dir) {
            // A fish cannot climb straight up: it rises at about forty-five degrees, across the tank and back.
            const ahead = room(f) > 24 ? f : -f;
            const leg = Math.max(24, Math.min(room(ahead) - 6, depth - start));
            return { ...cmd(body.x + ahead * leg, Math.max(startY, body.y - leg), cruise * 0.8, 10, 0.1, true, 0.05), stop: true, depth: 0 };
          }
          const climb = depth > start + 8 ? 8 + 0.42 * (depth - start) : 0;
          if (!plan.dir || highest(plan.dir, start) + climb / (4 * LEAP_SLANT) < 0) {
            plan.dir = highest(f, start) >= 3 ? f : highest(-f, start) >= 3 ? -f : 0;
            if (!plan.dir) {
              // No room either way from here: off along the depth it is at to the nearer glass, to turn into the open water.
              const toward = room(1) < room(-1) ? 1 : -1;
              return { ...cmd(toward > 0 ? b.right - 8 : b.left + 8, body.y, cruise * 0.9, 10, 0.1, true, 0.05), free: true, depth: 0 };
            }
          }
          const dir = plan.dir;
          if (f === dir && depth > 10 && depth <= start + 8 && body.z < 0.15 && !body.flipping) {
            this.sub = 1;
            this.subUntil = now + 4;
            plan.height = Math.min(plan.height, Math.max(3, highest(dir, depth)));
          } else if (f === dir) {
            // Up or down to where it starts, on a slant no steeper than it can swim.
            return { ...cmd(body.x + dir * Math.max(8, climb), startY, cruise * 0.8, 10, 0.1, true, 0.05), free: true, depth: 0 };
          } else {
            // Round to face the open water.
            return { ...cmd(clamp(body.x + dir * 30, b.left + 4, b.right - 4), body.y, cruise * 0.8, 10, 0.1, true, 0.05), free: true, depth: 0 };
          }
        }
        if (this.sub === 1) {
          // The run: a hard burst up at the surface, slanting the way it will fly; at the surface it leaps.
          const rising = Math.sin(body.heading) < -0.45;
          if (body.y <= b.top + 2 && rising && body.z < 0.2 && !body.flipping) {
            // Up to the top of its arc in half its time aloft, and on across at under forty degrees.
            const half = plan.aloft / 2;
            const vy = (2 * rise(body.y)) / half;
            if (body.leap(plan.dir * vy * LEAP_SLANT * rnd(0.95, 1.05), -vy, vy / half, s.surfaceY)) {
              out.leaps += 1;
              this.sub = 2;
            }
          } else if (now > this.subUntil || (body.y <= b.top + 2 && !rising) || body.flipping) {
            // It came at the surface too flat, or never got there: no leap this time.
            this.until = 0;
          }
          // Always aiming beyond the surface along its slant, so the mark never falls behind it.
          const mark = { x: body.x + plan.dir * (depth + 40) * LEAP_SLANT, y: s.surfaceY - 40 };
          return { ...cmd(mark.x, mark.y, cruise * (2 + 1.5 * ab.speed), 3, 0.6, true, 0), free: true, breach: true, accel: ab.accel, turn: 1 + 0.6 * ab.agility, depth: 0 };
        }
        if (this.sub === 2) {
          // In the air, the body flies its arc; back in the water, it swims on down and away.
          if (!body.airborne) {
            this.sub = 3;
            this.subUntil = now + 1.5;
            this.target = { x: clamp(body.x + plan.dir * (30 + 0.5 * body.length), b.left + 6, b.right - 6), y: Math.min(s.surfaceY + 30 + 0.3 * body.length, s.gravelY - W - 6) };
          }
          return { ...cmd(body.x + plan.dir * 20, s.surfaceY, cruise, 6, 0.3, true, 0), free: true, depth: 0 };
        }
        // Back in, it carries its way on down and away, so its tail follows it under.
        if (now > this.subUntil) this.until = 0;
        return { ...cmd(this.target.x, this.target.y, cruise * 1.6, 8, 0.5, true, 0.05), free: true, depth: 0 };
      }
      case 'carry': {
        // It takes the speck in its mouth to its spot and drops it there, on the mound.
        this.lookAt = { x: this.target.x, y: this.target.y + W };
        if (here(this.target, 4 + 0.6 * W) && Math.abs(clamp01(body.z) - this.carryZ) < 0.25) {
          out.drops.push({ x: body.x, z: this.carryZ });
          this.carrying = false;
          this.until = 0;
          return cmd(body.x, body.y, 0);
        }
        return { ...cmd(this.target.x, this.target.y, cruise * 0.7, 12, 0.05, false, 0.1), stop: true, near: 3 };
      }
      case 'ride': {
        const ax = s.aerator.x;
        if (this.sub === 0) {
          // To the foot of the stream, just above the air stone.
          const p = { x: ax, y: s.gravelY - 8 - W };
          if (here(p, 4 + 0.5 * W) && body.z < 0.3) this.sub = 1;
          return { ...cmd(p.x, p.y, cruise * 0.8, 10, 0.05, true, 0.05), stop: true, near: 3, depth: 0 };
        }
        if (this.sub === 1) {
          // It holds itself level, tail still, and lets the bubbles carry it up, as fast as the stream
          // lifts a fish its size, its fins keeping it in the column.
          this.lookAt = { x: body.x + body.facing * 10, y: s.surfaceY };
          if (body.y < s.surfaceY + 4 + 0.5 * W) {
            out.rides += 1;
            out.ripples.push(body.x);
            this.count -= 1;
            this.sub = 2;
            this.target = { x: clamp(ax + this.wall * (25 + body.length * 0.3), b.left + 6, b.right - 6), y: (s.surfaceY + s.gravelY) / 2 };
          }
          // Carried out of the stream, it gives up this ride.
          if (Math.abs(body.x - ax) > 8 + W) this.sub = 0;
          return { ...cmd(ax, body.y, 0, 6, 0, true, 0), hold: true, ride: 3, depth: 0 };
        }
        // Out of the top it rolls away and down, and goes round for another ride or about its business.
        if (here(this.target, 8 + W)) {
          if (this.count > 0) this.sub = 0;
          else this.until = 0;
        }
        return cmd(this.target.x, this.target.y, cruise * 0.9, 8, 0.1, true, 0.15);
      }
      case 'snail': {
        const key = this.poi?.key;
        const p = key ? s.pois.find((q) => q.key === key) : undefined;
        if (!p) {
          // It crawled out of reach, or is gone.
          this.until = 0;
          return cmd(body.x, body.y, 0);
        }
        // Its head turned to the snail, it watches from a short distance as the snail crawls: from a spot
        // just short of it on the side the fish comes from, so it arrives facing it and need not turn or back.
        this.lookAt = { x: p.x, y: p.y };
        const close = 5 + W + 0.1 * body.length;
        const d = dist(body.x, body.y, p.x, p.y);
        // Only a fish well round the other side of the snail watches it from there instead.
        if ((body.x - p.x) * this.wall < -(close + 10)) this.wall = -this.wall;
        const spot = { x: clamp(p.x + this.wall * close, b.left + 2, b.right - 2), y: clamp(p.y - 1, b.top + 2, b.bottom) };
        const done = () => {
          this.novelty[p.key] = (this.novelty[p.key] ?? 1) * 0.35;
          this.until = 0;
        };
        const facingIt = (p.x - body.x) * body.facing > 0;
        if (this.sub === 0) {
          // Up to it on a gentle slant, slowing well before so it does not bump it.
          if (here(spot, 5 + 0.5 * W) && facingIt) {
            this.sub = 1;
            this.subUntil = now + rnd(2.5, 5.5);
          }
          // At its spot but turned away, it turns round to face the snail, once.
          if (here(spot, 8 + W) && !facingIt) return { ...cmd(p.x, p.y, cruise * 0.4, 6, 0.05, true, 0), free: true, near: 2 };
          return { ...cmd(spot.x, spot.y, cruise * 0.6, 14 + W, 0.05, false, 0.1), stop: true, near: 3 + 0.3 * W };
        }
        if (this.sub === 1 && !facingIt && Math.abs(p.x - body.x) > 2) this.sub = 0;
        if (this.sub === 1) {
          if (now > this.subUntil) {
            if (this.willNudge && !p.retracted) this.sub = 2;
            else {
              done();
              return cmd(body.x, body.y, 0);
            }
          }
          // It keeps its distance as the snail creeps on, edging after it.
          if (!here(spot, 6 + 0.5 * W)) return { ...cmd(spot.x, spot.y, cruise * 0.3, 12, 0, false, 0.05), stop: true, near: 3 + 0.3 * W };
          return { ...cmd(spot.x, spot.y, 0, 6, 0, true, 0.05), near: 8 + 0.5 * W };
        }
        if (this.sub === 2) {
          // A nudge with the snout; the snail pulls into its shell.
          if (d < 2.5 + 0.3 * W || p.retracted) {
            if (!p.retracted && p.id !== undefined) out.nudges.push(p.id);
            this.sub = 3;
            this.subUntil = now + rnd(2.5, 4);
          }
          return { ...cmd(p.x, p.y, cruise * 0.5, 8, 0.1, true, 0), stop: true, near: 1 };
        }
        // It holds still and looks at what it did a moment longer.
        if (now > this.subUntil) {
          done();
          return cmd(body.x, body.y, 0);
        }
        return { ...cmd(body.x, body.y, 0, 6, 0, true, 0), hold: true };
      }
      case 'chase': {
        const p = s.pointer?.hover ? s.pointer : null;
        // The cursor went: over the HUD, out of the water, or pressed. The game is over.
        if (!p) {
          this.until = 0;
          return cmd(body.x, body.y, 0);
        }
        this.lookAt = { x: p.x, y: p.y };
        const d = dist(body.x, body.y, p.x, p.y);
        const ab = s.abilities;
        if (this.chaseMode === 'chase') {
          // A cursor that stops is no longer a game; after a moment the fish goes back to its own business.
          if (this.cursorSpeed < 3 && p.idleFor > 1) this.chaseOffSince ||= now;
          else this.chaseOffSince = 0;
          if (this.chaseOffSince && now - this.chaseOffSince > 1.5) this.until = now;
          // It chases in short bursts: a dash at it, a breath, another dash.
          if (now >= this.subUntil) {
            this.sub = this.sub === 1 ? 0 : 1;
            this.subUntil = now + (this.sub === 1 ? rnd(0.5, 0.9) + 0.6 * ab.stamina : rnd(0.5, 1.3) * (1.3 - ab.stamina));
            if (this.sub === 1) this.chaseBursts += 1;
          }
          const fast = this.sub === 1;
          const speed = fast ? cruise * (1.3 + 1.1 * ab.speed) : cruise * 0.45;
          return { ...cmd(p.x, p.y, speed, 6 + W, fast ? 0.5 + 0.3 * ab.agility : 0.1, true, 0), free: true, near: 4 + W, accel: ab.accel, turn: 1 + 0.6 * ab.agility };
        }
        if (this.chaseMode === 'wary') {
          // It keeps its distance: if the cursor comes near it backs off, away from it, then waits there watching it.
          const keep = 40 + body.length * 0.6;
          if (d >= keep) return { ...cmd(body.x, body.y, 0, 6, 0, true, 0.05), near: hold };
          const ux = (body.x - p.x) / (d || 1);
          const uy = (body.y - p.y) / (d || 1);
          const floor = s.gravelY + (s.backFloorY - s.gravelY) * clamp01(this.depthGoal);
          const tx = clamp(p.x + ux * (keep + 10), b.left + 6, b.right - 6);
          const ty = clamp(p.y + uy * (keep + 10), b.top + 4, floor - W - 3);
          return { ...cmd(tx, ty, cruise * 0.9, 10, 0.2, true, 0.05), stop: true, near: hold };
        }
        // A bold fish comes up to a still cursor and looks at it, its snout just short of it, for a few seconds.
        if (p.idleFor < 0.5 && this.cursorSpeed > 12) this.until = Math.min(this.until, now + 1);
        const side = body.x < p.x ? -1 : 1;
        const spot = { x: clamp(p.x + side * (2 + 0.6 * W), b.left + 2, b.right - 2), y: clamp(p.y, b.top, b.bottom) };
        if (this.sub === 0) {
          if (here(spot, 3 + 0.5 * W)) {
            this.sub = 1;
            this.until = Math.max(this.until, now + rnd(2.5, 5));
          }
          return { ...cmd(spot.x, spot.y, cruise, 12, 0.05, true, 0.05), stop: true, near: 3 };
        }
        if (!here(spot, 7 + W)) this.sub = 0;
        return { ...cmd(p.x, p.y, 0, 6, 0, true, 0.05), near: 8 + W };
      }
      case 'dash': {
        const ab = s.abilities;
        // Speed sets how fast it goes, agility how sharply it turns, and its stage how quickly it gets going.
        const top = cruise * (1.3 + 1.1 * ab.speed);
        if (here(this.target, 6 + W) || now > this.subUntil) {
          this.count -= 1;
          if (this.count > 0 && now < this.dashEnd) this.dashLeg(body, s, false);
        }
        if (this.count <= 0 || now >= this.dashEnd) {
          // A burst run to its end, not cut short, is practice for its stamina.
          out.bursts.push(1);
          this.count = 0;
          this.until = 0;
          this.leaveDash(s);
        }
        this.lookAt = null;
        return { ...cmd(this.target.x, this.target.y, top, 6, 0.55 + 0.35 * ab.agility, true, 0), free: true, accel: ab.accel, turn: 1 + 0.6 * ab.agility };
      }
      case 'toy':
        return this.swing(body, s, this.toyTick(body, s, cruise, W));
      case 'bottle': {
        const v = this.visit.tick(body, s, cruise);
        this.lookAt = v.lookAt;
        if (v.act) out.bottle = v.act;
        if (v.done) this.until = 0;
        return v.cmd;
      }
      case 'dead':
      default:
        return cmd(body.x, body.y, 0, 1, 0, true, 0);
    }
  }

  /**
   * A fish that has only just turned round does not turn round again on the spot: asked for a point
   * behind it before it has gone most of a body length, it swims on a little first and comes round
   * after, unless the glass ahead stops it. Toys move and the owner moves them, so this keeps a game
   * from turning the fish back and forth where it is.
   */
  private swing(body: FishBody, s: Senses, c: MoveCommand): MoveCommand {
    if (body.flipping || c.back || c.hold || c.pin) return c;
    const b = s.bounds;
    // A body bent past most of a right angle, as one lying folded on the gravel, first swims on level
    // and lets its body straighten behind it, rather than climb or turn against the bend.
    let fold = 0;
    const j = body.joints;
    for (let i = 1; i < j.length; i++) fold = Math.max(fold, Math.abs(angleDiff(Math.atan2(j[i - 1].y - j[i].y, j[i - 1].x - j[i].x), body.heading)));
    if (fold > 1.35) {
      const ahead = clamp(body.x + body.facing * 0.8 * body.length, b.left + 4, b.right - 4);
      return { ...c, tx: ahead, ty: clamp(body.y - 2, b.top + 2, b.bottom - 1), speed: Math.max(c.speed, body.cruise * 0.6), arrive: 10, steep: false, stop: false, free: true, near: undefined };
    }
    if (c.speed <= 0.4) return c;
    const behind = (body.x - c.tx) * body.facing;
    if (behind <= Math.max(3, 0.12 * body.length) || behind <= 0.5 * Math.abs(c.ty - body.y)) return c;
    const moved = this.flipEnd ? dist(body.x, body.y, this.flipEnd.x, this.flipEnd.y) : Infinity;
    const room = body.facing > 0 ? b.right - body.x : body.x - b.left;
    if (moved >= 0.7 * body.length || room < 0.35 * body.length) return c;
    const x = clamp(body.x + body.facing * 0.8 * body.length, b.left + 4, b.right - 4);
    return { ...c, tx: x, ty: clamp(c.ty, b.top + 2, b.bottom - 1), speed: Math.max(c.speed, body.cruise * 0.5), arrive: 10, stop: false, free: true, near: undefined };
  }

  /**
   * The way to a point well above or below the fish: a fish cannot climb or dive straight, so it
   * makes for it on a slant, across the tank the way it faces where there is room, or the other way
   * where the glass is close, and turns for the point itself once it is near enough its height.
   */
  private slant(body: FishBody, s: Senses, t: Pt, inWater: (x: number, y: number) => Pt): Pt {
    const dy = t.y - body.y;
    const dx = t.x - body.x;
    if (Math.abs(dy) < 16 || Math.abs(dx) >= 0.9 * Math.abs(dy)) return t;
    const b = s.bounds;
    const run = 1.1 * Math.abs(dy);
    const ahead = body.facing > 0 ? b.right - 6 - body.x : body.x - (b.left + 6);
    const dir = ahead >= Math.min(run, 30) ? body.facing : -body.facing;
    return inWater(body.x + dir * run, body.y + Math.sign(dy) * Math.min(Math.abs(dy), 0.9 * run));
  }

  /**
   * Comes to a spot `gap` short of a point on a toy, facing it; null once it is there (or nearer).
   * A toy behind the fish is reached the way a fish would: on a little past it, then round toward
   * it through the depth, so it arrives facing it and never turns about at the toy itself.
   */
  private approachToy(body: FishBody, s: Senses, aim: Pt, gap: number, speed: number, inWater: (x: number, y: number) => Pt): MoveCommand | null {
    const W = maxHalfWidth(body.length, s.stage);
    const ahead = (aim.x - body.x) * body.facing;
    if (ahead > 0) {
      if (ahead <= gap + 4 + 0.5 * W && Math.abs(aim.y - body.y) < gap + W) return null;
      const spot = inWater(aim.x - body.facing * gap, aim.y);
      const way = this.slant(body, s, spot, inWater);
      return { ...cmd2(way.x, way.y, speed, 14 + W, 0.05, true, 0.1), stop: way === spot, near: 3 + 0.3 * W };
    }
    // Behind it: on a little, then round toward it.
    const turn = inWater(aim.x + body.facing * (gap + 0.6 * body.length), aim.y);
    if ((turn.x - body.x) * body.facing > 4 + W) {
      const way = this.slant(body, s, turn, inWater);
      return { ...cmd2(way.x, way.y, speed, 10, 0.05, true, 0.1), free: true };
    }
    return { ...cmd2(aim.x, aim.y, speed * 0.7, 8, 0.05, true, 0), free: true };
  }

  /**
   * Playing with a toy of a taught game. Every move is an ordinary steer for a point, with the
   * turning rules every behaviour has: the fish comes round to the side of the toy it must work
   * from by swimming past it and turning through the depth, never by curling on the spot, and it
   * lines up from far enough back that it reaches the toy already facing the right way.
   */
  private toyTick(body: FishBody, s: Senses, cruise: number, W: number): MoveCommand {
    const k = s.toy;
    const now = s.time;
    const b = s.bounds;
    if (!k) {
      this.until = 0;
      return cmd2(body.x, body.y, 0);
    }
    const here = (p: Pt, r: number) => dist(body.x, body.y, p.x, p.y) < r;
    const hold = 4 + W;
    const floor = b.bottom - 1;
    const inWater = (x: number, y: number): Pt => ({ x: clamp(x, b.left + 4, b.right - 4), y: clamp(y, b.top + 2, Math.max(b.top + 2, floor)) });
    const sr = 1 + 0.4 * W;
    const d = dist(body.x, body.y, k.x, k.y);
    const done = () => {
      if (k.lesson) this.novelty.toy = (this.novelty.toy ?? 1) * 0.8;
      this.planToy(body, s);
    };
    // In a lesson, a treat that falls beside the fish comes first.
    if (k.lesson && s.canEat && s.time >= this.fullUntil && s.pellets.some((p) => dist(p.x, p.y, body.x, body.y) < 26 + 2 * W + 0.4 * body.length)) {
      this.force('eat', 'food-found', body, s);
      return cmd2(body.x, body.y, 0);
    }
    if (this.toyPlan !== 'away') this.lookAt = { x: k.x, y: k.y };
    if (now > this.subUntil && !(k.kind === 'bell' && this.toyPlan === 'task')) {
      done();
      return cmd2(body.x, body.y, 0, 6, 0, true, 0.05);
    }
    switch (this.toyPlan) {
      case 'away': {
        if (here(this.target, 8 + W)) done();
        return { ...cmd2(this.target.x, this.target.y, cruise * 0.8, 12, 0.1, false, 0.4), free: true };
      }
      case 'look': {
        // It comes to a spot short of the toy, facing it, and looks at it for a moment.
        if (this.sub === 0) {
          const go = this.approachToy(body, s, { x: k.x, y: k.y }, k.r + 6 + W + 0.15 * body.length, cruise * 0.8, inWater);
          if (go) return go;
          this.sub = 1;
          this.subUntil = now + rnd(1.5, 3.5);
        }
        return { ...cmd2(k.x, k.y, cruise * 0.15, 30, 0, true, 0.05), stop: true, near: hold + 2 };
      }
      case 'nose': {
        // Up to it as to a snail, slowing well before, facing it; then a touch of the snout, and a moment still.
        // A hoop is nosed at the near side of its ring, low down, never through it.
        const aim = k.kind === 'hoop' ? { x: k.x - body.facing * (0.35 * k.r + 1), y: k.y + 0.6 * k.r } : { x: k.x, y: k.y };
        const reach = k.kind === 'hoop' ? 1.5 : k.r + sr + 1;
        if (this.sub === 0) {
          const go = this.approachToy(body, s, aim, (k.kind === 'hoop' ? 0 : k.r) + 4 + 0.6 * W, cruise * 0.6, inWater);
          if (go) return go;
          this.sub = 1;
          this.subUntil = now + 4;
        }
        if (this.sub === 1) {
          if (dist(body.x, body.y, aim.x, aim.y) < reach || (aim.x - body.x) * body.facing < 0) {
            this.sub = 2;
            this.subUntil = now + rnd(0.8, 1.6);
          }
          return { ...cmd2(aim.x, aim.y, cruise * 0.5, 8, 0.1, true, 0), stop: true, near: 1 };
        }
        return { ...cmd2(body.x, body.y, 0, 6, 0, true, 0), hold: true };
      }
      case 'task':
        if (k.kind === 'ball') return this.ballTask(body, s, k, cruise, W, sr, inWater, done);
        if (k.kind === 'hoop') return this.hoopTask(body, s, k, cruise, W, inWater, done);
        return this.bellTask(body, s, k, cruise, W, sr, d, inWater, done);
    }
    return cmd2(body.x, body.y, 0);
  }

  /**
   * The ball into the goal: come at the ball from the side away from the goal, along the line from the
   * ball to the goal, facing the goal, and nose it on toward the goal, following it up nudge after
   * nudge: the fish steers for the back of the ball, so it pushes it and does not overtake it. A fish
   * on the goal side goes round above the ball (below it, near the surface); one behind the ball but
   * facing away swims on to a point far enough back that, turned there through the depth, it comes
   * round behind the ball and level with the line to the goal. A fish behind it but well off that line
   * swims onto the line first, or, too close for that, on over the ball and round again.
   */
  private ballTask(body: FishBody, s: Senses, k: ToyTask, cruise: number, W: number, sr: number, inWater: (x: number, y: number) => Pt, done: () => void): MoveCommand {
    const now = s.time;
    const b = s.bounds;
    const goal = k.goal ?? { x: s.width / 2, y: k.y };
    const gl = dist(goal.x, goal.y, k.x, k.y) || 1;
    const ux = (goal.x - k.x) / gl;
    const uy = (goal.y - k.y) / gl;
    const ahead = (body.x - k.x) * ux + (body.y - k.y) * uy;
    const across = Math.abs(-(body.x - k.x) * uy + (body.y - k.y) * ux);
    const faces = Math.abs(ux) < 0.3 || Math.sign(ux) === body.facing;
    const behind = ahead < -(k.r + sr);
    const near = k.r + sr + 8;
    // A turn carries the snout most of a body length on, so the fish turns far back, at the height of the line near the ball.
    // In a narrow tank it turns where the glass lets it: a turn toward a near point lands the snout on it.
    const roomBehind = ux >= 0 ? k.x - (b.left + 4) : b.right - 4 - k.x;
    const back = near + Math.max(0, Math.min(0.8 * body.length, roomBehind - near - 4));
    const lineUp = inWater(k.x - Math.sign(ux || 1) * back, k.y - uy * near);
    const clear = k.r + W + 8;
    const roundY = k.y - clear > b.top + 4 ? Math.min(lineUp.y, k.y - clear) : Math.max(lineUp.y, k.y + clear);
    const ab = s.abilities;
    const steer = (p: Pt, speed: number) => {
      const way = this.slant(body, s, p, inWater);
      return { ...cmd2(way.x, way.y, speed, 12, 0.15, true, 0.05), free: true };
    };
    if (this.sub === 0) {
      if (behind && faces) {
        const slack = Math.max(k.r + sr + 2, 0.6 * (-ahead - k.r - sr));
        if (across < slack) {
          this.sub = 1;
          this.subUntil = now + 3 + dist(body.x, body.y, k.x, k.y) / Math.max(4, cruise);
        } else if (-ahead > near + 0.4 * body.length) {
          // Off the line, with room: onto it on the way to the ball.
          return steer(inWater(k.x - ux * 0.6 * -ahead, k.y - uy * 0.6 * -ahead), cruise * 0.8);
        } else return steer(inWater(k.x + ux * (k.r + 0.5 * body.length), roundY), cruise * 0.8);
      } else if (behind) {
        // Facing away from the goal: on to the line-up point, then round toward the ball.
        if (dist(body.x, body.y, lineUp.x, lineUp.y) < 8 + W)
          return { ...cmd2(k.x - ux * (k.r + sr), k.y - uy * (k.r + sr), cruise * 0.6, 8, 0.1, true, 0), free: true };
        return steer(lineUp, cruise * 0.9);
      } else return steer(inWater(lineUp.x, roundY), cruise * 0.9);
    }
    // The push: for the back of the ball, aimed as truly as the fish knows how, so each touch sends it on.
    if (ahead > k.r + sr + 4 || now > this.subUntil || !faces) {
      done();
      return cmd2(body.x, body.y, cruise * 0.5, 10, 0.1, true, 0.05);
    }
    const e = this.toyAim * 0.6;
    const px = ux * Math.cos(e) - uy * Math.sin(e);
    const py = ux * Math.sin(e) + uy * Math.cos(e);
    const to = inWater(k.x - px * (k.r + sr - 2), k.y - py * (k.r + sr - 2));
    return { ...cmd2(to.x, to.y, cruise * (0.8 + 0.4 * clamp01(k.skill) + 0.3 * ab.speed), 4, 0.3, true, 0), free: true };
  }

  /**
   * Through the hoop the way its pennant points: from a point well before it, level with the middle
   * of the ring (a fish still learning aims off and sometimes misses), swim through and on; then back
   * round over the ring (under it where there is no room above) to the point before it, turn there
   * through the depth, and through again. The point before the hoop is far enough back that the fish
   * meets the ring on a gentle slant, never climbing or diving at it.
   */
  private hoopTask(body: FishBody, s: Senses, k: ToyTask, cruise: number, W: number, inWater: (x: number, y: number) => Pt, done: () => void): MoveCommand {
    const now = s.time;
    const b = s.bounds;
    const dir = k.through ?? 1;
    const ab = s.abilities;
    const half = k.r * 0.35;
    const reach = half + Math.max(18, 0.5 * body.length);
    const passY = clamp(k.y + this.toyAim * k.r * 1.3, b.top + 2, b.bottom - 1);
    const dy = Math.abs(body.y - passY);
    const side = (body.x - k.x) * dir;
    const steer = (p: Pt, speed: number) => {
      const way = this.slant(body, s, p, inWater);
      return { ...cmd2(way.x, way.y, speed, 12, 0.15, true, 0.05), free: true };
    };
    const end = inWater(k.x + dir * Math.max(24, 0.9 * body.length + 8), passY);
    if (this.sub === 0) {
      if (side > -(half + 4)) {
        // Past it, or in its plane: back round over the ring, or under it where there is no room above.
        const above = k.y - k.r - W - 6 > b.top + 4;
        return steer(inWater(k.x - dir * (reach + 8), above ? k.y - k.r - W - 6 : k.y + k.r + W + 6), cruise * 0.85);
      }
      if (body.facing === dir && -side > reach * 0.8 && dy < Math.max(3, 0.5 * (-side - half))) {
        this.sub = 1;
        this.subUntil = now + 6;
      } else {
        const before = inWater(k.x - dir * (reach + Math.max(0.8 * body.length, 1.4 * dy)), passY);
        // At the point before the hoop, it turns to face the hoop; on its way there it swims level with the ring.
        if (dist(body.x, body.y, before.x, before.y) < 8 + W || (body.facing !== dir && (k.x - dir * reach - body.x) * dir > 0.8 * body.length + 1.4 * dy)) return steer(end, cruise * 0.6);
        return steer(before, cruise * 0.85);
      }
    }
    // It swims on well past the ring before it turns, so the turn does not carry it back through the ring.
    const room = dir > 0 ? b.right - body.x : body.x - b.left;
    if (side > 6 + 0.75 * body.length || (side > 6 && room < 0.3 * body.length) || now > this.subUntil) done();
    return { ...cmd2(end.x, end.y, cruise * (0.9 + 0.4 * clamp01(k.skill) + 0.3 * ab.speed), 6, 0.25, false, 0), free: true };
  }

  /**
   * The bell: wait near it, watching it, and when it rings go and touch it with the snout, quicker
   * the better the fish knows the game; then back off a little and wait for the next ring. A fish
   * still learning it now and then noses it before it rings.
   */
  private bellTask(body: FishBody, s: Senses, k: ToyTask, cruise: number, W: number, sr: number, d: number, inWater: (x: number, y: number) => Pt, done: () => void): MoveCommand {
    const now = s.time;
    const ab = s.abilities;
    const gap = k.r + 10 + W + 0.2 * body.length;
    const hold = 4 + W;
    if (k.cued && !this.toyRang) {
      this.toyRang = true;
      this.sub = 1;
      // How long it takes to answer: quick when it knows the game, slower while it is still getting it.
      this.subUntil = now + 0.25 + (1 - clamp01(k.skill)) * 1.4 + rnd(0, 0.4);
    } else if (!k.cued) this.toyRang = false;
    if (this.sub === 1 && now >= this.subUntil) this.sub = 2;
    if (this.sub === 2) {
      if (!k.cued || d < k.r + sr + 1) {
        this.sub = 3;
        this.subUntil = now + rnd(0.6, 1.1);
      }
      return { ...cmd2(k.x, k.y, cruise * (1.1 + 0.6 * clamp01(k.skill) + 0.4 * ab.speed), 6, 0.4, true, 0), stop: true, near: 1 };
    }
    if (this.sub === 3) {
      if (now >= this.subUntil) {
        if (k.lesson) done();
        else this.sub = 0;
      }
      // It backs off by finning backwards, still facing the bell.
      return { ...cmd2(k.x, k.y, cruise * 0.2, 30, 0, true, 0.05), back: true };
    }
    // Waiting for the ring; a fish still learning noses it now and then before it rings.
    if (this.sub === 0 && Math.random() < 0.004 * (1 - clamp01(k.skill))) {
      this.toyPlan = 'nose';
      this.subUntil = now + 10;
      return cmd2(body.x, body.y, 0, 6, 0, true, 0.05);
    }
    if (k.lesson && now > this.subUntil) done();
    // Waiting a little way off, facing it; there it holds where it is.
    const go = this.approachToy(body, s, { x: k.x, y: k.y + 2 }, gap, cruise * 0.6, inWater);
    if (go) return go;
    return { ...cmd2(body.x, body.y, 0, 6, 0, true, 0.05), near: hold + 4 };
  }

  die(body: FishBody, s: Senses): void {
    if (this.current !== 'dead') this.force('dead', 'death', body, s);
  }
}
