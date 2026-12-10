/**
 * Companions and live food as the tank draws them (see world/companions.ts): each animal a small
 * sprite of two frames, walking or swimming, turned to the glass it crawls on, and live food a
 * few pixels that wriggle, hop or twitch.
 */
import { INK, PAPER } from '../render/raster';
import type { Raster } from '../render/raster';
import type { Snail, WorldState } from '../world/types';
import type { Companion, CompanionKind, LiveKind } from '../world/companions';
import { crawls } from '../world/companions';
import { floorAt, surfaceAt, toXAt } from './geom';
import type { TankGeom } from './geom';
import { snailPlace } from './scene';
import { turnRows } from './shapes';

/** Each animal facing right, two frames of walking or swimming, and a third for a crab with its claws up. */
const SPRITES: Record<CompanionKind, string[][]> = {
  crab: [
    ['#.....#', '##...##', '.#####.', '#.#.#.#'],
    ['#.....#', '##...##', '.#####.', '.#.#.#.'],
    ['##...##', '#.....#', '.#####.', '#.#.#.#'],
  ],
  shrimp: [
    ['.....#.#', '..####..', '#######.', '.#.#.#..'],
    ['......##', '..####..', '#######.', '#.#.#...'],
  ],
  starfish: [
    ['..#..', '#####', '.###.', '.#.#.', '#...#'],
    ['..#..', '#####', '.###.', '##.##', '.....'],
  ],
  beetle: [
    ['.###.', '#####', '#.#.#'],
    ['.###.', '#####', '.#.#.'],
  ],
  strider: [
    ['..##...', '#.##..#', '.#..#..'],
    ['..##...', '.###.#.', '#....#.'],
  ],
  seahorse: [
    ['.##.', '####', '..#.', '.##.', '##..', '.#..', '..#.'],
    ['.##.', '####', '..#.', '.##.', '.##.', '..#.', '.#..'],
  ],
};

const flip = (rows: string[]): string[] => rows.map((r) => [...r].reverse().join(''));

/** Rows put down with their bottom middle at (x, y). */
const stamp = (r: Raster, rows: string[], x: number, y: number): void => {
  const h = rows.length;
  const w = rows.reduce((m, row) => Math.max(m, row.length), 0);
  const x0 = Math.round(x - w / 2);
  const y0 = Math.round(y - h);
  // A dark rim first, so a small light animal reads against the speckled gravel and the plants.
  for (let j = -1; j <= h; j++)
    for (let i = -1; i <= w; i++) {
      if (rows[j]?.[i] === '#') continue;
      const lit = rows[j - 1]?.[i] === '#' || rows[j + 1]?.[i] === '#' || rows[j]?.[i - 1] === '#' || rows[j]?.[i + 1] === '#';
      if (lit) r.seti(x0 + i, y0 + j, PAPER);
    }
  for (let j = 0; j < h; j++) for (let i = 0; i < rows[j].length; i++) if (rows[j][i] === '#') r.seti(x0 + i, y0 + j, INK);
};

/** The companions in one layer, drawn where they are. */
export const drawCompanions = (r: Raster, g: TankGeom, s: Pick<WorldState, 'companions' | 'decor' | 'wishes' | 'fish'>, layer: 0 | 1, time: number): void => {
  for (const c of s.companions ?? []) {
    if ((c.z > 0.5 ? 1 : 0) !== layer) continue;
    drawCompanion(r, g, s, c, time);
  }
};

const drawCompanion = (r: Raster, g: TankGeom, s: Pick<WorldState, 'decor' | 'wishes' | 'fish'>, c: Companion, time: number): void => {
  const frames = SPRITES[c.kind];
  const moving = c.mode === 'go' || c.mode === 'flee' || c.mode === 'air';
  let rows = c.kind === 'crab' && c.mode === 'stand' ? frames[2] : frames[moving ? Math.floor(time * (c.mode === 'flee' ? 12 : 6) + c.id) % 2 : 0];
  if (c.dir < 0 && c.kind !== 'starfish') rows = flip(rows);
  if (crawls(c.kind)) {
    // On the snails' path, turned to the glass or the rock it crawls on, its feet to the surface.
    const at = snailPlace(g, c as unknown as Snail, s);
    const angle = Math.atan2(at.ty, at.tx) + (at.tx < 0 ? Math.PI : 0);
    const turned = Math.abs(angle) > 0.2 ? turnRows(rows, angle) : rows;
    const hop = c.kind === 'shrimp' && c.mode === 'flee' ? 2 : 0;
    stamp(r, turned, at.x + at.nx * hop, at.y + 1 + at.ny * hop);
    return;
  }
  const k = Math.max(0, Math.min(1, c.z));
  const x = toXAt(g, c.fx, k);
  if (c.kind === 'strider') {
    // On the film of the surface: its feet on the line.
    stamp(r, rows, x, surfaceAt(g, k) + 1);
    return;
  }
  const top = surfaceAt(g, k) + 3;
  const bottom = floorAt(g, k) - 1;
  stamp(r, rows, x, top + (bottom - top) * c.fy + rows.length / 2);
};

/** Where a companion is drawn, in tank pixels: the middle of its body. */
export const companionAt = (g: TankGeom, s: Pick<WorldState, 'decor' | 'wishes' | 'fish'>, c: Companion): { x: number; y: number } => {
  if (crawls(c.kind)) {
    const at = snailPlace(g, c as unknown as Snail, s);
    return { x: at.x, y: at.y - 2 };
  }
  const k = Math.max(0, Math.min(1, c.z));
  if (c.kind === 'strider') return { x: toXAt(g, c.fx, k), y: surfaceAt(g, k) - 1 };
  const top = surfaceAt(g, k) + 3;
  return { x: toXAt(g, c.fx, k), y: top + (floorAt(g, k) - 1 - top) * c.fy };
};

/**
 * A live food a few pixels big at (x, y): a worm a short wriggling line, a larva a comma that
 * flicks its tail, a flea a dot, a fly a dot with flickering wings.
 */
export const drawLive = (r: Raster, kind: LiveKind, x: number, y: number, time: number, id: number): void => {
  const f = Math.floor(time * 7 + id) % 2;
  const dot = (dx: number, dy: number) => r.seti(Math.round(x) + dx, Math.round(y) + dy, INK);
  if (kind === 'worm') for (let i = 0; i < 4; i++) dot(i - 1, (i + f) % 2);
  else if (kind === 'larva') {
    dot(0, -1);
    dot(0, 0);
    dot(f ? 1 : -1, 1);
  } else if (kind === 'flea') {
    dot(0, 0);
    dot(1, 0);
  } else {
    dot(0, 0);
    dot(1, 0);
    if (f) {
      dot(-1, -1);
      dot(2, -1);
    }
  }
};
