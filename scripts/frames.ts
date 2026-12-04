/**
 * Renders the tank without a browser and saves frames of chosen moments as
 * PGM images (0 clear, 1 paper, 2 ink), for checking how things look.
 * Usage: npx vite-node scripts/frames.ts <outdir> [growth]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { advance, createWorld } from '../src/world/world';
import { makeGeom } from '../src/tank/geom';
import { TankScene, snailPlace } from '../src/tank/scene';
import type { Snail } from '../src/world/types';
import { Creature } from '../src/creature/creature';
import { Raster } from '../src/render/raster';
import { rockShape } from '../src/tank/shapes';

const out = process.argv[2] ?? 'frames';
const growth = Number(process.argv[3] ?? 12);
mkdirSync(out, { recursive: true });
const s = createWorld(5, Date.UTC(2026, 0, 1, 10), 0);
s.egg!.progress = 1;
advance(s, 60, { ownerPresent: true });
s.fish!.growth = growth;
s.fish!.name = 'T';
const g = makeGeom(225, 160, 22, 7);
const scene = new TankScene();
const c = new Creature();
const r = new Raster(g.w, g.h);
const dt = 1 / 60;
let n = 0;
let snail: Snail | null = null;
const save = (tag: string): void => {
  scene.drawBackLayer(r, s, g);
  const back = c.depth >= 0.5;
  if (back) c.draw(r, s, null);
  scene.drawFrontLayer(r, s, g);
  if (!back) c.draw(r, s, null);
  scene.drawForeground(r, s, g);
  const b = c.body ?? { x: 0, y: 0, z: 0, face: 1 };
  // Frames of a cave visit are centred on the cave's mouth.
  const at = snail
    ? snailPlace(g, snail, s)
    : tag.startsWith('den') || tag === 'after'
      ? { x: hole.x, y: hole.y }
      : { x: b.x, y: b.y };
  const head = `P2\n# ${tag} x=${at.x.toFixed(1)} y=${at.y.toFixed(1)} z=${b.z.toFixed(2)} face=${b.face}\n${g.w} ${g.h}\n2\n`;
  const rows: string[] = [];
  for (let y = 0; y < g.h; y++) rows.push(Array.from(r.px.subarray(y * g.w, (y + 1) * g.w)).join(' '));
  writeFileSync(`${out}/${String(n++).padStart(3, '0')}-${tag}.pgm`, head + rows.join('\n') + '\n');
};
const step = (): void => {
  c.sync(s, g, scene);
  c.update(dt, s, g, scene, null, null, 1);
  scene.update(dt, s, g);
};
const mode = process.argv[4] ?? 'all';
const cave = s.decor.find((d) => d.kind === 'cave')!;
const hole = rockShape(g, cave).hole!;
if (mode === 'snails') {
  // Snails move on the world's clock: run it fast and catch them climbing and passing.
  s.decor.push({ id: 9001, kind: 'rock', fx: 0.55, seed: 4242, scale: 1.2, z: 0 });
  s.snails.push({ id: 9002, p: 0.6, dir: -1, size: 0.8, food: 0.6, starving: 0, pauseUntil: 0, z: 0, zTarget: 0 });
  let climbs = 0;
  let passes = 0;
  for (let i = 0; i < 6000 && (climbs < 4 || passes < 6); i++) {
    advance(s, 20, { ownerPresent: false });
    for (const n of s.snails) {
      const onRock = n.p > 0.25 && n.p < 0.75 && s.decor.some((d) => (d.z > 0.5 ? 1 : 0) === (n.z >= 0.5 ? 1 : 0) && Math.abs((n.p - 0.25) / 0.5 - d.fx) < 0.04);
      if (onRock && climbs < 4 && i % 3 === 0) {
        snail = n;
        save(`snail-climb-${climbs++}`);
      }
    }
    for (let a = 0; a < s.snails.length; a++)
      for (let b = a + 1; b < s.snails.length; b++)
        if (Math.abs(s.snails[a].p - s.snails[b].p) < 0.012 && passes < 6 && i % 2 === 0) {
          snail = s.snails[a];
          save(`snail-pass-${passes++}-z${s.snails[a].z.toFixed(2)}-${s.snails[b].z.toFixed(2)}`);
        }
  }
  console.log(`saved ${n} frames to ${out}`);
  process.exit(0);
}
// Let it settle, then catch every stepped view of two turns through the depth.
for (let f = 0; f < 600; f++) step();
if (mode === 'den') for (let f = 0; f < 60 * 60 && c.brain.den; f++) step();
let lastFace = 1;
const firstFlip = c.body!.flips;
for (let f = 0; f < 60 * 120 && c.body!.flips - firstFlip < 3 && mode !== 'den'; f++) {
  step();
  const b = c.body!;
  if (b.face !== lastFace && b.flipping) save(`flip${b.flips - firstFlip}-face${b.face}`);
  if (b.face !== lastFace && !b.flipping && b.face === 1 && lastFace < 1) save(`flip${b.flips - firstFlip}-done`);
  lastFace = b.face;
}
// Frighten it until it bolts into a hole, and record each phase of the visit.
let phase = 'none';
for (let f = 0; f < 60 * 90; f++) {
  if (!c.brain.den && f % 30 === 0) {
    c.brain.fear = 1;
    (c.brain as unknown as { until: number }).until = 0;
  }
  step();
  const p = c.brain.den?.phase ?? 'none';
  if (p !== phase || ((p === 'in' || p === 'turn' || p === 'out') && f % 12 === 0) || (p === 'inside' && f % 40 === 0)) save(`den-${p}`);
  if (p === 'inside' && phase === 'inside' && f % 120 === 0) {
    // Then call it out to eat.
    (c.brain as unknown as { until: number }).until = 0;
    c.brain.fear = 0;
  }
  if (phase === 'out' && p === 'none') {
    for (let k = 0; k < 6; k++) {
      for (let j = 0; j < 5; j++) step();
      save('after');
    }
    break;
  }
  phase = p;
}
console.log(`saved ${n} frames to ${out}`);
