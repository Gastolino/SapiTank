import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { advance, createWorld, killFish, newId, recordGame } from '../src/world/world';
import { channelSum } from '../src/world/biology';
import { ABILITY_HALF_LIFE_DAYS } from '../src/world/abilities';
import { migrate } from '../src/world/save';
import {
  ENDS,
  FRESH_LESSONS,
  KNOWS,
  LESSON_GAIN,
  OVERTRAIN_STRESS,
  PLAYABLE,
  REWARD_WINDOW_S,
  ROLES,
  TAUGHT_LIMIT,
  TOYS,
  TREATS_PER_LESSON,
  cleanGameName,
  criterionOf,
  endLesson,
  forgetTaughtGame,
  learnRate,
  lessonLines,
  makeTaughtGame,
  nameFromWords,
  noteLessonEvent,
  playable,
  recordTaughtGame,
  rewardLesson,
  skillStage,
  stageWords,
  startLesson,
  tickLesson,
  validParts,
} from '../src/world/teach';
import type { Lesson } from '../src/world/teach';
import type { GameParts, TaughtGame, WorldState } from '../src/world/types';
import { buildReport } from '../src/dev/report';

const START = Date.UTC(2026, 0, 1, 10);

const hatched = (seed = 12): WorldState => {
  const s = createWorld(seed, START, 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.fish!.name = 'Pip';
  // A hungry-enough fish that wants its treats, and an even temperament, unless a test says otherwise.
  s.fish!.stomach = 0;
  Object.assign(s.fish!.traits, { boldness: 0.5, curiosity: 0.5, playfulness: 0.5 });
  s.fish!.bond = 0.5;
  s.fish!.stress = 0;
  s.fish!.acuteStress = 0;
  return s;
};

const BALL: GameParts = { toy: 'ball', role: 'pass', end: 'time30' };

const made = (s: WorldState, parts: GameParts = BALL, name = 'PASS IT'): TaughtGame => {
  const r = makeTaughtGame(s, parts, name, 'parts');
  if (!r.ok) throw new Error(r.text);
  return r.game;
};

const lessonFor = (s: WorldState, g: TaughtGame): Lesson => {
  const r = startLesson(s, g.id);
  if (!r.ok) throw new Error(r.text);
  return r.lesson;
};

/** The fish does something at a level, and the owner rewards it after `delay` seconds. */
const doAndReward = (s: WorldState, l: Lesson, level: 0 | 1 | 2, delay = 0.6) => {
  noteLessonEvent(l, level);
  tickLesson(l, delay);
  const r = rewardLesson(s, l, 0.5, 0.5);
  tickLesson(l, 3);
  return r;
};

describe('a game is made of parts', () => {
  it('accepts every toy with each of its roles and every end, and nothing else', () => {
    const s = hatched();
    let n = 0;
    for (const toy of TOYS)
      for (const role of ROLES[toy])
        for (const end of ENDS) {
          expect(validParts({ toy, role, end }, s)).toEqual({ toy, role, end });
          n++;
        }
    expect(n).toBe(28);
    expect(validParts({ toy: 'kite', role: 'pass', end: 'time30' }, s)).toBeNull();
    // A role belongs to its toy: the hoop cannot be passed, the ball cannot be rung.
    expect(validParts({ toy: 'hoop', role: 'pass', end: 'time30' }, s)).toBeNull();
    expect(validParts({ toy: 'ball', role: 'ring', end: 'time30' }, s)).toBeNull();
    expect(validParts({ toy: 'ball', role: 'pass', end: 'time45' }, s)).toBeNull();
    expect(validParts({ toy: 'ball', role: 'pass' }, s)).toBeNull();
    expect(validParts(null, s)).toBeNull();
    expect(validParts(['ball', 'pass', 'time30'], s)).toBeNull();
  });

  it('takes a look only from a wished game thing the fish has', () => {
    const s = hatched();
    const id = newId(s);
    s.wishes.push({ id, kind: 'game', name: 'BEACH BALL', sprite: ['.###.', '#####', '.###.'], price: 0, asked: 'a beach ball', t: s.simTime, source: 'dev' });
    const food = newId(s);
    s.wishes.push({ id: food, kind: 'food', name: 'HOT DOG', sprite: ['.###.', '#####', '.###.'], price: 0, asked: 'a hot dog', t: s.simTime, source: 'dev' });
    expect(validParts({ ...BALL, look: id }, s)).toEqual({ ...BALL, look: id });
    expect(validParts({ ...BALL, look: food }, s)).toBeNull();
    expect(validParts({ ...BALL, look: 9999 }, s)).toBeNull();
    expect(validParts({ ...BALL, look: 'BEACH BALL' }, s)).toBeNull();
  });

  it('keeps a name in capitals the pixel font draws, short, and cut at a space', () => {
    expect(cleanGameName('pass it!')).toBe('PASS IT!');
    expect(cleanGameName('Nori’s  hoop—go')).toBe("NORI'S HOOP-GO");
    expect(cleanGameName('the great big ball game')).toBe('THE GREAT BIG');
    expect(cleanGameName('supercalifragilistic')).toBe('SUPERCALIFRAGI');
    expect(cleanGameName('🐟🐟')).toBeNull();
    expect(cleanGameName('  ')).toBeNull();
    expect(cleanGameName(42)).toBeNull();
    for (const n of ['PASS IT', 'THE GREAT BIG', 'DING']) expect(n.length).toBeLessThanOrEqual(14);
  });

  it('names a described game from the owner’s own words', () => {
    expect(nameFromWords("Let's play a game where we pass the ball", 'ball')).toBe('PASS THE BALL');
    expect(nameFromWords('teach Nori to ring the bell', 'bell')).toBe('RING THE BELL');
    expect(nameFromWords('soccer', 'ball')).toBe('SOCCER');
    expect(nameFromWords('🐟', 'hoop')).toBe('HOOP GAME');
  });

  it('keeps a few games at most, each once, and forgets one on request', () => {
    const s = hatched();
    const combos: GameParts[] = [];
    for (const toy of TOYS) for (const role of ROLES[toy]) combos.push({ toy, role, end: 'time30' });
    for (let i = 0; i < TAUGHT_LIMIT; i++) expect(makeTaughtGame(s, combos[i], `GAME ${i}`, 'parts').ok).toBe(true);
    expect(makeTaughtGame(s, combos[6], 'ONE MORE', 'parts')).toEqual({ ok: false, text: `A FISH KEEPS ${TAUGHT_LIMIT} GAMES. FORGET ONE FIRST.` });
    forgetTaughtGame(s, s.taught[0].id);
    expect(makeTaughtGame(s, combos[1], 'AGAIN', 'parts').ok).toBe(false);
    expect(makeTaughtGame(s, combos[6], 'GAME 1', 'parts').ok).toBe(false);
    expect(makeTaughtGame(s, { toy: 'hoop', role: 'pass', end: 'time30' } as unknown as GameParts, 'BAD', 'parts').ok).toBe(false);
    expect(makeTaughtGame(s, combos[6], '!!', 'parts').ok).toBe(false);
    expect(makeTaughtGame(s, combos[6], 'NEW ONE', 'parts').ok).toBe(true);
    expect(s.taught).toHaveLength(TAUGHT_LIMIT);
    expect(s.taught.every((g) => g.skill === 0 && g.lessons === 0)).toBe(true);
  });
});

describe('saves', () => {
  it('from before taught games load with none, and keep games and their skill once they have them', () => {
    const FIX = JSON.parse(readFileSync(new URL('./fixtures/saves-f4fddf8.json', import.meta.url), 'utf8')) as Record<string, WorldState>;
    const old = JSON.parse(JSON.stringify(FIX.juvenile)) as WorldState;
    expect((old as unknown as Record<string, unknown>).taught).toBeUndefined();
    const m = migrate(old);
    expect(m.taught).toEqual([]);
    expect(m.teachLog).toEqual([]);
    const g = made(m);
    g.skill = 0.42;
    g.lessons = 3;
    const again = migrate(JSON.parse(JSON.stringify(m)) as WorldState);
    expect(again.taught).toEqual(m.taught);
    // A broken game is dropped; a broken skill starts again from nothing; a skill out of range is clamped.
    const bad = JSON.parse(JSON.stringify(m)) as WorldState;
    bad.taught.push({ ...g, id: 999, name: 'ODD', parts: { toy: 'hoop', role: 'pass', end: 'time30' } as unknown as GameParts });
    bad.taught.push({ ...g, id: 998, name: '', parts: { toy: 'bell', role: 'ring', end: 'time60' } });
    bad.taught[0].skill = Number.NaN;
    const fixed = migrate(bad);
    expect(fixed.taught.map((x) => x.name)).toEqual(['PASS IT']);
    expect(fixed.taught[0].skill).toBe(0);
    // A look whose wished thing is gone falls back to the toy's own look.
    const looked = JSON.parse(JSON.stringify(m)) as WorldState;
    looked.taught[0].parts.look = 12345;
    expect(migrate(looked).taught[0].parts.look).toBeUndefined();
  });
});

describe('shaping', () => {
  it('a treat right after the fish does what earns one raises its skill; a treat at random does not', () => {
    const s = hatched();
    const g = made(s);
    const l = lessonFor(s, g);
    const r = doAndReward(s, l, 0);
    expect(r).toMatchObject({ ok: true, good: true });
    const after = g.skill;
    expect(after).toBeGreaterThan(0);
    expect(after).toBeLessThan(LESSON_GAIN * 2);
    // Nothing happened just before: the treat teaches nothing and the fish is muddled for a while.
    tickLesson(l, 5);
    const random = rewardLesson(s, l, 0.5, 0.5);
    expect(random).toMatchObject({ ok: true, good: false });
    expect(g.skill).toBe(after);
    expect(l.muddle).toBeGreaterThan(0);
    // The muddle takes from the next treat, and it is not a loss of skill.
    const muddled = hatched();
    const mg = made(muddled);
    const ml = lessonFor(muddled, mg);
    const clear = hatched();
    const cg = made(clear);
    const cl = lessonFor(clear, cg);
    tickLesson(ml, 1);
    rewardLesson(muddled, ml, 0.5, 0.5);
    doAndReward(muddled, ml, 0);
    doAndReward(clear, cl, 0);
    expect(mg.skill).toBeLessThan(cg.skill);
    expect(mg.skill).toBeGreaterThan(0);
    // The muddle clears over a couple of minutes of lesson.
    tickLesson(ml, 300);
    expect(ml.muddle).toBeLessThan(0.01);
  });

  it(`counts only a treat within ${REWARD_WINDOW_S} seconds of what earned it, and each thing only once`, () => {
    const s = hatched();
    const g = made(s);
    const l = lessonFor(s, g);
    expect(doAndReward(s, l, 0, REWARD_WINDOW_S + 0.4)).toMatchObject({ good: false });
    expect(g.skill).toBe(0);
    noteLessonEvent(l, 0);
    tickLesson(l, 0.3);
    expect(rewardLesson(s, l, 0.5, 0.5)).toMatchObject({ good: true });
    tickLesson(l, 0.3);
    // The same approach does not earn a second treat.
    expect(rewardLesson(s, l, 0.5, 0.5)).toMatchObject({ good: false });
  });

  it('raises what earns a treat as the fish learns: coming to the toy, then nosing it, then the task', () => {
    expect(criterionOf(0)).toBe(0);
    expect(criterionOf(0.14)).toBe(0);
    expect(criterionOf(0.15)).toBe(1);
    expect(criterionOf(0.39)).toBe(1);
    expect(criterionOf(PLAYABLE)).toBe(2);
    const at = (skill: number, level: 0 | 1 | 2) => {
      const s = hatched();
      const g = made(s);
      g.skill = skill;
      const l = lessonFor(s, g);
      doAndReward(s, l, level);
      return g.skill > skill;
    };
    expect(at(0, 0)).toBe(true);
    // Curious about the game, a fish is no longer rewarded for only coming to the toy.
    expect(at(0.2, 0)).toBe(false);
    expect(at(0.2, 1)).toBe(true);
    expect(at(0.2, 2)).toBe(true);
    // From GETTING IT only the task counts.
    expect(at(0.5, 1)).toBe(false);
    expect(at(0.5, 2)).toBe(true);
  });

  it('learns with diminishing returns, over days of lessons, from ignoring the toy to knowing the game', () => {
    const s = hatched();
    const g = made(s);
    const seen: number[] = [];
    let lessons = 0;
    for (let day = 0; day < 10 && g.skill < KNOWS; day++) {
      for (let k = 0; k < FRESH_LESSONS && g.skill < KNOWS; k++) {
        const l = lessonFor(s, g);
        // The owner gives six of the eight treats at the right moment, for what earns a treat now.
        for (let i = 0; i < 6; i++) doAndReward(s, l, criterionOf(g.skill));
        endLesson(s, l);
        lessons++;
        seen.push(skillStage(g.skill));
        s.fish!.stomach = 0;
      }
      advance(s, 86_400, { ownerPresent: false });
      s.fish!.stomach = 0;
    }
    expect(g.skill).toBeGreaterThanOrEqual(KNOWS);
    // Days, not one sitting: more than a day of full lessons, fewer than ten days.
    expect(lessons).toBeGreaterThan(FRESH_LESSONS * 1.5);
    expect(lessons).toBeLessThan(FRESH_LESSONS * 6);
    // It passes through every stage on the way.
    for (const st of [1, 2, 3]) expect(seen).toContain(st);
    // The last steps add less than the first.
    const fresh = hatched();
    const f = made(fresh);
    const lf = lessonFor(fresh, f);
    doAndReward(fresh, lf, 0);
    const first = f.skill;
    f.skill = 0.8;
    doAndReward(fresh, lf, 2);
    expect(f.skill - 0.8).toBeCloseTo(first * 0.2, 2);
  });

  it('tells the owner when the fish knows the game, once', () => {
    const s = hatched();
    const g = made(s);
    g.skill = KNOWS - 0.001;
    g.told = 2;
    const l = lessonFor(s, g);
    doAndReward(s, l, 2);
    expect(s.events.map((e) => e.text)).toContain('PIP KNOWS THE GAME PASS IT.');
    doAndReward(s, l, 2);
    expect(s.events.filter((e) => e.text === 'PIP KNOWS THE GAME PASS IT.')).toHaveLength(1);
  });
});

describe('lessons', () => {
  it('count for the TEACHING channel, three a day; more stress the fish and teach half as much', () => {
    const s = hatched();
    const g = made(s);
    const gains: number[] = [];
    for (let i = 0; i < FRESH_LESSONS + 1; i++) {
      g.skill = 0;
      const stress = s.fish!.acuteStress;
      const before = channelSum(s.ledger, 'teach');
      const l = lessonFor(s, g);
      expect(l.fresh).toBe(i < FRESH_LESSONS);
      doAndReward(s, l, 0);
      gains.push(g.skill);
      const sum = endLesson(s, l);
      expect(sum.counted).toBe(true);
      if (i < FRESH_LESSONS) {
        expect(channelSum(s.ledger, 'teach')).toBeCloseTo(before + 1, 6);
        expect(s.fish!.acuteStress).toBeCloseTo(stress, 6);
      } else {
        expect(sum.over).toBe(true);
        expect(channelSum(s.ledger, 'teach')).toBeCloseTo(before, 6);
        expect(s.fish!.acuteStress).toBeCloseTo(stress + OVERTRAIN_STRESS, 6);
        expect(lessonLines(s, sum).join(' ')).toContain('ONE LESSON TOO MANY');
      }
      s.fish!.stomach = 0;
    }
    expect(gains[1]).toBeCloseTo(gains[0], 6);
    expect(gains[FRESH_LESSONS]).toBeCloseTo(gains[0] / 2, 6);
    expect(s.ledger.lessonsToday).toBe(FRESH_LESSONS + 1);
    expect(g.lessons).toBe(FRESH_LESSONS + 1);
    // A new day starts the count again.
    advance(s, 86_400, { ownerPresent: false });
    expect(s.ledger.lessonsToday).toBe(0);
  });

  it('do not count when cut short with no treat', () => {
    const s = hatched();
    const g = made(s);
    const l = lessonFor(s, g);
    tickLesson(l, 5);
    const sum = endLesson(s, l);
    expect(sum.counted).toBe(false);
    expect(s.ledger.lessonsToday ?? 0).toBe(0);
    expect(channelSum(s.ledger, 'teach')).toBe(0);
  });

  it(`give ${TREATS_PER_LESSON} treats at most, each a tiny food item that rots if the fish leaves it`, () => {
    const s = hatched();
    const g = made(s);
    const l = lessonFor(s, g);
    const pellets = s.pellets.length;
    const dropped = s.ledger.foodDropped;
    for (let i = 0; i < TREATS_PER_LESSON; i++) expect(rewardLesson(s, l, 0.5, 0.5).ok).toBe(true);
    expect(rewardLesson(s, l, 0.5, 0.5)).toEqual({ ok: false, text: 'NO TREATS LEFT IN THIS LESSON.' });
    expect(s.pellets.length).toBe(pellets + TREATS_PER_LESSON);
    const treats = s.ledger.foodDropped - dropped;
    // A whole lesson of treats is well under half a meal.
    expect(treats).toBeLessThan(0.4 * 2 * (s.fish!.needRolling || 1));
    // Left on the gravel, treats rot into the water like any food.
    const detritus = s.water.detritus;
    s.fish!.stomach = 99;
    advance(s, 3600, { ownerPresent: false });
    expect(s.pellets.length).toBe(pellets);
    expect(s.ledger.foodRotted).toBeGreaterThan(0);
    expect(s.water.detritus + 0).toBeGreaterThan(0);
    expect(detritus).toBeGreaterThanOrEqual(0);
  });

  it('teach a fish too full to want its treat half as much', () => {
    const hungry = hatched();
    const hg = made(hungry);
    doAndReward(hungry, lessonFor(hungry, hg), 0);
    const full = hatched();
    full.fish!.stomach = 99;
    const fg = made(full);
    doAndReward(full, lessonFor(full, fg), 0);
    expect(fg.skill).toBeCloseTo(hg.skill / 2, 6);
  });
});

describe('fading and playing', () => {
  it('fades by half in three weeks without practice, while the owner is away', () => {
    const s = hatched();
    s.debug.autoCare = { feed: true, waterChangeEveryDays: 3 };
    const g = made(s);
    g.skill = 0.8;
    advance(s, 3 * 86_400, { ownerPresent: false });
    expect(g.skill).toBeGreaterThan(0.8 * 0.9);
    advance(s, (ABILITY_HALF_LIFE_DAYS - 3) * 86_400, { ownerPresent: false });
    expect(s.fish!.alive).toBe(true);
    expect(g.skill).toBeCloseTo(0.4, 3);
  });

  it('shows on the PLAY page from GETTING IT, in words', () => {
    const s = hatched();
    const g = made(s);
    for (const [skill, words, ok] of [
      [0, 'NEW TO IT', false],
      [0.2, 'CURIOUS ABOUT IT', false],
      [0.39, 'CURIOUS ABOUT IT', false],
      [0.4, 'GETTING IT', true],
      [0.74, 'GETTING IT', true],
      [0.75, 'KNOWS IT', true],
    ] as const) {
      g.skill = skill;
      expect(stageWords(skill)).toBe(words);
      expect(playable(g)).toBe(ok);
    }
  });

  it('practises the game at half a lesson, counts as play, earns pearls and trains speed a little', () => {
    const s = hatched();
    const g = made(s);
    g.skill = 0.5;
    const pearls = s.pearls;
    const got = recordTaughtGame(s, g.id, { fishPoints: 4, ownerPoints: 0, seconds: 30 });
    expect(got).toBe(4);
    expect(s.pearls).toBe(pearls + 4);
    expect(channelSum(s.ledger, 'play')).toBe(1);
    expect(s.ledger.gamesToday).toBe(1);
    expect(g.skill).toBeGreaterThan(0.5);
    // About half of what a lesson of six good treats would add.
    const lesson = 1 - Math.pow(1 - LESSON_GAIN * learnRate(s.fish!, g.parts), 6);
    expect((g.skill - 0.5) / 0.5).toBeGreaterThan(lesson * 0.35);
    expect((g.skill - 0.5) / 0.5).toBeLessThan(lesson * 0.65);
    // Speed and agility gain a little, less than from a good Bubble Tap game.
    const taughtSpeed = s.fish!.abilities.speed;
    expect(taughtSpeed).toBeGreaterThan(0);
    const bubble = hatched();
    recordGame(bubble, 40, 0);
    expect(taughtSpeed).toBeLessThan(bubble.fish!.abilities.speed);
  });

  it('starts every game anew for a fish that hatches from the egg', () => {
    const s = hatched();
    const g = made(s);
    g.skill = 0.9;
    g.told = 3;
    const born = s.fish!.bornAt;
    killFish(s, true);
    // The body dissolves and leaves an egg, which hatches minutes later.
    advance(s, 30 * 60, { ownerPresent: false });
    expect(s.fish?.alive).toBe(true);
    expect(s.fish!.bornAt).not.toBe(born);
    expect(s.taught).toHaveLength(1);
    expect(s.taught[0].skill).toBe(0);
    expect(s.taught[0].told).toBe(0);
  });
});

describe('what the fish is like changes how fast it learns', () => {
  const rate = (traits: Partial<Record<'playfulness' | 'curiosity' | 'boldness', number>>, parts: GameParts, bond = 0.5) => {
    const s = hatched();
    Object.assign(s.fish!.traits, traits);
    s.fish!.bond = bond;
    return learnRate(s.fish!, parts);
  };
  it('playfulness helps ball games, curiosity the hoop and the bell, boldness where you move the toy at it, bond everything', () => {
    const ball: GameParts = { toy: 'ball', role: 'place-goal', end: 'time30' };
    const hoop: GameParts = { toy: 'hoop', role: 'still', end: 'time30' };
    const bell: GameParts = { toy: 'bell', role: 'ring', end: 'time30' };
    expect(rate({ playfulness: 0.9 }, ball)).toBeGreaterThan(rate({ playfulness: 0.1 }, ball));
    expect(rate({ playfulness: 0.9 }, hoop)).toBeCloseTo(rate({ playfulness: 0.1 }, hoop), 6);
    expect(rate({ curiosity: 0.9 }, hoop)).toBeGreaterThan(rate({ curiosity: 0.1 }, hoop));
    expect(rate({ curiosity: 0.9 }, bell)).toBeGreaterThan(rate({ curiosity: 0.1 }, bell));
    // A shy fish is slower where the owner moves the toy at it, and no slower where the toy stays.
    expect(rate({ boldness: 0.9 }, { ...ball, role: 'pass' })).toBeGreaterThan(rate({ boldness: 0.1 }, { ...ball, role: 'pass' }));
    expect(rate({ boldness: 0.9 }, { ...hoop, role: 'move' })).toBeGreaterThan(rate({ boldness: 0.1 }, { ...hoop, role: 'move' }));
    expect(rate({ boldness: 0.9 }, hoop)).toBeCloseTo(rate({ boldness: 0.1 }, hoop), 6);
    for (const p of [ball, hoop, bell]) expect(rate({}, p, 0.9)).toBeGreaterThan(rate({}, p, 0.1));
  });

  it('a fry learns fastest and a behemoth slowest, and a stressed fish slower', () => {
    const s = hatched();
    const at = (stage: 'fry' | 'juvenile' | 'adult' | 'behemoth') => {
      s.fish!.stage = stage;
      return learnRate(s.fish!, BALL);
    };
    expect(at('fry')).toBeGreaterThan(at('juvenile'));
    expect(at('juvenile')).toBeGreaterThan(at('adult'));
    expect(at('adult')).toBeGreaterThan(at('behemoth'));
    const calm = learnRate(s.fish!, BALL);
    s.fish!.acuteStress = 0.8;
    expect(learnRate(s.fish!, BALL)).toBeLessThan(calm);
  });

  it('shows in lessons: a playful fish learns a ball game in fewer lessons than a staid one', () => {
    const lessonsTo = (playfulness: number) => {
      const s = hatched();
      s.fish!.traits.playfulness = playfulness;
      const g = made(s);
      let n = 0;
      while (g.skill < PLAYABLE && n < 50) {
        const l = lessonFor(s, g);
        for (let i = 0; i < 6; i++) doAndReward(s, l, criterionOf(g.skill));
        endLesson(s, l);
        s.ledger.lessonsToday = 0;
        s.fish!.stomach = 0;
        n++;
      }
      return n;
    };
    expect(lessonsTo(0.95)).toBeLessThan(lessonsTo(0.05));
  });
});

describe('the developer report', () => {
  it('shows testers a TEACHING section with the numbers the owner never sees', () => {
    const s = hatched();
    const g = made(s);
    g.skill = 0.42;
    const l = lessonFor(s, g);
    doAndReward(s, l, 2);
    endLesson(s, l);
    const r = buildReport({ world: s, brain: null, body: null, telemetry: null, flags: [], build: 't', realNow: START, speed: 1, fps: 60, windowSec: 600 });
    const sec = r.sections.find((x) => x.id === 'teaching')!;
    expect(sec.title).toBe('TEACHING');
    const line = sec.lines.find((x) => x.label === 'PASS IT')!;
    expect(line.value).toBe(`${g.skill.toFixed(2)} GETTING IT`);
    expect(line.note).toContain('1 LESSONS');
    expect(line.note).toContain('IN A WEEK');
    expect(sec.lines.find((x) => x.label === 'LESSONS TODAY')!.value).toBe('1 OF 3');
    // The growth section counts lessons on the TEACHING channel.
    expect(r.sections.find((x) => x.id === 'growth')!.lines.some((x) => x.label === 'TEACHING' && (x.note ?? '').includes('1 LESSONS IN 24H'))).toBe(true);
  });
});
