/**
 * Runs the fish without a screen and counts where it turns circles: full
 * turns of the heading within a few seconds, by behaviour and stage.
 * Usage: npx vite-node scripts/spiral.ts [minutes]
 */
import { advance, createWorld } from '../src/world/world';
import { makeGeom } from '../src/tank/geom';
import { TankScene } from '../src/tank/scene';
import { Creature } from '../src/creature/creature';
import { angleDiff } from '../src/util/math';

const minutes = Number(process.argv[2] ?? 20);
const stages: [string, number][] = [
  ['fry', 1],
  ['juvenile', 9],
  ['adult', 22],
  ['behemoth', 45],
];
for (const [stage, growth] of stages) {
  const totals = new Map<string, { seconds: number; circles: number; tight: number; turn: number }>();
  const extra = { flips: 0, back: 0, inside: 0, visits: 0, longest: 0 };
  const flipsBy = new Map<string, number>();
  for (const seed of [11, 23, 37]) {
    const s = createWorld(seed, Date.UTC(2026, 0, 1, 10), 0);
    s.egg!.progress = 1;
    advance(s, 60, { ownerPresent: true });
    s.fish!.growth = growth;
    s.fish!.name = 'T';
    const g = makeGeom(256, 160, 20, 7);
    const scene = new TankScene();
    const c = new Creature();
    const dt = 1 / 60;
    let acc = 0;
    let last: number | null = null;
    let bout = '';
    const window: { t: number; d: number }[] = [];
    let wasInside = false;
    let stay = 0;
    let flipsSeen = 0;
    for (let f = 0; f < minutes * 60 * 60; f++) {
      c.sync(s, g, scene);
      c.update(dt, s, g, scene, null, null, 1);
      scene.update(dt, s, g);
      if (f % 60 === 0) advance(s, 1, { ownerPresent: true });
      const b = c.body!;
      const id = c.brain.current;
      if (b.flipping) {
        acc = 0;
        window.length = 0;
        last = b.heading;
      }
      if (b.flips !== flipsSeen) {
        extra.flips += b.flips - flipsSeen;
        flipsBy.set(id, (flipsBy.get(id) ?? 0) + b.flips - flipsSeen);
        flipsSeen = b.flips;
        acc = 0;
        window.length = 0;
        last = b.heading;
      }
      if (b.z >= 0.5) extra.back += dt;
      const inside = b.z > 1.2;
      if (inside) {
        extra.inside += dt;
        stay += dt;
        extra.longest = Math.max(extra.longest, stay);
      }
      if (inside && !wasInside) extra.visits += 1;
      if (!inside) stay = 0;
      wasInside = inside;
      const rec = totals.get(id) ?? { seconds: 0, circles: 0, tight: 0, turn: 0 };
      rec.seconds += dt;
      if (id !== bout) {
        bout = id;
        acc = 0;
        window.length = 0;
      }
      if (last !== null) {
        const d = angleDiff(b.heading, last);
        acc += d;
        rec.turn += Math.abs(d);
        if (Math.abs(acc) >= Math.PI * 2) {
          rec.circles += 1;
          acc -= Math.sign(acc) * Math.PI * 2;
        }
        const t = f * dt;
        window.push({ t, d });
        while (window.length && t - window[0].t > 4) window.shift();
        const sum = window.reduce((a, x) => a + x.d, 0);
        if (Math.abs(sum) >= Math.PI * 1.5) {
          rec.tight += 1;
          window.length = 0;
        }
      }
      last = b.heading;
      totals.set(id, rec);
    }
  }
  const rows = [...totals.entries()].sort((a, b) => b[1].seconds - a[1].seconds);
  console.log(`== ${stage} (${minutes} min x 3 seeds) | flips/min ${(extra.flips / (minutes * 3)).toFixed(2)} | back ${((extra.back / (minutes * 3 * 60)) * 100).toFixed(0)}% | inside a hole ${((extra.inside / (minutes * 3 * 60)) * 100).toFixed(0)}% | hole visits ${extra.visits} | longest stay ${extra.longest.toFixed(0)}s`);
  for (const [id, r] of rows)
    console.log(
      `${id.padEnd(12)} ${(r.seconds / 60).toFixed(1).padStart(6)} min  circles ${String(r.circles).padStart(4)}  tight-270deg-in-4s ${String(r.tight).padStart(4)}  per min ${(r.tight / Math.max(1e-9, r.seconds / 60)).toFixed(2)}  flips/min ${((flipsBy.get(id) ?? 0) / Math.max(1e-9, r.seconds / 60)).toFixed(1)}  turn deg/s ${((r.turn * 180) / Math.PI / r.seconds).toFixed(0)}`,
    );
}
