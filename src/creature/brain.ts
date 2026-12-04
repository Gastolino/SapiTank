/**
 * The fish's behaviour. Each behaviour gets a score from the fish's drives
 * and personality; a behaviour loses score for a while after the fish has
 * performed it (habituation), and the choice among the best few is random in
 * proportion to their scores. Claude will later set the mood and interests
 * that bias these scores; the body itself never waits on Claude.
 */
import { clamp, clamp01, dist } from '../util/math';
import type { Pt } from '../render/raster';
import type { Stage } from '../world/constants';
import type { Traits } from '../world/types';
import type { Bounds, FishBody, MoveCommand } from './body';
import { maxHalfWidth } from './fishRender';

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
];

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
  kind: 'plant' | 'rock' | 'snail' | 'aerator' | 'egg' | 'tap';
  cover: boolean;
}

export interface PointerView {
  x: number;
  y: number;
  down: boolean;
  dragging: boolean;
  idleFor: number;
}

export interface Senses {
  time: number;
  bounds: Bounds;
  surfaceY: number;
  gravelY: number;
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
}

export interface BrainOutputs {
  /** Pellets the fish reached this frame. */
  eat: number[];
  /** Game bubbles the fish popped this frame. */
  pops: number[];
  /** Horizontal positions where the fish broke the surface. */
  ripples: number[];
}

/** Hints from the mind layer (Claude). Neutral until the mind exists. */
export interface MindHints {
  /** -1 low, 0 neutral, 1 high spirits. */
  mood: number;
  /** A point of interest the fish wants to inspect, by key. */
  interest: string | null;
}

const rnd = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);

/** Why the fish started a behaviour: the end of the last one, a better option, or an event. */
export type Trigger = 'done' | 'better' | 'tap-fright' | 'tap-curious' | 'drag' | 'game' | 'food-found' | 'death';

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
  hide: 'WHEN IT IS STRESSED OR FRIGHTENED; SHY FISH HIDE MORE.',
  greet: 'COME BACK AFTER AT LEAST TWO MINUTES AWAY.',
  follow: 'DRAG A FINGER THROUGH THE WATER; BOLD, BONDED FISH FOLLOW.',
  bubbles: 'BY DAY, IN PLAYFUL FISH THAT ARE NOT TIRED.',
  patrol: 'WHEN STRESS RISES ABOVE 0.35.',
  sulk: 'AFTER MORE THAN A DAY ALONE, IN A FISH WITH A WEAK BOND.',
  surface: 'NOW AND THEN BY DAY; CURIOUS FISH DO IT MORE.',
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
  private threat: Pt | null = null;
  private wall = 1;
  private currentScore = 0.3;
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

  /** Called when the owner opens the tank after being away. */
  onOwnerArrive(hoursAway: number, bond: number): void {
    if (hoursAway > 24 && bond < 0.6) this.sulkPending = true;
    else this.greetPending = true;
  }

  /** Reaction to a tap on the glass. */
  onTap(p: Pt, body: FishBody, s: Senses): 'startled' | 'curious' | 'ignored' {
    if (this.current === 'dead' || this.current === 'play') return 'ignored';
    const d = dist(body.x, body.y, p.x, p.y);
    const near = 26 + body.length * 0.35;
    const threat = clamp01(1 - d / near) * (1 - 0.8 * s.bond) * (1.3 - s.traits.boldness);
    if (threat > 0.28) {
      this.fear = clamp01(this.fear + threat);
      this.threat = { ...p };
      this.force('startle', 'tap-fright', body, s);
      return 'startled';
    }
    if (s.bond > 0.3 && d < near * 2.2) {
      this.poi = { key: 'tap', x: p.x, y: p.y, kind: 'tap', cover: false };
      this.force('investigate', 'tap-curious', body, s, true);
      return 'curious';
    }
    return 'ignored';
  }

  /** The fish tried to eat but its stomach was full. */
  full(now: number): void {
    this.fullUntil = now + 25;
    if (this.current === 'eat') this.until = 0;
  }

  think(dt: number, body: FishBody, s: Senses, out: BrainOutputs): MoveCommand {
    const now = s.time;
    this.updateDrives(dt, body, s);
    this.gulp = Math.max(0, this.gulp - dt);

    if (s.game && this.current !== 'play' && this.current !== 'dead') this.force('play', 'game', body, s);
    if (!s.game && this.current === 'play') this.until = 0;
    if (s.pointer?.down && s.pointer.dragging && this.current !== 'follow' && this.current !== 'startle') {
      if (this.score('follow', body, s) > 0.45) this.force('follow', 'drag', body, s);
    }

    if (now >= this.until) this.decide(body, s);
    else if (now - this.lastCheck > 1.5 && this.current !== 'startle' && this.current !== 'play') {
      this.lastCheck = now;
      const scores = this.scoreAll(body, s);
      this.currentScore = scores.find((x) => x.id === this.current)?.score ?? this.currentScore;
      const best = scores[0];
      if (best && best.id !== this.current && best.score > this.currentScore * 1.5 + 0.12) this.decide(body, s, scores, 'better');
    }
    return this.tick(dt, body, s, out);
  }

  private updateDrives(dt: number, body: FishBody, s: Senses): void {
    const t = s.traits;
    this.fatigue = clamp01(this.fatigue + dt * (0.0035 + 0.012 * body.thrust) * (1 + s.night * 0.8));
    if (this.current === 'rest' && body.speed < body.cruise * 0.35) this.fatigue = clamp01(this.fatigue - dt * 0.025);
    this.curiosity = clamp01(this.curiosity + dt * 0.006 * (0.4 + t.curiosity));
    if (this.current === 'investigate') this.curiosity = clamp01(this.curiosity - dt * 0.05);
    this.fear *= Math.exp(-dt / (this.current === 'hide' ? 4 : 8));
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

  private score(id: BehaviourId, _body: FishBody, s: Senses): number {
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
        for (const p of s.pois) best = Math.max(best, this.noveltyOf(p));
        return (0.1 + 0.6 * this.curiosity) * (0.5 + t.curiosity) * best * (1 - 0.6 * night) * ill;
      }
      case 'forage':
        return (0.06 + 0.45 * s.hunger) * (0.5 + t.greed) * (1 - 0.5 * night);
      case 'eat': {
        const sated = s.time < this.fullUntil && s.hunger < 0.5;
        return s.pellets.length && s.canEat && !sated ? 1.3 * (0.25 + s.hunger) * (0.6 + t.greed) : 0;
      }
      case 'beg':
        return s.pellets.length ? 0 : s.anticipation * (0.35 + s.hunger) * 1.3;
      case 'hide':
        return (0.6 * s.stress + 0.9 * this.fear) * (1.25 - t.boldness);
      case 'greet':
        return this.greetPending ? (0.5 + s.bond) * (0.5 + t.sociability) * 1.3 : 0;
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
      default:
        return 0;
    }
  }

  private scoreAll(body: FishBody, s: Senses): { id: BehaviourId; score: number }[] {
    const list = CHOOSABLE.map((id) => {
      const h = this.habituation[id] ?? 0;
      return { id, score: this.score(id, body, s) * (1 - 0.75 * h) * rnd(0.85, 1.15) };
    }).filter((x) => x.score > 0.005);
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
    this.begin(id, body, s, keepPoi);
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
    this.begin(chosen, body, s);
  }

  private begin(id: BehaviourId, body: FishBody, s: Senses, keepPoi = false): void {
    const now = s.time;
    if (id !== this.current) {
      this.history.push({ id, t: now });
      if (this.history.length > 60) this.history.shift();
    }
    this.current = id;
    this.sub = 0;
    this.count = 0;
    this.subUntil = now;
    this.lookAt = null;
    const b = s.bounds;
    const W = maxHalfWidth(body.length, s.stage);
    switch (id) {
      case 'cruise':
        this.until = now + rnd(6, 14);
        this.count = 1 + Math.floor(Math.random() * 3);
        this.pickWaypoint(body, s);
        break;
      case 'rest': {
        this.until = now + (s.night > 0.5 ? rnd(40, 110) : rnd(10, 35));
        const covers = s.pois.filter((p) => p.kind === 'plant' || p.kind === 'rock');
        const shy = s.traits.boldness < 0.5;
        if (shy && covers.length) {
          const c = covers[Math.floor(Math.random() * covers.length)];
          this.target = { x: clamp(c.x + rnd(-6, 6), b.left + 4, b.right - 4), y: s.gravelY - W - 2 - rnd(0, 5) };
        } else {
          this.target = {
            x: clamp(body.x + rnd(-30, 30), b.left + 6, b.right - 6),
            y: clamp(s.gravelY - W - 3 - rnd(0, (s.gravelY - s.surfaceY) * 0.4), b.top + 4, b.bottom),
          };
        }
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
        const side = body.x < this.poi.x ? -1 : 1;
        this.anchor = { x: this.poi.x + side * (4 + body.length * 0.18), y: this.poi.y };
        this.target = this.anchor;
        break;
      }
      case 'forage': {
        this.until = now + rnd(8, 16);
        const plants = s.pois.filter((p) => p.kind === 'plant');
        const x = plants.length && Math.random() < 0.6 ? plants[Math.floor(Math.random() * plants.length)].x + rnd(-8, 8) : rnd(b.left + 8, b.right - 8);
        this.anchor = { x: clamp(x, b.left + 4, b.right - 4), y: s.gravelY - 1 };
        this.target = { x: this.anchor.x, y: s.gravelY - W - 4 };
        break;
      }
      case 'eat':
        this.until = now + 20;
        break;
      case 'beg':
        this.until = now + rnd(8, 20);
        break;
      case 'hide': {
        this.until = now + rnd(10, 30);
        const covers = s.pois.filter((p) => p.cover || p.kind === 'rock');
        const nearest = covers.sort((p, q) => dist(body.x, body.y, p.x, p.y) - dist(body.x, body.y, q.x, q.y))[0];
        this.target = nearest
          ? { x: nearest.x + rnd(-3, 3), y: Math.max(nearest.y, s.gravelY - W - 8) }
          : { x: body.x < s.width / 2 ? b.left + 6 : b.right - 6, y: b.bottom };
        break;
      }
      case 'greet':
        this.greetPending = false;
        this.until = now + rnd(4, 7);
        break;
      case 'follow':
        this.until = now + 600;
        break;
      case 'bubbles':
        this.until = now + rnd(10, 16);
        this.wall = Math.random() < 0.5 ? -1 : 1;
        break;
      case 'patrol':
        this.until = now + rnd(8, 20);
        this.wall = body.x < s.width / 2 ? -1 : 1;
        this.sub = Math.random() < 0.5 ? 0 : 1;
        break;
      case 'sulk': {
        this.sulkPending = false;
        this.until = now + rnd(20, 50);
        const farLeft = (s.pointer?.x ?? s.feedX) > s.width / 2;
        this.wall = farLeft ? -1 : 1;
        this.target = { x: farLeft ? b.left + W + 3 : b.right - W - 3, y: b.bottom - 1 };
        break;
      }
      case 'surface':
        this.until = now + 8;
        this.target = { x: clamp(body.x + rnd(-25, 25), b.left + 6, b.right - 6), y: s.surfaceY + 1 };
        break;
      case 'startle':
        this.until = now + rnd(0.5, 0.9);
        break;
      case 'play':
        this.until = now + 1e6;
        break;
      case 'dead':
        this.until = now + 1e9;
        body.limp = true;
        break;
    }
  }

  private pickPoi(s: Senses): Poi | null {
    let best: Poi | null = null;
    let bestScore = 0;
    for (const p of s.pois) {
      const sc = this.noveltyOf(p) * rnd(0.5, 1.5);
      if (sc > bestScore) {
        bestScore = sc;
        best = p;
      }
    }
    return best;
  }

  private pickWaypoint(body: FishBody, s: Senses): void {
    const b = s.bounds;
    let x = body.x;
    for (let k = 0; k < 5; k++) {
      x = rnd(b.left + 8, b.right - 8);
      if (Math.abs(x - body.x) > (b.right - b.left) * 0.25) break;
    }
    const gauss = (Math.random() + Math.random() + Math.random() - 1.5) * 0.5;
    const depth = clamp(s.traits.depth + gauss * 0.5, 0.05, 0.95);
    this.target = { x, y: b.top + depth * (b.bottom - b.top) };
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

    switch (this.current) {
      case 'cruise': {
        if (here(this.target, 6 + body.length * 0.1)) {
          this.count -= 1;
          if (this.count <= 0) this.until = 0;
          else this.pickWaypoint(body, s);
        }
        if (now > this.zoomUntil && Math.random() < dt * 0.03 * t.playfulness) this.zoomUntil = now + rnd(0.6, 1.2);
        const zoom = now < this.zoomUntil;
        return cmd(this.target.x, this.target.y, cruise * (zoom ? 2.4 : 0.75 + 0.4 * t.activity), 12, zoom ? 0.8 : 0.1, false, 0.5);
      }
      case 'rest': {
        const close = here(this.target, 5);
        return cmd(
          this.target.x + Math.sin(now * 0.21) * 1.5,
          this.target.y + Math.sin(now * 0.13) * 1,
          close ? 0 : cruise * 0.55,
          10,
          0,
          true,
          0.1,
        );
      }
      case 'investigate': {
        const p = this.poi;
        if (!p) {
          this.until = 0;
          return cmd(body.x, body.y, 0);
        }
        this.lookAt = { x: p.x, y: p.y };
        if (this.sub === 0) {
          if (here(this.anchor, 4 + W)) {
            this.sub = 1;
            this.subUntil = now + rnd(1.2, 2.6);
          }
          return cmd(this.anchor.x, this.anchor.y, cruise * 0.8, 14, 0.05, true, 0.15);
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
        if (this.sub === 1) return cmd(p.x, p.y, cruise * 0.18, 30, 0, true, 0.05);
        const away = { x: body.x + (body.x - p.x) * 0.6, y: body.y + rnd(-1, 1) };
        return cmd(away.x, away.y, cruise * 0.3, 10, 0, true, 0.1);
      }
      case 'forage': {
        this.lookAt = { x: this.anchor.x, y: s.gravelY };
        const settled = s.pellets.find((p) => p.settled && dist(p.x, p.y, body.x, body.y) < 10 + W);
        if (settled && s.canEat && (now >= this.fullUntil || s.hunger >= 0.5)) {
          this.force('eat', 'food-found', body, s);
          return cmd(settled.x, settled.y, cruise, 4, 0.3, true, 0);
        }
        if (this.sub === 0) {
          if (here(this.target, 5 + W)) this.sub = 1;
          return cmd(this.target.x, this.target.y, cruise * 0.7, 10, 0.05, true, 0.2);
        }
        if (now > this.subUntil) {
          this.count += 1;
          this.subUntil = now + rnd(0.7, 1.6);
          this.target = { x: clamp(this.anchor.x + rnd(-6, 6), b.left + 3, b.right - 3), y: this.count % 2 ? s.gravelY - 1 : s.gravelY - W - 5 };
        }
        return cmd(this.target.x, this.target.y, cruise * 0.35, 6, 0, true, 0.05);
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
        }
        return cmd(best.x, best.y, cruise * (2 + 0.6 * t.greed), 3, 0.7, true, 0);
      }
      case 'beg': {
        const x = clamp(s.feedX + Math.sin(now * 0.7) * 8, b.left + 4, b.right - 4);
        const y = s.surfaceY + 4 + W;
        this.lookAt = { x: s.feedX, y: s.surfaceY };
        return cmd(x, y, here({ x, y }, 6) ? cruise * 0.25 : cruise * 0.75, 12, 0.05, true, 0.1);
      }
      case 'hide':
        return cmd(this.target.x, this.target.y, here(this.target, 5) ? 0 : cruise * (1 + this.fear), 8, this.fear, true, 0.05);
      case 'greet': {
        const p = s.pointer && s.pointer.idleFor < 6 ? { x: s.pointer.x, y: s.pointer.y } : { x: s.width / 2, y: s.surfaceY + (s.gravelY - s.surfaceY) * 0.35 };
        this.lookAt = p;
        if (!here(p, 10 + W)) return cmd(p.x, p.y, cruise * 1.3, 10, 0.3, true, 0.1);
        const side = Math.floor(now * 2) % 2 ? 1 : -1;
        return cmd(p.x + side * (5 + body.length * 0.12), p.y + Math.sin(now * 3) * 2, cruise * 0.9, 4, 0.4, true, 0);
      }
      case 'follow': {
        if (!s.pointer?.down) {
          this.until = 0;
          return cmd(body.x, body.y, 0);
        }
        this.lookAt = { x: s.pointer.x, y: s.pointer.y };
        return cmd(s.pointer.x, s.pointer.y, cruise * 1.6, 10 + W, 0.3, true, 0);
      }
      case 'bubbles': {
        const ax = s.aerator.x;
        if (this.sub === 0) {
          const p = { x: ax, y: s.gravelY - 10 - W };
          if (here(p, 6 + W)) this.sub = 1;
          return cmd(p.x, p.y, cruise * 0.9, 8, 0.1, true, 0.1);
        }
        if (this.sub === 1) {
          const p = { x: ax + Math.sin(now * 2) * 2, y: s.surfaceY + 6 + W };
          this.lookAt = { x: ax, y: body.y - 10 };
          if (here(p, 5 + W)) {
            this.sub = 2;
            out.ripples.push(body.x);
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
        return cmd(x, y, cruise * 0.9, 6, 0.2, true, 0.05);
      }
      case 'sulk': {
        this.lookAt = { x: this.wall < 0 ? 0 : s.width, y: this.target.y };
        const close = here(this.target, 5);
        if (close) return cmd(this.target.x + this.wall * 3, this.target.y, 0, 6, 0, true, 0.05);
        return cmd(this.target.x, this.target.y, cruise * 0.5, 8, 0, true, 0.1);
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
        if (now >= this.until) this.until = 0;
        return cmd(body.x + (dx / dl) * 80, body.y + (dy / dl) * 80, cruise * 4, 1, 1, true, 0);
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
        return cmd(best.x, best.y, cruise * (0.7 + 1.1 * t.playfulness), 3, 0.5, true, 0);
      }
      case 'dead':
      default:
        return cmd(body.x, body.y, 0, 1, 0, true, 0);
    }
  }

  die(body: FishBody, s: Senses): void {
    if (this.current !== 'dead') this.force('dead', 'death', body, s);
  }
}
