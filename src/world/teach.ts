/**
 * Games the owner teaches the fish. A game is made of parts from short fixed
 * lists: a toy (ball and goal, hoop, or bell), what the owner does, and how it
 * ends, with a name in the owner's own words. The owner can always pick the
 * parts from menus; when the fish has a mind, the owner may describe the game
 * in words instead, and the mind turns the words into parts from the same
 * lists (src/mind/teach.ts). Code validates every combination, and nothing
 * invalid is stored.
 *
 * The fish learns by treats in short lessons, as real fish are trained: the
 * owner taps REWARD when the fish does the right thing or comes close, and a
 * treat within about two seconds of it teaches. What earns a treat rises with
 * skill (shaping): coming to the toy at first, then nosing it, then the task
 * itself. A treat at random teaches nothing and muddles the fish for a while.
 * Skill fades by half in about three weeks without practice, as speed and
 * agility do. The owner sees skill only as words, in four stages; the
 * developer report shows the numbers to testers.
 *
 * Everything here is pure world code: no DOM and no random numbers, so it is
 * tested directly and a server can run it later.
 */
import { clamp01 } from '../util/math';
import { practiseFromGame } from './abilities';
import type { Stage } from './constants';
import type { FishState, GameEnd, GameParts, TaughtGame, TeachRecord, TeachRole, ToyKind, WishItem, WorldState } from './types';
import { addToChannel, dropTreat, effectiveStress, emit, grantPearls, logCare, newId, settleWant, wantsFood } from './world';

// ------------------------------------------------------------ the parts

export const TOYS: readonly ToyKind[] = ['ball', 'hoop', 'bell'];
/** What the owner may do with each toy. Every combination of a toy and one of its roles is playable. */
export const ROLES: Record<ToyKind, readonly TeachRole[]> = {
  ball: ['place-goal', 'defend', 'pass'],
  hoop: ['move', 'still'],
  bell: ['ring', 'move'],
};
export const ENDS: readonly GameEnd[] = ['time30', 'time60', 'points5', 'points10'];
/** The most games a fish keeps; the owner forgets one to make another. */
export const TAUGHT_LIMIT = 6;
/** The longest name, in characters of the pixel font. */
export const NAME_MAX = 14;

/** The toys in words, for the menus and for the mind. */
export const TOY_WORDS: Record<ToyKind, { title: string; does: string }> = {
  ball: { title: 'BALL AND GOAL', does: 'THE FISH PUSHES THE BALL INTO THE GOAL.' },
  hoop: { title: 'HOOP', does: 'THE FISH SWIMS THROUGH THE HOOP.' },
  bell: { title: 'BELL', does: 'THE FISH TOUCHES THE BELL WHEN IT RINGS.' },
};

/** What the owner does, in words, by toy and role. */
export const ROLE_WORDS: Record<ToyKind, Partial<Record<TeachRole, { title: string; does: string }>>> = {
  ball: {
    'place-goal': { title: 'YOU MOVE THE GOAL', does: 'AFTER EACH GOAL, TAP THE GRAVEL TO PUT THE GOAL SOMEWHERE NEW.' },
    defend: { title: 'YOU DEFEND THE GOAL', does: 'TAP THE BALL AWAY FROM THE GOAL. THE FISH SCORES AGAINST YOU.' },
    pass: { title: 'YOU PASS THE BALL', does: 'TAP THE BALL TO SEND IT TO THE FISH. YOU SCORE TOGETHER.' },
  },
  hoop: {
    move: { title: 'YOU MOVE THE HOOP', does: 'TAP OR DRAG TO PUT THE HOOP SOMEWHERE NEW.' },
    still: { title: 'THE HOOP STAYS PUT', does: 'THE FISH SWIMS LAPS THROUGH IT.' },
  },
  bell: {
    ring: { title: 'YOU RING THE BELL', does: 'TAP THE BELL. THE FISH MUST TOUCH IT WITHIN A FEW SECONDS.' },
    move: { title: 'YOU MOVE THE BELL', does: 'TAP THE WATER TO HANG THE BELL THERE. IT RINGS WHEN IT ARRIVES.' },
  },
};

export const END_WORDS: Record<GameEnd, string> = {
  time30: 'AFTER 30 SECONDS',
  time60: 'AFTER A MINUTE',
  points5: 'AT 5 POINTS',
  points10: 'AT 10 POINTS',
};

/** How long a game lasts, and the points that end it early; a game to points still ends after POINTS_CAP_S. */
export const POINTS_CAP_S = 90;
export const endOf = (end: GameEnd): { seconds: number; points: number | null } =>
  end === 'time30' ? { seconds: 30, points: null } : end === 'time60' ? { seconds: 60, points: null } : { seconds: POINTS_CAP_S, points: end === 'points5' ? 5 : 10 };

/** A name the owner might keep, for each toy and role. */
export const SUGGESTED_NAME: Record<string, string> = {
  'ball/place-goal': 'GOAL',
  'ball/defend': 'KEEPER',
  'ball/pass': 'PASS IT',
  'hoop/move': 'HOOP CHASE',
  'hoop/still': 'HOOP LAPS',
  'bell/ring': 'DING',
  'bell/move': 'FIND THE BELL',
};

/** The parts as compared: the toy and what the owner does, which make the game what it is. */
export const partsKey = (p: { toy: ToyKind; role: TeachRole }): string => `${p.toy}/${p.role}`;

const isToy = (v: unknown): v is ToyKind => TOYS.includes(v as ToyKind);

/**
 * Parts as code accepts them, or null: a toy from the list, one of that toy's roles, an end from
 * the list, and a look only where it names a wished game thing the fish has.
 */
export const validParts = (raw: unknown, s: WorldState): GameParts | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (!isToy(o.toy)) return null;
  const toy = o.toy;
  const role = ROLES[toy].find((r) => r === o.role);
  const end = ENDS.find((e) => e === o.end);
  if (!role || !end) return null;
  if (o.look === undefined || o.look === null) return { toy, role, end };
  if (typeof o.look !== 'number' || !s.wishes.some((w) => w.id === o.look && w.kind === 'game')) return null;
  return { toy, role, end, look: o.look };
};

/** Letters the pixel font draws in a name. */
const NAME_CHARS = /[^A-Z0-9 !?&'.-]/g;

/**
 * A game's name as the owner may keep it: capitals the pixel font can draw, at most NAME_MAX
 * characters, cut at a space where it can be; null when nothing readable is left.
 */
export const cleanGameName = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  let t = raw
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, '-')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(NAME_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length > NAME_MAX) {
    const cut = t.slice(0, NAME_MAX + 1).lastIndexOf(' ');
    t = (cut >= 4 ? t.slice(0, cut) : t.slice(0, NAME_MAX)).trim();
  }
  return /[A-Z0-9]/.test(t) && t.length >= 2 ? t : null;
};

/** Words in front of a description that say nothing about the game. */
const LEAD =
  /^(?:(?:please|pls|ok|okay|so|lets|let's|let us|can we|could we|we could|i want to|i'd like to|i would like to|i wanna|how about|what about)\s+)*(?:(?:teach|show)\s+(?:it|him|her|them|my fish|the fish|[a-z]+)\s+(?:to\s+|how\s+to\s+)?)?(?:(?:play|do)\s+)?(?:a\s+game\s+(?:of|called|named|where|in\s+which|that)?\s*|a\s+game\s*)?/;

/** Who does it, in front of what is done: "we pass the ball" is PASS THE BALL. */
const SUBJECT = /^(?:we|i|you|it|they|he|she)\s+(?:will\s+|can\s+|could\s+|should\s+)?/;

/**
 * A name for a game the owner described, made by code from the owner's own words, never from
 * the mind: the description without the words in front that only ask, or say who does it, cut to
 * NAME_MAX at a space. "Let's play a game where we pass the ball" names PASS THE BALL.
 */
export const nameFromWords = (words: string, toy: ToyKind): string => {
  const plain = words
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const rest = plain.replace(LEAD, '').replace(SUBJECT, '').trim();
  return cleanGameName(rest) ?? cleanGameName(plain) ?? `${TOY_WORDS[toy].title.split(' ')[0]} GAME`;
};

// ------------------------------------------------------------ stages of skill

/** Where each stage of skill begins, and how the owner hears of it. */
export const SKILL_STAGES = [
  { at: 0, words: 'NEW TO IT' },
  { at: 0.15, words: 'CURIOUS ABOUT IT' },
  { at: 0.4, words: 'GETTING IT' },
  { at: 0.75, words: 'KNOWS IT' },
] as const;
/** A game shows on the PLAY page from GETTING IT, and the fish plays it on purpose at KNOWS IT. */
export const PLAYABLE = SKILL_STAGES[2].at;
export const KNOWS = SKILL_STAGES[3].at;

export const skillStage = (skill: number): number => {
  let i = 0;
  for (let k = 0; k < SKILL_STAGES.length; k++) if (skill >= SKILL_STAGES[k].at) i = k;
  return i;
};
export const stageWords = (skill: number): string => SKILL_STAGES[skillStage(skill)].words;
/** The stage as a sentence about the fish: NORI IS CURIOUS ABOUT IT. */
export const stageSentence = (fishName: string, skill: number): string => {
  const w = stageWords(skill);
  return w === 'KNOWS IT' ? `${fishName} KNOWS IT.` : `${fishName} IS ${w}.`;
};
/** The stage as a sentence about the fish and a game: NORI IS CURIOUS ABOUT THE GAME PASS IT. */
export const stageAbout = (fishName: string, stage: number, gameName: string, now = false): string =>
  `${fishName} ${(now ? ['IS NEW TO', 'IS NOW CURIOUS ABOUT', 'IS NOW GETTING', 'NOW KNOWS'] : ['IS NEW TO', 'IS CURIOUS ABOUT', 'IS GETTING', 'KNOWS'])[Math.max(0, Math.min(3, stage))]} THE GAME ${gameName}.`;
export const playable = (g: TaughtGame): boolean => g.skill >= PLAYABLE;

// ------------------------------------------------------------ learning

/** What earns a treat: coming to the toy (0), nosing it (1), or doing the task (2). */
export type TeachLevel = 0 | 1 | 2;
export const LEVEL_WORDS = ['COMING TO THE TOY', 'NOSING THE TOY', 'DOING THE TASK'] as const;

const TOY_NOUN: Record<ToyKind, string> = { ball: 'THE BALL', hoop: 'THE HOOP', bell: 'THE BELL' };

/**
 * What to reward now, in words, for the lesson's banner: it follows what earns a treat at the
 * fish's stage, so the owner shapes the game as a trainer would, without seeing a number.
 */
export const rewardHint = (parts: GameParts, skill: number, fishName: string): string => {
  const c = criterionOf(skill);
  if (c === 0) return `REWARD ${fishName} WHEN IT COMES TO ${TOY_NOUN[parts.toy]}.`;
  if (c === 1) return `REWARD ${fishName} WHEN IT NOSES ${TOY_NOUN[parts.toy]}.`;
  if (parts.toy === 'ball') return `REWARD ${fishName} WHEN IT PUSHES THE BALL TOWARD THE GOAL.`;
  if (parts.toy === 'hoop') return `REWARD ${fishName} WHEN IT SWIMS THROUGH THE HOOP THE WAY THE FLAG POINTS.`;
  return parts.role === 'ring' ? `RING THE BELL, AND REWARD ${fishName} WHEN IT TOUCHES IT IN TIME.` : `MOVE THE BELL, AND REWARD ${fishName} WHEN IT TOUCHES IT IN TIME.`;
};

/** What the owner does in the game, in words. */
export const roleHint = (parts: GameParts): string => ROLE_WORDS[parts.toy][parts.role]?.does ?? '';

/**
 * Shaping: what earns a treat rises with skill. New to a game, coming to the toy is enough;
 * curious about it, the fish must nose it; from GETTING IT, only the task itself counts.
 */
export const criterionOf = (skill: number): TeachLevel => (skill < SKILL_STAGES[1].at ? 0 : skill < SKILL_STAGES[2].at ? 1 : 2);

/** A treat teaches only within this many seconds after what earned it. */
export const REWARD_WINDOW_S = 2;
/** The most treats in one lesson, so lessons cannot overfeed. */
export const TREATS_PER_LESSON = 8;
/** A lesson ends by itself after this long. */
export const LESSON_SECONDS = 90;
/** A lesson shorter than this, with no treat given, does not count. */
export const LESSON_COUNTS_AFTER_S = 15;
/** Lessons a day that count fully; past them a lesson stresses the fish and teaches half as much. */
export const FRESH_LESSONS = 3;
/** What a well-timed treat adds, before the fish's rate and the diminishing return (gain x (1 - skill)). */
export const LESSON_GAIN = 0.03;
/** What a finished game adds, before the rate and the diminishing return: about half a good lesson. */
export const PLAY_GAIN = 0.08;
/** Acute stress from each lesson past the third of a day. */
export const OVERTRAIN_STRESS = 0.15;
/** How much a treat at random muddles the fish, the most it can be muddled, and how fast it clears, in seconds of lesson. */
export const MUDDLE_STEP = 0.2;
export const MUDDLE_MAX = 0.6;
export const MUDDLE_CLEARS_S = 60;

/** How quickly each stage learns, as a factor: a fry learns fastest and a behemoth slowest. All forget alike. */
export const STAGE_LEARNING: Record<Stage, number> = { fry: 1.25, juvenile: 1.15, adult: 1, behemoth: 0.85 };

/** The roles in which the owner moves the toy at the fish, where a shy fish learns slower and a bold one faster. */
export const MOVED_AT_FISH: ReadonlySet<string> = new Set(['ball/defend', 'ball/pass', 'hoop/move', 'bell/move']);

/**
 * How fast this fish learns this game, as a factor on every gain: playfulness for ball games,
 * curiosity for the hoop and the bell, boldness where the owner moves the toy at it, its bond
 * with the owner for everything, its stage, and less when it is on edge.
 */
export const learnRate = (fish: FishState, parts: { toy: ToyKind; role: TeachRole }): number => {
  const t = fish.traits;
  const liking = parts.toy === 'ball' ? 0.7 + 0.6 * t.playfulness : 0.7 + 0.6 * t.curiosity;
  const nerve = MOVED_AT_FISH.has(partsKey(parts)) ? 0.6 + 0.8 * t.boldness : 1;
  const bond = 0.7 + 0.6 * clamp01(fish.bond);
  const calm = 1 - 0.4 * effectiveStress(fish);
  return liking * nerve * bond * STAGE_LEARNING[fish.stage] * calm;
};

/** Skill with diminishing returns: the nearer the fish is to knowing a game, the less a step adds. */
const learn = (skill: number, gain: number): number => clamp01(skill + Math.max(0, gain) * (1 - skill));

const fishName = (s: WorldState): string => (s.fish?.name ? s.fish.name.toUpperCase() : 'YOUR FISH');

/** Tells the owner, once for each fish, when a game reaches GETTING IT and KNOWS IT. */
const tellStage = (s: WorldState, g: TaughtGame): void => {
  const stage = skillStage(g.skill);
  const told = g.told ?? 0;
  if (stage <= told) return;
  g.told = stage;
  if (stage >= 3 && told < 3) emit(s, 'info', `${fishName(s)} KNOWS THE GAME ${g.name}.`);
  else if (stage === 2) emit(s, 'info', `${fishName(s)} IS GETTING THE GAME ${g.name}. IT IS ON THE PLAY PAGE NOW.`);
};

// ------------------------------------------------------------ lessons

/**
 * A lesson in progress. It lives with the page, not in the save: a lesson is a minute and a half
 * at most, and one cut short by closing the page simply does not count. Its clock is the page's
 * own seconds, so a lesson runs at the owner's pace whatever the developer's time speed.
 */
export interface Lesson {
  gameId: number;
  clock: number;
  treats: number;
  /** Treats within the window after something that earned one, and treats at random. */
  good: number;
  random: number;
  /** Among the first lessons of the day, so it counts fully; otherwise it teaches half and stresses the fish. */
  fresh: boolean;
  /** A small, temporary drag on what the next treats teach, from treats at random; never a loss of skill. */
  muddle: number;
  /** What the fish did that might earn a treat, newest last, on the lesson's clock. */
  events: { level: TeachLevel; t: number; used: boolean }[];
  /** When the last treat was given, on the lesson's clock. */
  lastTreatAt: number;
  skillBefore: number;
}

export type StartLesson = { ok: true; lesson: Lesson } | { ok: false; text: string };

/** Starts a lesson in a game, if there is a living fish to teach. */
export const startLesson = (s: WorldState, gameId: number): StartLesson => {
  const g = s.taught.find((x) => x.id === gameId);
  if (!g) return { ok: false, text: 'THAT GAME IS GONE.' };
  if (!s.fish?.alive) return { ok: false, text: 'LESSONS NEED A LIVING FISH.' };
  return {
    ok: true,
    lesson: {
      gameId,
      clock: 0,
      treats: 0,
      good: 0,
      random: 0,
      fresh: (s.ledger.lessonsToday ?? 0) < FRESH_LESSONS,
      muddle: 0,
      events: [],
      lastTreatAt: -1e9,
      skillBefore: g.skill,
    },
  };
};

/** Moves the lesson's clock on: a muddle clears over a minute or so, and old events are let go. */
export const tickLesson = (lesson: Lesson, dt: number): void => {
  lesson.clock += Math.max(0, dt);
  lesson.muddle *= Math.exp(-Math.max(0, dt) / MUDDLE_CLEARS_S);
  const keep = lesson.clock - 10;
  if (lesson.events.length && lesson.events[0].t < keep) lesson.events = lesson.events.filter((e) => e.t >= keep);
};

/** The fish did something with the toy that might earn a treat: came to it, nosed it, or did the task. */
export const noteLessonEvent = (lesson: Lesson, level: TeachLevel): void => {
  lesson.events.push({ level, t: lesson.clock, used: false });
  if (lesson.events.length > 60) lesson.events.shift();
};

export type RewardResult = { ok: false; text: string } | { ok: true; good: boolean; treat: number | null };

/**
 * The owner tapped REWARD: a treat drops beside the fish, at (fx, fy) in the water. If, within
 * REWARD_WINDOW_S before it, the fish did what earns a treat at its skill, the treat teaches:
 * the skill rises by LESSON_GAIN x the fish's rate, halved past the third lesson of the day and
 * for a fish too full to want the treat, less while it is muddled, times what is left to learn.
 * A treat with nothing to reward teaches nothing and muddles the fish a little.
 */
export const rewardLesson = (s: WorldState, lesson: Lesson, fx: number, fy: number): RewardResult => {
  const g = s.taught.find((x) => x.id === lesson.gameId);
  const fish = s.fish;
  if (!g || !fish?.alive) return { ok: false, text: 'THERE IS NO ONE TO REWARD.' };
  if (lesson.treats >= TREATS_PER_LESSON) return { ok: false, text: 'NO TREATS LEFT IN THIS LESSON.' };
  const hungry = wantsFood(s);
  lesson.treats += 1;
  lesson.lastTreatAt = lesson.clock;
  const treat = dropTreat(s, fx, fy);
  const need = criterionOf(g.skill);
  const earned = [...lesson.events].reverse().find((e) => !e.used && e.level >= need && lesson.clock - e.t <= REWARD_WINDOW_S && e.t <= lesson.clock);
  if (!earned) {
    lesson.random += 1;
    lesson.muddle = Math.min(MUDDLE_MAX, lesson.muddle + MUDDLE_STEP);
    return { ok: true, good: false, treat };
  }
  // Everything up to it has had its treat.
  for (const e of lesson.events) if (e.t <= earned.t) e.used = true;
  const gain = LESSON_GAIN * learnRate(fish, g.parts) * (lesson.fresh ? 1 : 0.5) * (1 - lesson.muddle) * (hungry ? 1 : 0.5);
  g.skill = learn(g.skill, gain);
  g.lastPractised = s.simTime;
  lesson.muddle *= 0.5;
  lesson.good += 1;
  tellStage(s, g);
  return { ok: true, good: true, treat };
};

export interface LessonSummary {
  counted: boolean;
  /** It was past the third lesson of the day: it stressed the fish instead of enriching it. */
  over: boolean;
  good: number;
  random: number;
  treats: number;
  stageBefore: number;
  stageAfter: number;
  name: string;
}

/**
 * Ends a lesson. One that lasted LESSON_COUNTS_AFTER_S or gave a treat counts: among the first
 * three of the day it adds one lesson to the TEACHING channel; past them it adds acute stress
 * instead. A lesson cut short with no treat is as if it never began.
 */
export const endLesson = (s: WorldState, lesson: Lesson): LessonSummary => {
  const g = s.taught.find((x) => x.id === lesson.gameId);
  const counted = !!g && !!s.fish?.alive && (lesson.treats > 0 || lesson.clock >= LESSON_COUNTS_AFTER_S);
  const over = !lesson.fresh;
  if (counted && g && s.fish) {
    s.ledger.lessonsToday = (s.ledger.lessonsToday ?? 0) + 1;
    g.lessons += 1;
    g.lastPractised = s.simTime;
    if (over) s.fish.acuteStress = clamp01(s.fish.acuteStress + OVERTRAIN_STRESS);
    else addToChannel(s, 'teach', 1);
    logCare(s, 'teach', lesson.treats, `${over ? 'EXTRA ' : ''}LESSON ${g.name}: ${lesson.good} WELL TIMED, ${lesson.random} AT RANDOM`);
  }
  return {
    counted,
    over,
    good: lesson.good,
    random: lesson.random,
    treats: lesson.treats,
    stageBefore: skillStage(lesson.skillBefore),
    stageAfter: skillStage(g?.skill ?? 0),
    name: g?.name ?? '',
  };
};

/** What the owner is told when a lesson ends, in words. */
export const lessonLines = (s: WorldState, sum: LessonSummary): string[] => {
  const name = fishName(s);
  const lines: string[] = [];
  if (sum.name) lines.push(stageAbout(name, sum.stageAfter, sum.name, sum.stageAfter > sum.stageBefore));
  if (!sum.counted) lines.push('TOO SHORT TO COUNT AS A LESSON.');
  else if (!sum.treats) lines.push('NO TREATS, SO NOTHING TO LEARN FROM.');
  else if (sum.good && !sum.random) lines.push('EVERY TREAT CAME AT THE RIGHT MOMENT.');
  else if (sum.good >= sum.random) lines.push('MOST TREATS CAME AT THE RIGHT MOMENT.');
  else if (sum.good) lines.push(`MANY TREATS CAME AT RANDOM, WHICH PUZZLED ${name}.`);
  else lines.push(`NO TREAT CAME RIGHT AFTER ${name} DID SOMETHING, SO IT LEARNED NOTHING.`);
  if (sum.counted && sum.over) lines.push(`THAT WAS ONE LESSON TOO MANY TODAY. ${name} IS STRESSED.`);
  else if (sum.counted && (s.ledger.lessonsToday ?? 0) >= FRESH_LESSONS) lines.push(`THAT IS ENOUGH LESSONS FOR TODAY.`);
  return lines;
};

// ------------------------------------------------------------ playing

/** What a finished taught game counts: the fish's points (goals, hoops, bells), and the owner's (saves). */
export interface TaughtResult {
  fishPoints: number;
  ownerPoints: number;
  /** Seconds it lasted. */
  seconds: number;
}

/**
 * Records a finished taught game and returns the pearls it earned. It counts as play, earns pearls
 * as Bubble Tap does (a pearl a point, five at most, among the first three games of the day),
 * practises the game at about half a good lesson's worth (PLAY_GAIN), without treats, and trains
 * speed and agility a little, at most half what a full Bubble Tap game does.
 */
export const recordTaughtGame = (s: WorldState, gameId: number, r: TaughtResult): number => {
  const L = s.ledger;
  const g = s.taught.find((x) => x.id === gameId);
  const points = Math.max(0, r.fishPoints) + Math.max(0, r.ownerPoints);
  const before = L.gamesToday;
  const pearls = before < 3 ? Math.min(5, points) : Math.min(1, Math.floor(points / 3));
  const fish = s.fish?.alive ? s.fish : null;
  if (fish) {
    practiseFromGame(fish.abilities, 0, Math.min(10, 2 * Math.max(0, r.fishPoints)), before);
    if (g && r.seconds >= 20) {
      g.skill = learn(g.skill, PLAY_GAIN * learnRate(fish, g.parts) * (before < 3 ? 1 : 0.5));
      g.lastPractised = s.simTime;
      tellStage(s, g);
    }
    fish.bond = clamp01(fish.bond + 0.02);
  }
  L.gamesToday += 1;
  settleWant(s);
  grantPearls(s, pearls, 'game');
  addToChannel(s, 'play', 1);
  logCare(s, 'game', points, g?.name);
  return pearls;
};

// ------------------------------------------------------------ making and forgetting

export type MakeResult = { ok: true; game: TaughtGame } | { ok: false; text: string };

/** Makes a game from parts and a name, if both are valid and the fish has room for it. */
export const makeTaughtGame = (s: WorldState, rawParts: unknown, rawName: unknown, source: TaughtGame['source']): MakeResult => {
  const parts = validParts(rawParts, s);
  if (!parts) return { ok: false, text: 'THOSE PARTS DO NOT MAKE A GAME.' };
  const name = cleanGameName(rawName);
  if (!name) return { ok: false, text: 'GIVE THE GAME A NAME.' };
  if (s.taught.length >= TAUGHT_LIMIT) return { ok: false, text: `A FISH KEEPS ${TAUGHT_LIMIT} GAMES. FORGET ONE FIRST.` };
  if (s.taught.some((g) => g.name === name)) return { ok: false, text: `A GAME IS CALLED ${name} ALREADY.` };
  const same = s.taught.find((g) => g.parts.toy === parts.toy && g.parts.role === parts.role && g.parts.end === parts.end && g.parts.look === parts.look);
  if (same) return { ok: false, text: `${same.name} IS THAT GAME ALREADY.` };
  const game: TaughtGame = { id: newId(s), name, parts, skill: 0, lessons: 0, lastPractised: s.simTime, created: s.simTime, source, told: 0 };
  s.taught.push(game);
  logCare(s, 'teach', undefined, `MADE ${name} (${partsKey(parts).toUpperCase()} ${parts.end.toUpperCase()}${source === 'words' ? ', FROM WORDS' : ''})`);
  emit(s, 'info', source === 'words' ? `${fishName(s)} WANTS TO LEARN THE GAME ${name}.` : `YOU MADE A GAME: ${name}. TEACH IT TO ${fishName(s)} IN SHORT LESSONS.`);
  return { ok: true, game };
};

/** Forgets a game for good. */
export const forgetTaughtGame = (s: WorldState, id: number): { ok: boolean; text: string } => {
  const g = s.taught.find((x) => x.id === id);
  if (!g) return { ok: false, text: 'THAT GAME IS GONE ALREADY.' };
  s.taught = s.taught.filter((x) => x !== g);
  logCare(s, 'teach', undefined, `FORGOT ${g.name}`);
  return { ok: true, text: `${g.name} IS FORGOTTEN.` };
};

/** The wished game thing a toy looks like, if it still exists. */
export const lookThing = (s: WorldState, parts: GameParts): WishItem | null =>
  parts.look === undefined ? null : (s.wishes.find((w) => w.id === parts.look && w.kind === 'game') ?? null);

// ------------------------------------------------------------ the words path

const DAY_MS = 86_400_000;
const TEACH_LOG_LIMIT = 40;

/** The owner's description as compared: lower case, letters, digits and single spaces. */
export const wordsKey = (words: string): string =>
  words
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);

export type TeachJudged = { ok: true; parts: GameParts; take: boolean } | { ok: false };

/**
 * Reads the mind's answer to a described game. Every part must be one of the listed values, the
 * role one of its toy's, and the look "none" or the exact name of a wished game thing; the fish's
 * own answer must be there. Anything else is not understood, and the owner gets the parts menu.
 * The thought is never read.
 */
export const judgeTeach = (raw: unknown, s: WorldState): TeachJudged => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false };
  const o = raw as Record<string, unknown>;
  if (o.understood !== true || typeof o.take !== 'boolean') return { ok: false };
  let look: number | undefined;
  if (o.look !== undefined && o.look !== null && o.look !== 'none') {
    if (typeof o.look !== 'string') return { ok: false };
    const item = s.wishes.find((w) => w.kind === 'game' && w.name === o.look);
    if (!item) return { ok: false };
    look = item.id;
  }
  const parts = validParts({ toy: o.toy, role: o.role, end: o.end, look }, s);
  return parts ? { ok: true, parts, take: o.take } : { ok: false };
};

/** Whether the game can use an answer to a described game; one that says it understood but fails the checks cannot. */
export const teachUsable = (raw: unknown, s: WorldState): boolean =>
  judgeTeach(raw, s).ok || !(raw && typeof raw === 'object' && (raw as Record<string, unknown>).understood === true);

/** Answers within the last day, newest first. */
const recentTeach = (s: WorldState): TeachRecord[] => s.teachLog.filter((e) => s.simTime - e.t <= DAY_MS).reverse();

/** Whether the fish turned down these same words within the day: then it answers no again, without a question. */
export const knownTeachNo = (s: WorldState, words: string): boolean => {
  const k = wordsKey(words);
  return !!k && recentTeach(s).some((e) => e.words === k && e.answer === 'no');
};

const logTeach = (s: WorldState, words: string, answer: 'yes' | 'no', source: TeachRecord['source'], parts?: GameParts): void => {
  s.teachLog = s.teachLog.filter((e) => s.simTime - e.t <= DAY_MS);
  s.teachLog.push({ t: s.simTime, words: wordsKey(words), answer, source, ...(parts ? { parts: partsKey(parts) } : {}) });
  if (s.teachLog.length > TEACH_LOG_LIMIT) s.teachLog.splice(0, s.teachLog.length - TEACH_LOG_LIMIT);
  logCare(s, 'teach', undefined, `${answer === 'yes' ? 'YES' : 'NO'} TO A GAME IN WORDS${parts ? ` (${partsKey(parts).toUpperCase()})` : ''}`);
};

export interface TeachAnswer {
  answer: 'yes' | 'no' | 'unclear' | 'full' | 'has' | 'closed';
  game?: TaughtGame;
  /** For 'has', the game the fish has already. */
  same?: TaughtGame;
}

/**
 * Records the fish's answer to a game the owner described. The mind's parts are validated; a
 * fish that turned down a game of the same toy and role within the day turns it down again,
 * however it was worded and whatever the mind thinks the second time. A yes makes the game,
 * named from the owner's own words.
 */
export const recordTeachAnswer = (s: WorldState, words: string, raw: unknown, source: TeachRecord['source']): TeachAnswer => {
  if (!s.fish?.alive) return { answer: 'closed' };
  const j = judgeTeach(raw, s);
  if (!j.ok) {
    emit(s, 'info', `${fishName(s)} COULD NOT MAKE A GAME OF THAT. PICK THE PARTS INSTEAD.`);
    return { answer: 'unclear' };
  }
  const key = partsKey(j.parts);
  const refused = recentTeach(s).some((e) => e.parts === key && e.answer === 'no');
  if (refused || !j.take) {
    logTeach(s, words, 'no', source, j.parts);
    emit(s, 'info', `${fishName(s)} DOES NOT WANT TO LEARN THAT GAME.`);
    return { answer: 'no' };
  }
  const same = s.taught.find((g) => g.parts.toy === j.parts.toy && g.parts.role === j.parts.role && g.parts.end === j.parts.end && g.parts.look === j.parts.look);
  if (same) {
    emit(s, 'info', `${fishName(s)} KNOWS THAT ONE: IT IS ${same.name}.`);
    return { answer: 'has', same };
  }
  if (s.taught.length >= TAUGHT_LIMIT) {
    emit(s, 'info', `A FISH KEEPS ${TAUGHT_LIMIT} GAMES. FORGET ONE FIRST.`);
    return { answer: 'full' };
  }
  let name = nameFromWords(words, j.parts.toy);
  for (let n = 2; s.taught.some((g) => g.name === name) && n < 10; n++) name = cleanGameName(`${name.slice(0, NAME_MAX - 2)} ${n}`) ?? name;
  const made = makeTaughtGame(s, j.parts, name, 'words');
  if (!made.ok) return { answer: 'unclear' };
  logTeach(s, words, 'yes', source, j.parts);
  return { answer: 'yes', game: made.game };
};

/** The mind could not answer: Claude declined the description, so the fish turns away from these words for a day. */
export const recordTeachDeclined = (s: WorldState, words: string, source: TeachRecord['source']): TeachAnswer => {
  if (!s.fish?.alive) return { answer: 'closed' };
  logTeach(s, words, 'no', source);
  emit(s, 'info', `${fishName(s)} DOES NOT WANT TO LEARN THAT GAME.`);
  return { answer: 'no' };
};

/** Answers a description the fish turned down today again, the same way. */
export const answerTeachAgain = (s: WorldState): TeachAnswer => {
  emit(s, 'info', `${fishName(s)} TURNED THAT GAME DOWN TODAY ALREADY.`);
  return { answer: 'no' };
};

/** Cleans the taught games in a loaded save: a game with parts or a name code would not accept is dropped. */
export const migrateTaught = (s: WorldState): void => {
  const list = Array.isArray(s.taught) ? s.taught : [];
  const out: TaughtGame[] = [];
  for (const g of list) {
    if (!g || typeof g !== 'object' || !Number.isFinite(g.id)) continue;
    const look = g.parts && typeof g.parts === 'object' && s.wishes.some((w) => w.id === g.parts.look && w.kind === 'game') ? g.parts.look : undefined;
    const parts = validParts(g.parts ? { ...g.parts, look } : null, s);
    const name = cleanGameName(g.name);
    if (!parts || !name || out.length >= TAUGHT_LIMIT) continue;
    out.push({
      id: g.id,
      name,
      parts,
      skill: Number.isFinite(g.skill) ? clamp01(g.skill) : 0,
      lessons: Number.isFinite(g.lessons) ? Math.max(0, Math.floor(g.lessons)) : 0,
      lastPractised: Number.isFinite(g.lastPractised) ? g.lastPractised : s.simTime,
      created: Number.isFinite(g.created) ? g.created : s.simTime,
      source: g.source === 'words' ? 'words' : 'parts',
      told: Number.isFinite(g.told) ? Math.max(0, Math.min(3, Math.floor(g.told!))) : skillStage(Number.isFinite(g.skill) ? g.skill : 0),
    });
  }
  s.taught = out;
  s.teachLog = (Array.isArray(s.teachLog) ? s.teachLog : []).filter(
    (e) => e && Number.isFinite(e.t) && typeof e.words === 'string' && (e.answer === 'yes' || e.answer === 'no'),
  );
};
