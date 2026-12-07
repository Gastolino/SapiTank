/**
 * Reads the tank each frame and tells the sound what happened: bubbles the
 * air stone let go and bubbles that left at the surface, knocks on the glass,
 * flakes landing, bites, care, the fish's swimming, and the things in the tank
 * the fish touched. It only reads: nothing here changes the world, the scene or
 * the fish. The page calls it once a frame and tells it of taps on things.
 */
import type { Creature } from '../creature/creature';
import type { BrainOutputs } from '../creature/brain';
import type { MiniGame } from '../games/types';
import type { TankScene } from '../tank/scene';
import { toX, toXAt } from '../tank/geom';
import type { TankGeom } from '../tank/geom';
import { openingNeed, rockShape, wishShape } from '../tank/shapes';
import { sliceNear } from '../tank/coral';
import type { CareEntry, WorldState } from '../world/types';
import type { Observation, ThingObs } from './director';
import { presetParams } from './presets';
import type { WishSound } from './presets';
import { sound } from './sound';
import type { SoundSystem } from './sound';

/** The cave lets out a little trapped air now and then. */
const CAVE_SOUND: WishSound = { preset: 'burble', params: presetParams('burble', { size: 4, often: 2 }) };

export interface FeedInput {
  world: WorldState;
  scene: TankScene;
  creature: Creature;
  geom: TankGeom;
  game: MiniGame | null;
  /** What the fish's brain did this frame. */
  out: BrainOutputs;
}

export class SoundFeed {
  private bubbles = new Set<object>();
  private seen = new WeakSet<object>();
  private world: WorldState | null = null;
  private lastPellet = 0;
  private lastGame: MiniGame | null = null;
  private tapped = new Set<number>();

  constructor(private readonly sys: SoundSystem = sound) {}

  /** The owner tapped a thing in the tank, by its decoration's id. */
  tapThing(id: number): void {
    this.tapped.add(id);
  }

  /** Builds this frame's observation and hands it to the sound. */
  frame(i: FeedInput): Observation {
    const o = this.observe(i);
    this.sys.frame(o);
    return o;
  }

  observe({ world: s, scene, creature, geom: g, game, out }: FeedInput): Observation {
    const span = g.right - g.left;
    const fxOf = (x: number) => (x - g.left) / Math.max(1, span);
    this.sys.setSpan(g.left, g.right);
    const fresh = s !== this.world;
    if (fresh) {
      // A new or reloaded tank: what is there already makes no sound.
      this.world = s;
      this.lastPellet = Math.max(0, ...s.pellets.map((p) => p.id));
      for (const e of s.careLog) this.seen.add(e);
    }
    const o: Observation = {
      t: (globalThis.performance?.now() ?? Date.now()) / 1000,
      fish: null,
      bubbles: [],
      surfaced: [],
      knocks: [],
      flakes: [],
      bites: 0,
      care: [],
      gameOver: false,
      things: [],
      tank: true,
    };
    const now = new Set<object>(scene.bubbles);
    for (const b of scene.bubbles) if (!this.bubbles.has(b)) o.bubbles.push({ fx: fxOf(b.x), r: b.r, z: b.z });
    for (const b of this.bubbles) if (!now.has(b)) {
      const q = b as { x: number; r: number; z: number };
      o.surfaced.push({ fx: fxOf(q.x), r: q.r, z: q.z });
    }
    this.bubbles = now;
    for (const t of scene.taps)
      if (!this.seen.has(t)) {
        this.seen.add(t);
        o.knocks.push({ fx: fxOf(t.x), fy: (t.y - g.surfaceY) / Math.max(1, g.gravelY - g.surfaceY) });
      }
    for (const p of s.pellets)
      if (p.id > this.lastPellet) {
        this.lastPellet = p.id;
        o.flakes.push(p.fx);
      }
    for (let i = s.careLog.length - 1; i >= 0; i--) {
      const e: CareEntry = s.careLog[i];
      if (this.seen.has(e)) break;
      this.seen.add(e);
      if (!e.auto && (e.kind === 'water' || e.kind === 'vacuum')) o.care.push(e.kind);
    }
    if (this.lastGame && !game && this.lastGame.over) o.gameOver = true;
    this.lastGame = game;

    const body = creature.body;
    const fish = s.fish;
    if (body && fish) {
      const brain = creature.brain;
      const still = !fish.alive || brain.current === 'rest' || brain.current === 'dead' || body.z > 1.02 || brain.den?.phase === 'inside';
      o.fish = {
        fx: fxOf(body.x),
        z: body.z,
        speed: body.speed,
        cruise: body.cruise,
        length: body.length,
        tailAmp: body.tailAmp,
        tailPhase: body.tailPhase,
        still,
        dashing: !still && body.speed > body.cruise * 1.7,
        airborne: body.airborne,
      };
      o.bites = fish.alive ? out.eat.length : 0;
    }
    o.things = this.things(s, g, creature, scene);
    this.tapped.clear();
    return o;
  }

  /** The things in the tank that sound: wished things with a preset, and the cave. */
  private things(s: WorldState, g: TankGeom, creature: Creature, scene: TankScene): ThingObs[] {
    const out: ThingObs[] = [];
    const span = g.right - g.left;
    const head = creature.body?.joints[0] ?? null;
    const depth = creature.body?.z ?? 0;
    const ax = toX(g, scene.aeratorFx);
    for (const d of s.decor) {
      let snd: WishSound | undefined;
      let box: { x0: number; x1: number; y0: number; y1: number };
      // A coral is touched only where it is drawn: its box would take in most of the water.
      let drawn: ((x: number, y: number) => boolean) | null = null;
      if (d.kind === 'wish') {
        const item = s.wishes.find((w) => w.id === d.wishId);
        snd = item?.sound;
        if (!item || !snd || snd.preset === 'none') continue;
        const sh = wishShape(g, d, item, openingNeed(s.fish));
        box = { x0: sh.x0, x1: sh.x0 + sh.w * sh.px, y0: sh.y0, y1: sh.y0 + sh.h * sh.px };
        const art = sh.coral;
        if (art) drawn = (x, y) => sliceNear({ x0: sh.x0, y0: sh.y0, art }, x, y, 2);
      } else if (d.kind === 'cave') {
        snd = CAVE_SOUND;
        const sh = rockShape(g, d);
        box = { x0: sh.cx - sh.W / 2, x1: sh.cx + sh.W / 2, y0: sh.base - sh.H * 1.15, y1: sh.base };
      } else continue;
      const layer = d.z > 0.5 ? 1 : 0;
      const touched =
        !!head &&
        Math.abs(Math.min(1, depth) - layer) < 0.5 &&
        (drawn ? drawn(head.x, head.y) : head.x >= box.x0 - 2 && head.x <= box.x1 + 2 && head.y >= box.y0 - 2 && head.y <= box.y1 + 2);
      const cx = toXAt(g, d.fx, layer);
      out.push({
        id: d.id,
        sound: snd,
        fx: (cx - g.left) / Math.max(1, span),
        z: layer,
        touched: touched || (d.kind === 'cave' && depth > 1.02 && Math.abs((head?.x ?? -99) - cx) < (box.x1 - box.x0) / 2),
        stirred: layer === 0 && Math.abs(cx - ax) < 10,
        tapped: this.tapped.has(d.id),
      });
    }
    return out;
  }
}
