/**
 * A stand-in for Claude on a developer's own computer, where the page cannot
 * reach it. It reads the offer back out of the same prompt Claude would get
 * and answers in the same JSON: for a thing in the tank's own library (see
 * art/library.ts), by the words that entry goes by, it names the entry's id,
 * as Claude does; for a few things that are not, it draws them in shapes, as
 * Claude would, so both paths from prompt to world run as they do with
 * Claude. The page uses it only in development, or with ?mind=stub in the
 * address.
 */
import type { GameEnd, TeachRole, ToyKind, WishKind } from '../world/types';
import type { SampleFn } from './link';
import { keywordSound } from '../audio/presets';
import { keywordSmart } from '../smart/ids';
import { isBottlePrompt, stubBottle } from './bottleStub';
import { LIBRARY } from '../art/library';
import type { ArtEntry } from '../art/library';
import { matchScore, plainWords } from '../art/choose';
import { hasDoor } from '../art/shapes';
import { coralFromWords } from '../art/coral';
import type { Shape } from '../art/shapes';

/** Things the library does not hold, drawn by the stand-in in shapes in the house style, in the box 100 wide. */
interface Drawn {
  words: string[];
  kind: WishKind;
  h: number;
  shapes: Shape[];
}

const DRAWN: Drawn[] = [
  {
    words: ['balloon', 'party balloon'],
    kind: 'game',
    h: 100,
    shapes: [
      { l: [[50, 76], [44, 86], [54, 94], [48, 99]] },
      { p: [[43, 78], [57, 78], [50, 70]], f: 'light' },
      { e: [50, 38, 30, 34], f: 'light' },
      { l: [[33, 30], [37, 18]], f: 'dark' },
    ],
  },
  {
    words: ['music box', 'musicbox', 'jewellery box', 'jewelry box'],
    kind: 'decor',
    h: 80,
    shapes: [
      { l: [[94, 52], [99, 52], [99, 62]] },
      { r: [6, 34, 86, 44], f: 'lines' },
      { p: [[2, 34], [10, 18], [88, 18], [96, 34]], f: 'light' },
      { r: [42, 46, 14, 14], f: 'dark' },
      { e: [50, 8, 6, 8], f: 'light' },
      { l: [[50, 16], [50, 20]] },
    ],
  },
  {
    words: ['wind chime', 'windchime', 'wind chimes'],
    kind: 'thing',
    h: 100,
    shapes: [
      { l: [[50, 2], [50, 10]] },
      { l: [[24, 14], [24, 26]] },
      { l: [[40, 14], [40, 22]] },
      { l: [[60, 14], [60, 30]] },
      { l: [[76, 14], [76, 20]] },
      { l: [[50, 14], [50, 70]] },
      { r: [14, 8, 72, 7], f: 'light' },
      { r: [20, 26, 8, 50], f: 'dark' },
      { r: [36, 22, 8, 40], f: 'dark' },
      { r: [56, 30, 8, 46], f: 'dark' },
      { r: [72, 20, 8, 36], f: 'dark' },
      { e: [50, 82, 9, 12], f: 'light' },
    ],
  },
  {
    words: ['banana', 'plantain'],
    kind: 'food',
    h: 70,
    shapes: [
      { p: [[6, 22], [14, 42], [34, 58], [60, 62], [86, 52], [98, 36], [84, 40], [60, 46], [36, 42], [18, 28]], f: 'light' },
      { l: [[16, 32], [36, 48], [62, 52], [86, 44]], f: 'dark' },
      { l: [[6, 22], [2, 14]], w: 6 },
    ],
  },
  {
    words: ['submarine', 'sub', 'yellow submarine'],
    kind: 'decor',
    h: 70,
    shapes: [
      { l: [[56, 22], [56, 6], [66, 6]], w: 4 },
      { p: [[4, 40], [0, 26], [10, 32]], f: 'light' },
      { r: [40, 16, 28, 18], f: 'dark' },
      { e: [52, 46, 44, 22], f: 'dark' },
      { e: [80, 44, 5, 5], f: 'light' },
      { e: [22, 44, 5, 5], f: 'light' },
      { r: [40, 40, 24, 28], f: 'door' },
    ],
  },
  {
    words: ['guitar', 'ukulele', 'banjo'],
    kind: 'thing',
    h: 100,
    shapes: [
      { r: [46, 2, 10, 14], f: 'light' },
      { r: [48, 14, 6, 40], f: 'dark' },
      { e: [51, 62, 22, 18], f: 'light' },
      { e: [51, 82, 28, 18], f: 'light' },
      { e: [51, 66, 8, 8], f: 'dark', edge: false },
      { r: [40, 84, 22, 5], f: 'dark', edge: false },
      { l: [[51, 16], [51, 82]], f: 'dark' },
    ],
  },
];

/** What the stand-in finds an offer to be: a library entry, or a thing it draws itself, by the longest phrase the offer uses. */
const find = (offer: string): { entry?: ArtEntry; drawn?: Drawn; phrase: string } | null => {
  const words = plainWords(offer);
  let best: { entry?: ArtEntry; drawn?: Drawn; phrase: string } | null = null;
  let score = 0;
  const consider = (phrases: string[], hit: { entry?: ArtEntry; drawn?: Drawn }) => {
    for (const phrase of phrases) {
      const s = matchScore({ id: '', kind: 'food', words: [phrase], art: { h: 100, shapes: [] } }, words);
      if (s > score) {
        score = s;
        best = { ...hit, phrase };
      }
    }
  };
  for (const d of DRAWN) consider(d.words, { drawn: d });
  for (const e of LIBRARY) consider(e.words, { entry: e });
  return best;
};

const LIKES: Record<WishKind, RegExp> = { food: /\bgreedy\b/, game: /\bplayful\b/, decor: /\bshy\b/, thing: /\bcurious\b/ };

/** The stand-in's judgement of the offer in a wish prompt, in the JSON Claude is asked for. */
import { modsEnabled } from '../world/mods';

export const stubJudge = (prompt: string): unknown => {
  const line = /^OFFER: (".*")$/m.exec(prompt);
  let offer = '';
  try {
    offer = line ? String(JSON.parse(line[1])).toLowerCase() : '';
  } catch {
    offer = '';
  }
  // A coral, by the words that name its type, as Claude would choose one; a coral named only as coral is left to code.
  const coral = coralFromWords(offer);
  const found: ReturnType<typeof find> = coral ? { entry: LIBRARY.find((e) => e.id === 'coral')!, phrase: offer.replace(/^(?:an?|the|some)\s+/, '').trim() } : find(offer);
  if (!found) return { understood: false, safe: true };
  const kind = found.entry?.kind ?? found.drawn!.kind;
  const name = found.phrase.toUpperCase();
  const temperament = /^- temperament: (.*)$/m.exec(prompt)?.[1] ?? '';
  const already = /^- it already has: (.*)$/m.exec(prompt)?.[1] ?? '[]';
  // The stand-in thinks simply: a fish takes what suits its temperament, and not what it already has.
  const suits = LIKES[kind].test(temperament);
  const has = already.includes(`"${name}"`);
  const look = found.entry
    ? { art: found.entry.id, home: kind === 'decor' && hasDoor(found.entry.art) }
    : { art: 'none', h: found.drawn!.h, shapes: found.drawn!.shapes.map((s) => ({ ...s })), home: kind === 'decor' && found.drawn!.shapes.some((s) => s.f === 'door') };
  return {
    understood: true,
    safe: true,
    kind,
    thought: has ? 'I have one of these.' : suits ? 'That is just my kind of thing.' : 'Something new. Why not.',
    take: !has && (suits || !/on edge|unwell/.test(prompt)),
    name,
    base: name,
    ...look,
    // The stand-in gives each thing the sound and the smart kind its name suggests, as Claude would choose.
    sound: keywordSound(name, kind),
    smart: keywordSmart(name, kind) ?? 'none',
    ...(coral === 'any' ? {} : { coral: coral ?? 'none' }),
    ...(modsEnabled() && !coral ? stubMod(offer) : {}),
    ...(modsEnabled() && !coral && kind === 'decor' ? stubCompanion(offer) : {}),
    ...(modsEnabled() && kind === 'food' ? stubLive(offer) : {}),
  };
};

/** The stand-in's companion for a small animal offered as a friend, by its name. */
const stubCompanion = (offer: string): { companion?: unknown } => {
  if (/statue|ornament|figure|toy/.test(offer)) return {};
  if (/crab/.test(offer)) return { companion: { animal: 'crab', temper: 'bold', diet: 'leftovers', count: 1 } };
  if (/shrimp|prawn/.test(offer)) return { companion: { animal: 'shrimp', temper: 'busy', diet: 'algae', count: 3 } };
  if (/starfish|sea star/.test(offer)) return { companion: { animal: 'starfish', temper: 'shy', diet: 'algae', count: 1 } };
  if (/seahorse|sea horse|sea dragon/.test(offer)) return { companion: { animal: 'seahorse', temper: 'shy', diet: 'leftovers', count: 1 } };
  if (/beetle|bug/.test(offer)) return { companion: { animal: 'beetle', temper: 'busy', diet: 'leftovers', count: 2 } };
  if (/strider|skater|skimmer/.test(offer)) return { companion: { animal: 'strider', temper: 'shy', diet: 'none', count: 2 } };
  return {};
};

/** The stand-in's live food, by the food's name. */
const stubLive = (offer: string): { live?: string } => {
  if (/mosquito|larva/.test(offer)) return { live: 'larva' };
  if (/blood ?worm|worm|grub/.test(offer)) return { live: 'worm' };
  if (/daphnia|flea|cyclops|brine|artemia|sea monkey|live shrimp/.test(offer)) return { live: 'flea' };
  if (/fly|gnat|cricket|grasshopper/.test(offer)) return { live: 'fly' };
  return {};
};

/**
 * The stand-in's mod for a thing, by words in the offer, as Claude might describe what it does:
 * a lamp glows and calms, a volcano or a chest bubbles, a fan or a pump moves the water, a
 * feeder feeds, a windmill spins, a flag sways, a bell calls the fish when tapped.
 */
const stubMod = (offer: string): { mod?: unknown } => {
  const has = (re: RegExp) => re.test(offer);
  if (has(/lighthouse|beacon/)) return { mod: { glow: 0.6, rules: [{ when: 'night', then: 'flash', seconds: 6 }, { when: 'near', then: 'glow', seconds: 4 }] } };
  if (has(/jelly|medusa/)) return { mod: { motion: { kind: 'bob', speed: 0.4 }, glow: 0.4, rules: [{ when: 'touch', then: 'scare', seconds: 2 }] } };
  if (has(/shipwreck|wreck/)) return { mod: { bubbles: 0.3, appeal: 0.5, rules: [{ when: 'touch', then: 'bubbles', seconds: 4 }] } };
  if (has(/clam|scallop|shell/)) return { mod: { rules: [{ when: 'tap', then: 'feed', seconds: 1 }, { when: 'tap', then: 'jump', seconds: 1 }] } };
  if (has(/octopus|squid|kraken/)) return { mod: { motion: { kind: 'sway', speed: 0.6 }, current: { dir: 'away', strength: 0.4 } } };
  if (has(/skull|bones|skeleton/)) return { mod: { appeal: -0.6, calm: -0.3 } };
  if (has(/lamp|lantern|glow|light|candle/)) return { mod: { glow: 0.8, motion: { kind: 'sway', speed: 0.3 }, calm: 0.6, rules: [{ when: 'near', then: 'flash', seconds: 2 }] } };
  if (has(/volcano|geyser|bubbl/)) return { mod: { bubbles: 0.5, current: { dir: 'up', strength: 0.5 }, rules: [{ when: 'tap', then: 'bubbles', seconds: 4 }] } };
  if (has(/chest|treasure|loot/)) return { mod: { particles: { kind: 'sparkle', amount: 0.3 }, rules: [{ when: 'touch', then: 'bubbles', seconds: 3 }, { when: 'touch', then: 'pearl', seconds: 1 }, { when: 'tap', then: 'jump', seconds: 2 }] } };
  if (has(/clock|watch|timer/)) return { mod: { rules: [{ when: 'every', every: 60, then: 'jump', seconds: 2 }, { when: 'every', every: 60, then: 'sound', seconds: 1 }] } };
  if (has(/castle|palace|fort/)) return { mod: { rules: [{ when: 'night', then: 'glow', seconds: 20 }, { when: 'touch', then: 'sparkle', seconds: 3 }] } };
  if (has(/pagoda|temple|shrine/)) return { mod: { calm: 0.7, particles: { kind: 'sparkle', amount: 0.2 } } };
  if (has(/driftwood|log|root/)) return { mod: { grows: 0.6 } };
  if (has(/anchor/)) return { mod: { cleans: 0.4 } };
  if (has(/poster|map|sign/)) return { mod: { rules: [{ when: 'tap', then: 'dim', seconds: 3 }] } };
  if (has(/fan|pump|propeller|filter/)) return { mod: { motion: { kind: 'spin', speed: 0.7 }, current: { dir: 'right', strength: 0.7 } } };
  if (has(/feeder|dispenser/)) return { mod: { feeds: 30, appeal: 0.6, rules: [{ when: 'tap', then: 'feed', seconds: 1 }] } };
  if (has(/windmill|wheel|spinner|pinwheel/)) return { mod: { motion: { kind: 'spin', speed: 0.5 } } };
  if (has(/flag|plant|weed|kelp/)) return { mod: { motion: { kind: 'sway', speed: 0.5 } } };
  if (has(/bell|chime/)) return { mod: { rules: [{ when: 'tap', then: 'call', seconds: 2 }, { when: 'feeding', then: 'spin', seconds: 2 }] } };
  if (has(/shark|monster|scary/)) return { mod: { appeal: -0.8, calm: -0.5, rules: [{ when: 'near', then: 'scare', seconds: 2 }] } };
  return {};
};

/**
 * The stand-in's answer to a game described in words, in the JSON Claude is asked for. It maps
 * words to parts: ring the bell, a bell, a target or touching to the bell; a ball, a goal, soccer or
 * football to the ball; a hoop, a ring or jumping through to the hoop. Its fish wants to learn
 * unless it seems on edge or unwell, so the answer is the same every time.
 */
export const stubTeachJudge = (prompt: string): unknown => {
  const line = /^DESCRIPTION: (".*")$/m.exec(prompt);
  let d = '';
  try {
    d = line ? String(JSON.parse(line[1])).toLowerCase() : '';
  } catch {
    d = '';
  }
  let toy: ToyKind | null = null;
  if (/\bring(?:s|ing)? the bells?\b/.test(d)) toy = 'bell';
  else if (/\b(?:balls?|goals?|soccer|football)\b/.test(d)) toy = 'ball';
  else if (/\b(?:hoops?|rings?|jump(?:s|ing)? through)\b/.test(d)) toy = 'hoop';
  else if (/\b(?:bells?|targets?|touch(?:es|ing)?)\b/.test(d)) toy = 'bell';
  if (!toy) return { understood: false, thought: 'I do not know that game.' };
  let role: TeachRole;
  if (toy === 'ball') role = /\b(?:pass|passing|together|back and forth|to me)\b/.test(d) ? 'pass' : /\b(?:defend|keeper|goalie|against|block|save)\b/.test(d) ? 'defend' : 'place-goal';
  else if (toy === 'hoop') role = /\b(?:move|moving|anywhere|wherever|drag|place)\b/.test(d) ? 'move' : 'still';
  else role = /\b(?:move|moving|anywhere|wherever|place|hang)\b/.test(d) ? 'move' : 'ring';
  const n = /\b(\d+)\s*(?:points?|goals?|times?|laps?|hoops?|rings?)\b/.exec(d);
  const end: GameEnd = n ? (Number(n[1]) >= 8 ? 'points10' : 'points5') : /\b(?:minute|60)\b/.test(d) ? 'time60' : 'time30';
  const looks = /look: "none", or the exact name of one of these things[^:]*: (\[.*\])\.$/m.exec(prompt);
  let look = 'none';
  try {
    const names = looks ? (JSON.parse(looks[1]) as string[]) : [];
    look = names.find((x) => d.includes(x.toLowerCase())) ?? 'none';
  } catch {
    look = 'none';
  }
  const seems = /^- it seems: (.*)$/m.exec(prompt)?.[1] ?? '';
  const take = !/on edge|unwell/.test(seems);
  return { understood: true, thought: take ? 'A game with you. Yes.' : 'Not now.', take, toy, role, end, look };
};

/** The stand-in, shaped like the sample capability: it thinks for a moment, and stops when asked to. */
export const stubSample: SampleFn = {
  json: (input, opts) =>
    new Promise((resolve, reject) => {
      const signal = opts?.signal;
      if (signal?.aborted) {
        reject({ code: 'cancelled', message: 'aborted' });
        return;
      }
      const prompt = String(input);
      // A question about the message bottle gets the bottle's stand-in, a described game the teaching one; anything else is a wish.
      const timer = setTimeout(
        () => resolve(isBottlePrompt(prompt) ? stubBottle(prompt) : /^DESCRIPTION: /m.test(prompt) ? stubTeachJudge(prompt) : stubJudge(prompt)),
        700,
      );
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject({ code: 'cancelled', message: 'aborted' });
        },
        { once: true },
      );
    }),
};
