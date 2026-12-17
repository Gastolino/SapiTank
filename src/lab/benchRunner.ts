/**
 * One version of the fish, run live for the movement bench (bench.html): its own world, tank and
 * fish, made and stepped by that version's own code. scripts/bench-gens.mjs copies this file into
 * each older version taken from git, so it uses only what every version has, and nothing here
 * changes how any fish moves.
 */
import { Creature } from '../creature/creature';
import { TankScene } from '../tank/scene';
import { makeGeom } from '../tank/geom';
import { INK, Raster } from '../render/raster';
import { advance, createWorld, dropFood } from '../world/world';

const seeded = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export interface BenchSetup {
  seed: number;
  growth: number;
  w: number;
  h: number;
  /** Hour of the day the tank starts at, 0 to 23. */
  hour: number;
}

export interface BenchRunner {
  step(dt: number): void;
  /** The fish's pixels this frame: 1 where it is drawn. */
  fish(): Uint8Array;
  /** The tank without the fish: 1 where anything is drawn. */
  scene(): Uint8Array;
  feed(fx: number): void;
  /** The most the spine turns from the way the snout points, in degrees, and the behaviour. */
  probe(): { fold: number; beh: string; speed: number };
}

export const makeRunner = (o: BenchSetup): BenchRunner => {
  const rng = seeded(o.seed * 7919 + 1);
  const real = Math.random;
  const inRng = <T>(f: () => T): T => {
    Math.random = rng;
    try {
      return f();
    } finally {
      Math.random = real;
    }
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s: any = inRng(() => createWorld(o.seed, Date.UTC(2026, 0, 1, o.hour), 0));
  inRng(() => {
    s.egg.progress = 1;
    advance(s, 60, { ownerPresent: true });
    s.fish.growth = o.growth;
    s.fish.name = 'BENCH';
  });
  const g = makeGeom(o.w, o.h, 22, 7);
  const scene = new TankScene();
  const c = new Creature();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cr: any = c;
  const fishR = new Raster(o.w, o.h);
  const sceneR = new Raster(o.w, o.h);
  let sim = 0;
  const out = (r: Raster): Uint8Array => {
    const px = new Uint8Array(r.w * r.h);
    for (let i = 0; i < px.length; i++) px[i] = r.px[i] === INK ? 1 : 0;
    return px;
  };
  return {
    step(dt: number) {
      inRng(() => {
        c.sync(s, g, scene);
        cr.update(dt, s, g, scene, null, null, 1);
        scene.update(dt, s, g);
        sim += dt;
        while (sim >= 1) {
          sim -= 1;
          advance(s, 1, { ownerPresent: true });
        }
      });
    },
    fish() {
      fishR.px.fill(0);
      cr.draw(fishR, s, null);
      return out(fishR);
    },
    scene() {
      sceneR.px.fill(0);
      scene.drawBackLayer(sceneR, s, g);
      scene.drawFrontLayer(sceneR, s, g);
      scene.drawForeground(sceneR, s, g);
      return out(sceneR);
    },
    feed(fx: number) {
      inRng(() => dropFood(s, fx));
    },
    probe() {
      const b = cr.body;
      if (!b) return { fold: 0, beh: '', speed: 0 };
      let fold = 0;
      for (let i = 1; i < b.joints.length; i++) {
        const a = Math.atan2(b.joints[i - 1].y - b.joints[i].y, b.joints[i - 1].x - b.joints[i].x);
        let d = (a - b.heading) % (2 * Math.PI);
        if (d > Math.PI) d -= 2 * Math.PI;
        if (d < -Math.PI) d += 2 * Math.PI;
        fold = Math.max(fold, Math.abs(d));
      }
      return { fold: (fold * 180) / Math.PI, beh: String(cr.brain?.current ?? ''), speed: b.speed / Math.max(1, b.cruise) };
    },
  };
};
