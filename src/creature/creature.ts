/**
 * Connects the fish in the world simulation to its body and brain on screen.
 * The world owns the numbers (hunger, health, growth); the creature turns
 * them into movement and reports back what the body did (ate, surfaced).
 */
import { clamp01 } from '../util/math';
import type { Pt, Raster } from '../render/raster';
import { CORPSE_MINUTES } from '../world/constants';
import { hungerOf, lengthFor } from '../world/biology';
import type { WorldState } from '../world/types';
import {
  eatPellet,
  effectiveStress,
  hourOfDay,
  nightness,
  reportFishPosition,
  wantsFood,
} from '../world/world';
import { fromX, snailPos, toX, toY } from '../tank/geom';
import type { TankGeom } from '../tank/geom';
import type { TankScene } from '../tank/scene';
import type { GameTarget } from '../games/types';
import { FishBody } from './body';
import { Brain } from './brain';
import type { BrainOutputs, PointerView, Poi, Senses } from './brain';
import { drawFish, maxHalfWidth } from './fishRender';
import { Telemetry } from './telemetry';

/** How strongly the fish expects food now, from the times it was fed before. */
export const anticipationOf = (s: WorldState): number => {
  const hist = s.ledger.feedHours;
  const max = Math.max(...hist);
  if (max < 1) return 0;
  const hour = hourOfDay(s);
  let a = 0;
  for (let b = 0; b < 24; b++) {
    const until = (((b + 0.5 - hour) % 24) + 24) % 24;
    if (until <= 1.25) a = Math.max(a, (hist[b] / max) * (1 - until / 2.5));
  }
  return clamp01(a);
};

export class Creature {
  body: FishBody | null = null;
  brain = new Brain();
  /** What the fish has done since it hatched or since the page opened. */
  telemetry = new Telemetry();
  private identity = '';
  private reportTimer = 0;
  /** Pellets this full fish has already turned away from. */
  private refused = new Set<number>();
  time = 0;

  /** Keeps the body in step with the world: creates it on hatching, removes it when the fish is gone. */
  sync(s: WorldState, g: TankGeom, scene: TankScene): void {
    const fish = s.fish;
    if (!fish) {
      this.body = null;
      this.identity = '';
      return;
    }
    const id = `${fish.bornAt}:${fish.genes.seed}`;
    if (id !== this.identity) {
      this.identity = id;
      this.brain = new Brain();
      this.telemetry.reset(this.time);
      const x = toX(g, fish.lastFx);
      const y = g.gravelY - 5;
      this.body = new FishBody(x, y, lengthFor(fish.growth), -Math.PI / 2 + (Math.random() - 0.5), fish.genes.seed % 1000);
      if (s.simTime - fish.bornAt < 60_000) scene.hatchAt(x, y + 1);
    }
    this.body!.setLength(lengthFor(fish.growth));
  }

  update(
    dt: number,
    s: WorldState,
    g: TankGeom,
    scene: TankScene,
    pointer: PointerView | null,
    game: GameTarget[] | null,
    speed = 1,
  ): BrainOutputs {
    this.time += dt;
    const out: BrainOutputs = { eat: [], pops: [], ripples: [] };
    const fish = s.fish;
    const body = this.body;
    if (!fish || !body) return out;
    const senses = this.senses(s, g, scene, pointer, game);
    if (!fish.alive) this.brain.die(body, senses);
    body.buoyancy = fish.illness.swimBladder * 3;
    body.headDown = fish.illness.swimBladder * 0.8;
    const cmd = this.brain.think(dt, body, senses, out);
    body.update(dt, cmd, senses.bounds, this.time);
    if (fish.alive) {
      this.telemetry.pellets(this.time, s.pellets.map((p) => p.id));
      const cause = this.brain.decisions[this.brain.decisions.length - 1]?.trigger ?? 'done';
      this.telemetry.frame(dt, this.time, this.brain.current, body, senses.bounds, senses.night > 0.5, cmd.speed, cause, speed);
    }
    for (const id of out.eat) if (eatPellet(s, id)) this.telemetry.event('ate');
    // The brain only reaches for food while there is room for it, so a refusal is food at the mouth of a full fish.
    if (fish.alive && !senses.canEat && senses.pellets.length) {
      const reach = maxHalfWidth(body.length, fish.stage) + 4;
      for (const p of senses.pellets) {
        if (this.refused.has(p.id) || Math.hypot(p.x - body.x, p.y - body.y) > reach) continue;
        this.refused.add(p.id);
        this.brain.full(this.time);
        this.telemetry.event('refused');
      }
    }
    if (this.refused.size > 40) for (const id of this.refused) if (!s.pellets.some((p) => p.id === id)) this.refused.delete(id);
    for (const x of out.ripples) {
      scene.ripple(x);
      this.telemetry.event('surfaced');
    }
    for (let i = 0; i < out.pops.length; i++) this.telemetry.event('popped');
    this.reportTimer -= dt;
    if (this.reportTimer <= 0) {
      this.reportTimer = 1;
      reportFishPosition(s, fromX(g, body.x));
    }
    return out;
  }

  /** The owner tapped the glass; returns how the fish reacted. */
  tap(p: Pt, s: WorldState, g: TankGeom, scene: TankScene, pointer: PointerView | null): 'startled' | 'curious' | 'ignored' | null {
    if (!this.body || !s.fish?.alive) return null;
    const reaction = this.brain.onTap(p, this.body, this.senses(s, g, scene, pointer, null));
    this.telemetry.event(reaction);
    return reaction;
  }

  senses(s: WorldState, g: TankGeom, scene: TankScene, pointer: PointerView | null, game: GameTarget[] | null): Senses {
    const fish = s.fish!;
    const body = this.body!;
    const W = maxHalfWidth(body.length, fish.stage);
    const pois: Poi[] = [];
    const depth = g.gravelY - g.surfaceY;
    for (const p of s.plants) {
      const h = p.species === 'carpet' ? 6 : p.growth * (p.species === 'stem' ? 0.72 : 0.5) * depth;
      pois.push({ key: `plant:${p.id}`, x: toX(g, p.fx), y: g.gravelY - Math.max(4, h * 0.5), kind: 'plant', cover: p.front && p.species !== 'carpet' });
    }
    for (const d of s.decor) pois.push({ key: `rock:${d.id}`, x: toX(g, d.fx), y: g.gravelY - 8, kind: 'rock', cover: true });
    for (const n of s.snails) {
      const pos = snailPos(g, n.p);
      pois.push({ key: `snail:${n.id}`, x: pos.x, y: pos.y - 2, kind: 'snail', cover: false });
    }
    pois.push({ key: 'aerator', x: toX(g, scene.aeratorFx), y: g.gravelY - 12, kind: 'aerator', cover: false });
    return {
      time: this.time,
      // The bounds limit the snout, which is narrow, so the fish can nose
      // the surface, the gravel and the glass.
      bounds: {
        left: g.left + 2 + W * 0.4,
        right: g.right - 2 - W * 0.4,
        top: g.surfaceY + 2 + W * 0.4,
        bottom: g.gravelY - 1 - W * 0.4,
      },
      surfaceY: g.surfaceY,
      gravelY: g.gravelY,
      width: g.w,
      night: nightness(s),
      hunger: hungerOf(fish, s.ledger),
      stress: effectiveStress(fish),
      bond: fish.bond,
      health: fish.health,
      traits: fish.traits,
      stage: fish.stage,
      swimBladder: fish.illness.swimBladder,
      pellets: s.pellets.map((p) => ({ id: p.id, x: toX(g, p.fx) + 0.5, y: toY(g, p.fy) + 0.5, settled: p.settledAt !== null })),
      pois,
      aerator: { x: toX(g, scene.aeratorFx), y: g.gravelY - 2 },
      pointer,
      anticipation: anticipationOf(s),
      feedX: toX(g, s.ledger.feedFx),
      canEat: wantsFood(s),
      game,
    };
  }

  draw(r: Raster, s: WorldState, pointer: Pt | null): void {
    const fish = s.fish;
    const body = this.body;
    if (!fish || !body) return;
    const fade = fish.alive || fish.diedAt === null ? 0 : clamp01((s.simTime - fish.diedAt) / (CORPSE_MINUTES * 60_000) * 1.4 - 0.2);
    drawFish(
      r,
      body,
      {
        stage: fish.stage,
        form: fish.form,
        illness: fish.illness,
        health: fish.health,
        dead: !fish.alive,
        fade,
        seed: fish.genes.seed % 100000,
        gulp: this.brain.gulp > 0 ? 1 : 0,
      },
      this.brain.lookAt ?? pointer,
      this.time,
    );
  }
}
