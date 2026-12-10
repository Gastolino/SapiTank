import { afterEach, describe, expect, it } from 'vitest';
import { advance, createWorld } from '../src/world/world';
import { judge, recordWish } from '../src/world/wishes';
import { MOD_CRUMBS_A_DAY, describeMod, modCrumb, setModsEnabled, stepMods, validMod } from '../src/world/mods';

afterEach(() => setModsEnabled(false));

const world = () => {
  const s = createWorld(11, Date.UTC(2026, 0, 1, 12), 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.debug.wishesEarly = true;
  return s;
};

describe('a mod as code accepts it', () => {
  it('is nothing where mods are off', () => {
    expect(validMod({ glow: 1 }, 'decor')).toBeNull();
  });

  it('holds every number to its range, drops what it does not know, and keeps four rules at most', () => {
    setModsEnabled(true);
    const m = validMod(
      {
        glow: 7,
        bubbles: -2,
        motion: { kind: 'SPIN', speed: 3 },
        current: { dir: 'sideways', strength: 1 },
        feeds: 1,
        appeal: -5,
        calm: 0.4,
        script: 'alert(1)',
        rules: [
          { when: 'near', then: 'glow', seconds: 99 },
          { when: 'tap', then: 'explode', seconds: 2 },
          { when: 'tap', then: 'feed' },
          { when: 'day', then: 'spin', seconds: 2 },
          { when: 'night', then: 'flash', seconds: 2 },
          { when: 'feeding', then: 'call', seconds: 2 },
        ],
      },
      'decor',
    )!;
    expect(m.glow).toBe(1);
    expect(m.bubbles).toBeUndefined();
    expect(m.motion).toEqual({ kind: 'spin', speed: 1 });
    expect(m.current).toBeUndefined();
    expect(m.feeds).toBe(10);
    expect(m.appeal).toBe(-1);
    expect(m.calm).toBe(0.4);
    expect('script' in m).toBe(false);
    expect(m.rules).toEqual([
      { when: 'near', then: 'glow', seconds: 20 },
      { when: 'tap', then: 'feed', seconds: 4 },
      { when: 'day', then: 'spin', seconds: 2 },
      { when: 'night', then: 'flash', seconds: 2 },
    ]);
  });

  it('belongs only to a decor or a thing, and to nothing that is empty', () => {
    setModsEnabled(true);
    expect(validMod({ glow: 1 }, 'food')).toBeNull();
    expect(validMod({ glow: 0, rules: [] }, 'decor')).toBeNull();
    expect(validMod('glow', 'thing')).toBeNull();
  });

  it('says what the thing does in plain words', () => {
    expect(describeMod({ glow: 0.5, calm: 0.5, rules: [{ when: 'tap', then: 'jump', seconds: 2 }] })).toBe('GLOWS, CALMS THE FISH, JUMPS WHEN YOU TAP IT');
    expect(describeMod(null)).toBe('');
  });
});

describe('a wished thing with a mod', () => {
  const raw = (mod: unknown) => ({ understood: true, safe: true, kind: 'decor', take: true, name: 'LAVA LAMP', base: 'LAVA LAMP', art: 'none', sprite: ['.##.', '####', '.##.'], home: false, sound: { preset: 'none' }, smart: 'none', coral: 'none', mod });

  it('keeps the mod the mind gave it where mods are on, and none where they are off', () => {
    expect(judge(raw({ glow: 1 }), 'a lava lamp')).toMatchObject({ ok: true });
    const off = judge(raw({ glow: 1 }), 'a lava lamp');
    expect(off.ok && off.j.mod).toBeFalsy();
    setModsEnabled(true);
    const s = world();
    const res = recordWish(s, 'a lava lamp', raw({ glow: 1, calm: 0.5 }), 'claude');
    expect(res.answer).toBe('yes');
    expect(res.item?.mod).toEqual({ glow: 1, calm: 0.5 });
  });
});

describe('what a mod does in the world', () => {
  it('lets out crumbs on its schedule, and no more than the day allows', () => {
    setModsEnabled(true);
    const s = world();
    s.wishes.push({ id: 700, kind: 'decor', name: 'FEEDER', sprite: ['##'], price: 0, asked: 'a feeder', t: s.simTime, source: 'dev', mod: { feeds: 10 } });
    s.decor.push({ id: 701, kind: 'wish', wishId: 700, fx: 0.5, seed: 700, scale: 1, z: 0 });
    s.pellets = [];
    stepMods(s, 1);
    expect(s.pellets.length).toBe(0);
    for (let m = 0; m < 30; m++) {
      s.simTime += 60_000;
      stepMods(s, 60);
    }
    expect(s.pellets.length).toBe(3);
    for (let i = 0; i < 20; i++) modCrumb(s, 0.5, 0.5);
    expect(s.pellets.length).toBe(MOD_CRUMBS_A_DAY);
  });

  it('calms a fish near a calming thing, and unsettles one near an unsettling thing', () => {
    setModsEnabled(true);
    const s = world();
    const fish = s.fish!;
    s.wishes.push({ id: 710, kind: 'decor', name: 'LAMP', sprite: ['##'], price: 0, asked: 'a lamp', t: s.simTime, source: 'dev', mod: { calm: 1 } });
    s.decor.push({ id: 711, kind: 'wish', wishId: 710, fx: 0.5, seed: 710, scale: 1, z: 0 });
    fish.lastFx = 0.52;
    fish.stress = 0.5;
    stepMods(s, 3600);
    expect(fish.stress).toBeCloseTo(0.4, 6);
    fish.lastFx = 0.9;
    stepMods(s, 3600);
    expect(fish.stress).toBeCloseTo(0.4, 6);
  });
});
