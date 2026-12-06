import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { migrate } from '../src/world/save';
import { advance, removeDecor } from '../src/world/world';
import type { WorldState } from '../src/world/types';

/**
 * Saves written by the previous published build (commit f4fddf8), made by its
 * own code: a fresh tank, a juvenile nine days in with a second rock, and that
 * juvenile thirty days on. Loading them must turn the first rock into the cave
 * at the back, once only, and leave the fish's life to unfold as before.
 */
const FIX = JSON.parse(readFileSync(new URL('./fixtures/saves-f4fddf8.json', import.meta.url), 'utf8')) as Record<string, WorldState>;
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

describe('saves from the previous build', () => {
  for (const name of ['fresh', 'juvenile']) {
    it(`load with one cave at the back, made from the first rock (${name})`, () => {
      const old = copy(FIX[name]);
      expect(old.decor.some((d) => d.kind === 'cave')).toBe(false);
      const firstRock = Math.min(...old.decor.filter((d) => d.kind === 'rock').map((d) => d.id));
      const m = migrate(copy(old));
      const caves = m.decor.filter((d) => d.kind === 'cave');
      expect(caves).toHaveLength(1);
      expect(caves[0].id).toBe(firstRock);
      expect(caves[0].z).toBe(1);
      expect(m.decor.filter((d) => d.id !== firstRock).every((d) => d.kind === 'rock' && d.z === 0)).toBe(true);
      expect(m.plants.every((p) => p.z === 0)).toBe(true);
      expect(m.snails.every((n) => n.z === 0 && n.zTarget === 0)).toBe(true);
      expect(m.stored).toEqual([]);
      expect(m.wishes).toEqual([]);
      expect(m.wishLog).toEqual([]);
      expect(m.want ?? null).toBeNull();
      expect(m.schema).toBe(2);
    });

    it(`migrate once only (${name})`, () => {
      const once = migrate(copy(FIX[name]));
      expect(migrate(copy(once))).toEqual(once);
      // The owner took the cave out: loading again makes no new one.
      const cave = once.decor.find((d) => d.kind === 'cave')!;
      removeDecor(once, cave.id);
      const again = migrate(copy(once));
      expect(again.decor.some((d) => d.kind === 'cave')).toBe(false);
      expect(again.stored.some((i) => i.kind === 'cave')).toBe(true);
    });
  }

  it('lets the fish live on as the previous build did, growing now at the pace that slows with size', () => {
    const m = migrate(copy(FIX.juvenile));
    m.debug.autoCare = { feed: true, waterChangeEveryDays: 3 };
    for (let d = 0; d < 30; d++) advance(m, 86_400, { ownerPresent: false });
    const ref = FIX.juvenileAfter30;
    expect(m.fish!.alive).toBe(ref.fish!.alive);
    // The previous build grew a fish by a fixed pace and made this one a behemoth; growth now slows with size.
    expect(m.fish!.stage).toBe('adult');
    expect(m.fish!.growth).toBeGreaterThan(FIX.juvenile.fish!.growth + 10);
    expect(m.fish!.health).toBeCloseTo(ref.fish!.health, 2);
    expect(m.fish!.stress).toBeCloseTo(ref.fish!.stress, 2);
    expect(m.fish!.bond).toBeCloseTo(ref.fish!.bond, 2);
    expect(m.fish!.mind).toBeCloseTo(ref.fish!.mind, 2);
    // A smaller fish than the previous build's behemoth fouls the water less.
    expect(m.water.nitrate).toBeLessThan(ref.water.nitrate);
    expect(m.water.algae).toBeCloseTo(ref.water.algae, 2);
    // Plants feed on the nitrate, so with cleaner water they grow a little less; none is lost.
    expect(m.plants.length).toBe(ref.plants.length);
    // The previous build's fish also earned pearls for becoming a behemoth, which this one has not yet become.
    expect(m.pearls).toBeGreaterThanOrEqual(FIX.juvenile.pearls);
    expect(m.pearls).toBeLessThanOrEqual(ref.pearls);
  });
});
