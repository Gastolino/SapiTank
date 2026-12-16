/**
 * The message bottle: the one place where the owner and the fish exchange
 * words. It lies corked on the front gravel and holds one message at a time.
 * The owner writes, the fish swims to the bottle and reads; the fish may write
 * back, or now and then write first, and the owner reads. Whoever reads a
 * message takes it out of the world for good.
 *
 * A message exists in three places only: here, in the world, while it waits
 * unread (the save holds it then); in memory while the fish reads it and its
 * mind answers; and on the sheet while the owner reads it. Nothing else keeps
 * it: not the event log, the care log, telemetry or the developer report, which
 * counts messages and never shows their words.
 *
 * This module reads only the world's state and never its random numbers, so the
 * simulation stays deterministic. It imports nothing from world.ts, which calls
 * stepBottle() as the clock runs.
 */
import { GLYPHS } from '../render/font';
import { clamp, clamp01 } from '../util/math';
import { hungerOf } from './biology';
import type { WorldState } from './types';

// ------------------------------------------------------------ the state

/** A drawing the fish can make before it has words, drawn by code from a set of its own. */
export const MARK_NAMES = ['heart', 'bubble', 'crumb', 'sun', 'moon', 'fish', 'wave', 'question', 'leaf', 'star', 'cloud'] as const;
export type MarkName = (typeof MARK_NAMES)[number];

export interface BottleMessage {
  from: 'owner' | 'fish';
  /** When it went into the bottle, by the tank clock. */
  t: number;
  /** The words: the owner's as typed, or the fish's in the pixel font's letters. */
  text?: string;
  /** A drawing in place of words, from the fish at the stage of marks. */
  mark?: MarkName;
  /** The fish wrote it of its own accord, with no message from the owner to answer. */
  unprompted?: boolean;
}

/** Something the fish lived through that may move it to write without being written to. */
export type UrgeKind = 'leap' | 'decor' | 'foul' | 'absence';

export interface BottleCounts {
  /** Messages the owner put in, and the fish read. */
  ownerWrote: number;
  fishRead: number;
  /** Messages the fish put in, the owner read, and of those, the ones it wrote unprompted. */
  fishWrote: number;
  ownerRead: number;
  unprompted: number;
  /** Times the fish could have answered and chose not to, and answers the code could not use. */
  withheld: number;
  unclear: number;
  /** How the mind judged what the owner wrote. */
  kind: number;
  jokes: number;
  unkind: number;
}

export interface Bottle {
  /** Where it lies across the front gravel, as a fraction of the width. */
  fx: number;
  /** The one message it holds, or null when it is empty. */
  message: BottleMessage | null;
  /**
   * What the fish has written and will put in when it next comes to the bottle, from readyAt on
   * (the tank clock). While the owner is away it puts it in by itself.
   */
  outbox: { text?: string; mark?: MarkName; readyAt: number; unprompted?: boolean } | null;
  /** How many times the owner was warned that a message is gone once closed; after three, no more. */
  warned: number;
  /** Whether the owner has been told that a message from the fish waits; once for each message. */
  told: boolean;
  counts: BottleCounts;
  /** When the owner last put a message in before the one now being answered, so the mind can be told roughly when. */
  ownerLastAt: number | null;
  /** The day the fish last wrote unprompted: at most one such note a day. */
  unpromptedDay: number | null;
  /** Something lately lived through that may move it to write, and when. */
  urge: { why: UrgeKind; t: number } | null;
  /** What the clock last saw, to notice something new: leaps counted, the last new thing, foul water, the owner. */
  seen: { leaps: number; decorAt: number; foul: boolean; ownerAt: number };
}

/** The longest message the owner can write. */
export const OWNER_MAX = 280;
/** Where a new tank's bottle lies: on the front gravel, right of the middle, clear of the egg and the air stone. */
export const BOTTLE_FX = 0.6;
/** How far across the gravel the bottle may be moved: clear of the side glass and of the air stone. */
export const BOTTLE_MIN_FX = 0.08;
export const BOTTLE_MAX_FX = 0.8;
/** Warnings before a message from the fish closes without one. */
export const WARNINGS = 3;
/** An urge to write lapses after this long, by the tank clock. */
const URGE_MS = 6 * 3_600_000;
/** An owner away this long, by the tank clock, is an absence the fish may write about. */
const ABSENCE_MS = 24 * 3_600_000;

const noCounts = (): BottleCounts => ({ ownerWrote: 0, fishRead: 0, fishWrote: 0, ownerRead: 0, unprompted: 0, withheld: 0, unclear: 0, kind: 0, jokes: 0, unkind: 0 });

export const emptyBottle = (s?: Pick<WorldState, 'simTime' | 'owner' | 'fish' | 'ledger'>): Bottle => ({
  fx: BOTTLE_FX,
  message: null,
  outbox: null,
  warned: 0,
  told: true,
  counts: noCounts(),
  ownerLastAt: null,
  unpromptedDay: null,
  urge: null,
  seen: { leaps: s?.fish?.habits?.leaps ?? 0, decorAt: s?.ledger?.lastDecorAt ?? 0, foul: false, ownerAt: s?.owner?.lastPresentAt ?? s?.simTime ?? 0 },
});

/** The tank's bottle; a world made before bottles gets an empty one, at its usual spot. */
export const bottleOf = (s: WorldState): Bottle => (s.bottle ??= emptyBottle(s));

const isMark = (v: unknown): v is MarkName => typeof v === 'string' && (MARK_NAMES as readonly string[]).includes(v);

/**
 * Makes a loaded bottle whole: an older save gets an empty one at the usual spot, and a field
 * that is missing or not what it should be is put right, never left to break the tank.
 */
export const migrateBottle = (s: WorldState): void => {
  const b = s.bottle as (Bottle & Record<string, unknown>) | undefined;
  if (!b || typeof b !== 'object') {
    s.bottle = emptyBottle(s);
    return;
  }
  b.fx = Number.isFinite(b.fx) ? clamp(b.fx, BOTTLE_MIN_FX, BOTTLE_MAX_FX) : BOTTLE_FX;
  const m = b.message;
  const readable = (x: { text?: unknown; mark?: unknown }) => (typeof x.text === 'string' && x.text.length > 0) || isMark(x.mark);
  if (!m || typeof m !== 'object' || (m.from !== 'owner' && m.from !== 'fish') || !readable(m)) b.message = null;
  else if (!Number.isFinite(m.t)) m.t = s.simTime;
  const o = b.outbox;
  if (!o || typeof o !== 'object' || !readable(o)) b.outbox = null;
  else if (!Number.isFinite(o.readyAt)) o.readyAt = s.simTime;
  b.warned = Number.isFinite(b.warned) ? clamp(Math.floor(b.warned), 0, WARNINGS) : 0;
  b.told = typeof b.told === 'boolean' ? b.told : true;
  const c = (b.counts ??= noCounts()) as unknown as Record<string, number>;
  for (const [k, v] of Object.entries(noCounts())) c[k] = Number.isFinite(c[k]) ? Math.max(0, c[k]) : v;
  b.ownerLastAt = Number.isFinite(b.ownerLastAt) ? b.ownerLastAt : null;
  b.unpromptedDay = Number.isFinite(b.unpromptedDay) ? b.unpromptedDay : null;
  b.urge = b.urge && typeof b.urge === 'object' && Number.isFinite(b.urge.t) ? b.urge : null;
  const seen = b.seen && typeof b.seen === 'object' ? b.seen : emptyBottle(s).seen;
  b.seen = {
    leaps: Number.isFinite(seen.leaps) ? seen.leaps : (s.fish?.habits?.leaps ?? 0),
    decorAt: Number.isFinite(seen.decorAt) ? seen.decorAt : (s.ledger.lastDecorAt ?? 0),
    foul: !!seen.foul,
    ownerAt: Number.isFinite(seen.ownerAt) ? seen.ownerAt : s.owner.lastPresentAt,
  };
};

// ------------------------------------------------------------ what each mind stage can write

export interface StageLimits {
  /** The stage's name, as MIND_STAGES has it. */
  name: 'SILENT' | 'MARKS' | 'WORDS' | 'SENTENCES' | 'LETTERS';
  /** Whether it writes at all, and whether in drawings or words. */
  writes: 'nothing' | 'marks' | 'words';
  /** The most characters a message may have, and the most words; 0 for none. */
  chars: number;
  words: number;
  /** Whether line breaks are kept. */
  lines: boolean;
  /** What the stage can write, in words with no digits, for the question and the report. */
  describe: string;
}

export const STAGE_LIMITS: readonly StageLimits[] = [
  { name: 'SILENT', writes: 'nothing', chars: 0, words: 0, lines: false, describe: 'nothing yet: it is too young to write' },
  { name: 'MARKS', writes: 'marks', chars: 0, words: 0, lines: false, describe: 'no words yet, only one small drawing, chosen from a list of marks' },
  { name: 'WORDS', writes: 'words', chars: 32, words: 4, lines: false, describe: 'one to four words or a short fragment, at most thirty-two characters' },
  { name: 'SENTENCES', writes: 'words', chars: 200, words: 60, lines: false, describe: 'a short note of a few plain sentences, at most two hundred characters' },
  { name: 'LETTERS', writes: 'words', chars: 600, words: 160, lines: true, describe: 'a letter of a few short paragraphs, at most six hundred characters' },
];

/** What a fish at this mind stage (0 to 4) can write. */
export const limitsFor = (stage: number): StageLimits => STAGE_LIMITS[clamp(Math.floor(stage), 0, STAGE_LIMITS.length - 1)];

/** Whether a fish at this mind stage writes at all: SILENT reads, and never writes. */
export const canWrite = (stage: number): boolean => limitsFor(stage).writes !== 'nothing';

/** Characters the pixel font draws, besides the line break a letter may keep. */
const DRAWN = new Set(Object.keys(GLYPHS));

/** Anything that would take the owner somewhere else: a link, a web address, an e-mail address. */
const LINK = /(https?:|ftp:|www\.|:\/\/|\b[A-Z0-9-]+\.(COM|NET|ORG|IO|AI|CO|APP|DEV|ME|LY|GG|XYZ|INFO|BIZ|UK|DE|FR|JP|TV|US|EU|SH|TO|LINK|SITE|ONLINE)\b|@[A-Z0-9-]+\.[A-Z]|\b[A-Z0-9-]+\.[A-Z]{2,}\/)/i;

/** Typographic marks a writer might use, as the letters the pixel font has. */
const PLAIN: Record<string, string> = { '\u2018': "'", '\u2019': "'", '\u201C': '"', '\u201D': '"', '\u2013': '-', '\u2014': '-', '\u2026': '...', '\u00A0': ' ' };

/**
 * The fish's words made fit for its bottle at its stage, or null when they cannot go in: in capital
 * letters and the punctuation the pixel font has, no links, and no longer than the stage allows. Words
 * over the length are trimmed at a word boundary; words with a character the font cannot draw, or a
 * link, are refused whole.
 */
export const cleanReply = (raw: unknown, stage: number): string | null => {
  const lim = limitsFor(stage);
  if (lim.writes !== 'words' || typeof raw !== 'string') return null;
  let t = raw
    .replace(/[\u2018\u2019\u201C\u201D\u2013\u2014\u2026\u00A0]/g, (c) => PLAIN[c] ?? c)
    .normalize('NFD')
    .replace(/[\u0300-\u036F]/g, '')
    .toUpperCase()
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\f\v]/g, ' ');
  if (LINK.test(t)) return null;
  t = lim.lines ? t.replace(/[ ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n') : t.replace(/\s+/g, ' ');
  t = t.trim();
  if (!t) return null;
  for (const ch of t) if (ch !== '\n' && !DRAWN.has(ch)) return null;
  // At most the stage's words: the first ones.
  const whole = t;
  const words = t.split(/(\s+)/);
  let kept = 0;
  let out = '';
  for (const part of words) {
    if (/^\s+$/.test(part)) {
      out += part;
      continue;
    }
    if (kept >= lim.words) break;
    out += part;
    kept++;
  }
  t = out.trim();
  if (t.length > lim.chars) {
    const cut = t.slice(0, lim.chars + 1);
    const at = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n'));
    t = (at > lim.chars * 0.4 ? cut.slice(0, at) : t.slice(0, lim.chars)).trim();
  }
  // A note in sentences that ran over ends at its last whole sentence, if that keeps at least half of
  // what fits, so the owner never reads one broken off mid-thought. A fragment of a few words stays as it is.
  if (t.length < whole.length && lim.words > 4) {
    const ends = [...t.matchAll(/[.!?]["')]?(?=\s|$)/g)];
    const last = ends.length ? ends[ends.length - 1] : null;
    if (last && last.index + last[0].length >= t.length * 0.5) t = t.slice(0, last.index + last[0].length);
    else {
      // No sentence ends late enough: the note trails off with an ellipsis, within the limit.
      t = t.replace(/[\s,;:\-.]+$/, '');
      while (t.length + 3 > lim.chars && /\s/.test(t)) t = t.replace(/\s+\S+$/, '').replace(/[\s,;:\-.]+$/, '');
      t += '...';
    }
  }
  // A trimmed note does not end on a comma or a dash.
  t = t.replace(/[\s,;:\-]+$/, '');
  return t.length ? t : null;
};

// ------------------------------------------------------------ the owner

export type BottleState = 'empty' | 'owner' | 'fish';

/** What the bottle holds now: nothing, the owner's unread message, or the fish's. */
export const bottleState = (s: WorldState): BottleState => bottleOf(s).message?.from ?? 'empty';

/**
 * The owner puts a message in, kept as typed up to OWNER_MAX characters. Refused while the bottle
 * holds a message, and while the fish has something of its own to put in.
 */
export const ownerWrite = (s: WorldState, text: string): { ok: boolean; why?: 'full' | 'writing' | 'empty' } => {
  const b = bottleOf(s);
  if (b.message) return { ok: false, why: 'full' };
  if (b.outbox) return { ok: false, why: 'writing' };
  if (typeof text !== 'string' || !text.trim()) return { ok: false, why: 'empty' };
  b.message = { from: 'owner', t: s.simTime, text: text.slice(0, OWNER_MAX) };
  b.counts.ownerWrote += 1;
  return { ok: true };
};

/** The fish's message, for the owner to read on the sheet; it stays in the world until the owner closes it. */
export const fishMessage = (s: WorldState): BottleMessage | null => {
  const m = bottleOf(s).message;
  return m?.from === 'fish' ? { ...m } : null;
};

/** Whether closing the fish's message should first warn the owner that it will be gone. */
export const shouldWarn = (s: WorldState): boolean => bottleOf(s).warned < WARNINGS;

/**
 * The owner closed the fish's message: it leaves the world at once. `warned` says the owner was
 * warned first; after the third warning, closing asks no more. `t`, when given, is when the message
 * the owner read went in, so a newer one the fish has put in meanwhile is never closed unread.
 */
export const ownerClose = (s: WorldState, warned: boolean, t?: number): boolean => {
  const b = bottleOf(s);
  if (warned) b.warned = Math.min(WARNINGS, b.warned + 1);
  if (b.message?.from !== 'fish' || (t !== undefined && b.message.t !== t)) return false;
  b.message = null;
  b.told = true;
  b.counts.ownerRead += 1;
  return true;
};

/** Moves the bottle across the front gravel, in arrange mode. It cannot be taken out or sold. */
export const moveBottle = (s: WorldState, fx: number): void => {
  bottleOf(s).fx = clamp(fx, BOTTLE_MIN_FX, BOTTLE_MAX_FX);
};

// ------------------------------------------------------------ the fish

/**
 * The fish reads the owner's message: it leaves the world at once, and the words come back to the
 * caller, to live only in memory while the fish's mind answers. Null when there is nothing to read.
 */
export const fishReads = (s: WorldState): { text: string; t: number; lastAt: number | null } | null => {
  const b = bottleOf(s);
  const m = b.message;
  if (!s.fish?.alive || m?.from !== 'owner' || typeof m.text !== 'string') return null;
  b.message = null;
  b.counts.fishRead += 1;
  const lastAt = b.ownerLastAt;
  b.ownerLastAt = m.t;
  return { text: m.text, t: m.t, lastAt };
};

/** What the fish will put in the bottle when it next comes to it, after a while of its own. */
export const setOutbox = (s: WorldState, reply: { text?: string; mark?: MarkName }, delayMs: number, unprompted = false): boolean => {
  const b = bottleOf(s);
  if (!s.fish?.alive || b.outbox || (!reply.text && !reply.mark)) return false;
  b.outbox = { ...(reply.text ? { text: reply.text } : { mark: reply.mark }), readyAt: s.simTime + Math.max(0, delayMs), ...(unprompted ? { unprompted: true } : {}) };
  return true;
};

/** Whether the fish has something written and ready to put in, and room for it. */
export const outboxReady = (s: WorldState): boolean => {
  const b = bottleOf(s);
  return !!b.outbox && !b.message && s.simTime >= b.outbox.readyAt;
};

/** The fish puts what it wrote into the bottle, and the paper appears. Never while the bottle is full. */
export const fishWrites = (s: WorldState): boolean => {
  const b = bottleOf(s);
  const o = b.outbox;
  if (!o || b.message || !s.fish?.alive) return false;
  b.message = { from: 'fish', t: s.simTime, ...(o.text ? { text: o.text } : { mark: o.mark }), ...(o.unprompted ? { unprompted: true } : {}) };
  b.outbox = null;
  b.told = false;
  b.counts.fishWrote += 1;
  if (o.unprompted) b.counts.unprompted += 1;
  return true;
};

/**
 * How the fish's mind judged what the owner wrote. A sincere kind message counts as kind words, a
 * joke as play, and both feed the mind; an unkind one adds a little acute stress and nothing to the
 * mind. The channel's hourly bucket is the one world.addToChannel fills.
 */
export const recordJudgement = (s: WorldState, kind: 'kind' | 'neutral' | 'unkind', joke: boolean): void => {
  const b = bottleOf(s);
  const fish = s.fish;
  if (!fish?.alive) return;
  const L = s.ledger;
  const idx = ((L.bucketHour % 24) + 24) % 24;
  if (kind === 'unkind') {
    fish.acuteStress = clamp01(fish.acuteStress + 0.08);
    b.counts.unkind += 1;
    return;
  }
  if (joke) {
    L.buckets.play[idx] += 1;
    b.counts.jokes += 1;
  } else if (kind === 'kind') {
    L.buckets.kind[idx] += 1;
    b.counts.kind += 1;
  }
  // Being written to at all, kindly or plainly, warms the bond a little.
  fish.bond = clamp01(fish.bond + 0.01);
};

// ------------------------------------------------------------ the clock

/** Whether the water is foul enough for the fish to notice. */
const foulNow = (s: WorldState): boolean => s.warnings.ammonia || s.warnings.nitrite || s.water.ammonia > 0.5 || s.water.nitrite > 1;

/**
 * Called by the world as the clock runs. While the owner is away the fish puts in what it wrote by
 * itself. It notices what it lives through that may move it to write unprompted: its first leap,
 * something new in the tank, foul water, its owner back after a long absence; an urge lapses after
 * some hours. Nothing here is random.
 */
export const stepBottle = (s: WorldState, ownerPresent: boolean): { wrote: boolean } => {
  const b = bottleOf(s);
  const fish = s.fish;
  if (!fish?.alive) {
    b.outbox = null;
    b.urge = null;
    b.seen.leaps = 0;
    return { wrote: false };
  }
  let wrote = false;
  if (!ownerPresent && outboxReady(s)) wrote = fishWrites(s);
  const seen = b.seen;
  const urge = (why: UrgeKind) => {
    b.urge = { why, t: s.simTime };
  };
  if (fish.habits.leaps > seen.leaps) {
    if (seen.leaps === 0) urge('leap');
    seen.leaps = fish.habits.leaps;
  }
  const decorAt = s.ledger.lastDecorAt ?? 0;
  if (decorAt > seen.decorAt) {
    urge('decor');
    seen.decorAt = decorAt;
  }
  const foul = foulNow(s);
  if (foul && !seen.foul) urge('foul');
  seen.foul = foul;
  if (ownerPresent) {
    if (s.simTime - seen.ownerAt > ABSENCE_MS) urge('absence');
    seen.ownerAt = s.simTime;
  }
  if (b.urge && s.simTime - b.urge.t > URGE_MS) b.urge = null;
  return { wrote };
};

// ------------------------------------------------------------ marks made by code

/**
 * The mark a fish without a mind draws, chosen by code from how it is: for an unprompted note, from
 * what moved it; in answer, from its hunger, the hour, its ease and its bond.
 */
export const codeMark = (s: WorldState, why: UrgeKind | null = null): MarkName => {
  const fish = s.fish!;
  if (why === 'leap') return 'star';
  if (why === 'decor') return 'question';
  if (why === 'foul') return 'cloud';
  if (why === 'absence') return fish.bond > 0.4 ? 'heart' : 'question';
  const h = (((s.simTime / 3_600_000 + s.tzOffsetMin / 60) % 24) + 24) % 24;
  if (hungerOf(fish, s.ledger) > 0.6) return 'crumb';
  if (fish.health < 0.6 || fish.stress + fish.acuteStress > 0.5) return 'cloud';
  if (h < 8 || h >= 20) return 'moon';
  if (fish.bond > 0.5) return 'heart';
  if (fish.traits.playfulness > 0.6) return 'bubble';
  return Math.floor(s.simTime / 3_600_000) % 2 ? 'sun' : 'fish';
};

/** Each mark drawn on a 9 by 9 grid: '#' ink, '.' clear. Shown large on the sheet. */
export const MARKS: Record<MarkName, string[]> = {
  heart: ['.........', '.##...##.', '####.####', '#########', '#########', '.#######.', '..#####..', '...###...', '....#....'],
  bubble: ['..#####..', '.#.....#.', '#..##...#', '#.#.....#', '#.......#', '#.......#', '#.......#', '.#.....#.', '..#####..'],
  crumb: ['.........', '....##...', '...####..', '....##...', '.##......', '####..##.', '.##..####', '......##.', '.........'],
  sun: ['#...#...#', '.#..#..#.', '...###...', '..#####..', '#########', '..#####..', '...###...', '.#..#..#.', '#...#...#'],
  moon: ['..####...', '.###.....', '###......', '###......', '###......', '###......', '###......', '.###.....', '..####...'],
  fish: ['.........', '.........', '...###..#', '.######.#', '#.#######', '.######.#', '...###..#', '.........', '.........'],
  wave: ['.........', '..##.....', '.#..#...#', '#....###.', '.........', '..##.....', '.#..#...#', '#....###.', '.........'],
  question: ['..####...', '.##..##..', '.....##..', '....##...', '...##....', '...##....', '.........', '...##....', '...##....'],
  leaf: ['......###', '....#####', '...##.###', '..##.###.', '.##.###..', '.#.###...', '.####....', '#........', '.........'],
  star: ['....#....', '....#....', '...###...', '#########', '.#######.', '..#####..', '..##.##..', '.##...##.', '##.....##'],
  cloud: ['.........', '...###...', '..#...##.', '.#......#', '#.......#', '#.......#', '.#######.', '..#.#.#..', '.#.#.#...'],
};

// ------------------------------------------------------------ for the developer report

/** A copy of the bottle with its words replaced by how many characters they had, for anything that shows the whole state. */
export const maskBottle = (b: unknown): unknown => {
  if (!b || typeof b !== 'object') return b;
  const x = b as Bottle;
  const hide = <T extends { text?: string }>(m: T | null): T | null => (m && typeof m.text === 'string' ? { ...m, text: `[${m.text.length} CHARACTERS]` } : m);
  return { ...x, message: hide(x.message), outbox: hide(x.outbox) };
};

/** The bottle in the developer report: counts and the stage's limits, never the words. */
export const bottleReportLines = (s: WorldState, stage: number | null): { label: string; value?: string; note?: string }[] => {
  const b = bottleOf(s);
  const c = b.counts;
  const now = b.message ? (b.message.from === 'owner' ? "THE OWNER'S MESSAGE WAITS FOR THE FISH" : `A ${b.message.mark ? 'MARK' : 'MESSAGE'} FROM THE FISH WAITS`) : 'EMPTY';
  const lines = [
    {
      label: 'BOTTLE',
      value: `${c.ownerWrote} IN, ${c.fishWrote} OUT`,
      note:
        `NOW ${now}${b.outbox ? '; THE FISH HAS SOMETHING TO PUT IN' : ''}. THE OWNER WROTE ${c.ownerWrote}, THE FISH READ ${c.fishRead}; ` +
        `THE FISH WROTE ${c.fishWrote} (${c.unprompted} UNPROMPTED), THE OWNER READ ${c.ownerRead}. ` +
        `REPLIES WITHHELD ${c.withheld}, ANSWERS UNUSABLE ${c.unclear}. JUDGED KIND ${c.kind}, JOKES ${c.jokes}, UNKIND ${c.unkind}. ` +
        `CLOSING WARNINGS ${b.warned} OF ${WARNINGS}. THE WORDS ARE NEVER SHOWN HERE.`,
    },
  ];
  if (stage !== null) {
    const lim = limitsFor(stage);
    lines.push({ label: 'BOTTLE STAGE', value: lim.name, note: lim.writes === 'words' ? `UP TO ${lim.words} WORDS, ${lim.chars} CHARACTERS.` : `${lim.describe.toUpperCase()}.` });
  }
  return lines;
};
