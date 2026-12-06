import { describe, expect, it } from 'vitest';
import { Hud } from '../src/ui/hud';
import type { HudCommand, HudContext } from '../src/ui/hud';
import { Raster } from '../src/render/raster';
import { advance, createWorld } from '../src/world/world';
import { makeTaughtGame } from '../src/world/teach';
import { ToyPlay } from '../src/games/toys';
import { makeGeom } from '../src/tank/geom';
import type { WorldState } from '../src/world/types';
import type { DevReport } from '../src/dev/report';

const START = Date.UTC(2026, 0, 1, 10);

const world = (): WorldState => {
  const s = createWorld(12, START, 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.fish!.name = 'Nori';
  return s;
};

const context = (s: WorldState, over: Partial<HudContext> = {}): HudContext => ({
  world: s,
  brain: null,
  body: null,
  speed: 1,
  fps: 60,
  game: null,
  safeTop: 2,
  safeBottom: 5,
  report: () => ({}) as DevReport,
  flagCount: 0,
  quickFlag: false,
  dev: false,
  account: false,
  mind: { label: '', live: false, waiting: false, canAsk: false, why: '', pending: null, want: null, resting: false, full: false },
  teach: { pending: false, treatsLeft: null, hint: null, canDescribe: false },
  ...over,
});

/** A phone held upright (117 by 253 UI pixels) and a computer's window (400 by 250). */
const SIZES = [
  [117, 253],
  [400, 250],
] as const;

describe('the PLAY and TEACH pages', () => {
  it('list a taught game on PLAY only once the fish is getting it, and offer a lesson for every game', () => {
    for (const [w, h] of SIZES) {
      const s = world();
      const a = makeTaughtGame(s, { toy: 'ball', role: 'pass', end: 'time30' }, 'PASS IT', 'parts');
      const b = makeTaughtGame(s, { toy: 'bell', role: 'ring', end: 'time30' }, 'DING', 'parts');
      if (!a.ok || !b.ok) throw new Error('no game');
      a.game.skill = 0.5;
      b.game.skill = 0.2;
      const hud = new Hud(() => {});
      const r = new Raster(w, h);
      hud.panel = 'play';
      hud.draw(r, context(s), 1 / 60);
      const all = () => {
        const seen = new Set<string>();
        for (let p = 0; p < 4; p++) {
          hud.setPage(p);
          hud.draw(r, context(s), 1 / 60);
          for (const l of hud.labels()) seen.add(l);
        }
        return seen;
      };
      const play = all();
      expect(play.has('BUBBLE TAP')).toBe(true);
      expect(play.has('play:PASS IT')).toBe(true);
      expect(play.has('play:DING')).toBe(false);
      expect(play.has('TEACH A GAME')).toBe(true);
      hud.openTeach();
      const teach = all();
      for (const l of ['lesson:PASS IT', 'lesson:DING', 'play:PASS IT', 'MAKE A GAME']) expect(teach.has(l)).toBe(true);
      expect(teach.has('play:DING')).toBe(false);
    }
  });

  it('makes a game from the parts menus, a page for each part, and asks for a name at the end', () => {
    const s = world();
    const got: HudCommand[] = [];
    const hud = new Hud((c) => got.push(c));
    const r = new Raster(117, 253);
    const press = (label: string) => {
      hud.draw(r, context(s), 1 / 60);
      const at = hud.hitAt(label);
      expect(at, label).not.toBeNull();
      hud.pointerDown(Math.floor(at!.x), Math.floor(at!.y));
    };
    hud.panel = 'make';
    press('PICK THE PARTS');
    expect(hud.panel).toBe('parts');
    press('toy:hoop');
    // The hoop's roles only.
    hud.draw(r, context(s), 1 / 60);
    expect(hud.labels()).toContain('role:still');
    expect(hud.labels()).not.toContain('role:pass');
    press('role:still');
    press('end:points5');
    expect(got.at(-1)).toEqual({ kind: 'name-game', parts: { toy: 'hoop', role: 'still', end: 'points5' } });
    // DESCRIBE IT shows only where the fish's mind can answer.
    hud.panel = 'make';
    hud.draw(r, context(s), 1 / 60);
    expect(hud.labels()).not.toContain('DESCRIBE IT');
    const live = context(s, { mind: { ...context(s).mind, live: true, canAsk: true }, teach: { pending: false, treatsLeft: null, hint: null, canDescribe: true } });
    hud.panel = 'none';
    hud.draw(r, live, 1 / 60);
    hud.panel = 'make';
    hud.draw(r, live, 1 / 60);
    expect(hud.labels()).toContain('DESCRIBE IT');
  });
});

describe('the lesson bar', () => {
  it('stands where the toolbar was, with a large REWARD and END, and REWARD is easy to hit on a phone', () => {
    const s = world();
    const made = makeTaughtGame(s, { toy: 'bell', role: 'ring', end: 'time30' }, 'DING', 'parts');
    if (!made.ok) throw new Error('no game');
    const lesson = new ToyPlay({ gameId: made.game.id, title: 'DING', parts: made.game.parts, lesson: true, skill: 0, look: null, fishHalf: 5, fishX: 40, fishY: 60 });
    lesson.update(1 / 60, makeGeom(225, 160, 22, 7));
    const got: HudCommand[] = [];
    const hud = new Hud((c) => got.push(c));
    const r = new Raster(117, 253);
    hud.draw(r, context(s, { game: lesson, teach: { pending: false, treatsLeft: 8, hint: 'REWARD NORI WHEN IT COMES TO THE BELL.', canDescribe: false } }), 1 / 60);
    expect(hud.labels()).toEqual(expect.arrayContaining(['REWARD', 'END']));
    expect(hud.labels()).not.toContain('FEED');
    const hits = (hud as unknown as { hits: { label?: string; w: number; h: number; y: number }[] }).hits;
    const reward = hits.find((h) => h.label === 'REWARD')!;
    // At least 50 by 20 UI pixels: on a phone at 3.2 CSS pixels a UI pixel, about 160 by 64 CSS pixels.
    expect(reward.w).toBeGreaterThanOrEqual(50);
    expect(reward.h).toBeGreaterThanOrEqual(20);
    expect(reward.y + reward.h).toBeLessThanOrEqual(r.h);
    const at = hud.hitAt('REWARD')!;
    hud.pointerDown(Math.floor(at.x), Math.floor(at.y));
    expect(got).toEqual([{ kind: 'reward' }]);
    const end = hud.hitAt('END')!;
    hud.pointerDown(Math.floor(end.x), Math.floor(end.y));
    expect(got.at(-1)).toEqual({ kind: 'end-lesson' });
  });
});
