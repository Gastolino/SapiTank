/**
 * A stand-in for Claude on a developer's own computer, where the page cannot
 * reach it. It reads the offer back out of the same prompt Claude would get
 * and answers in the same JSON, from a small library of things drawn by hand,
 * so the whole path from prompt to world runs as it does with Claude. The
 * page uses it only in development, or with ?mind=stub in the address.
 */
import type { GameEnd, TeachRole, ToyKind, WishKind } from '../world/types';
import type { SampleFn } from './link';
import { keywordSound } from '../audio/presets';
import { keywordSmart } from '../smart/ids';
import { isBottlePrompt, stubBottle } from './bottleStub';

interface Entry {
  words: RegExp;
  kind: WishKind;
  name: string;
  sprite: string[];
  frame2?: string[];
}

// Longer words come first, so a balloon is never read as a ball.
const LIBRARY: Entry[] = [
  { words: /\bhot ?dogs?\b|\bsausages?\b/, kind: 'food', name: 'HOT DOG', sprite: ['.###.', '#####', '.###.'] },
  { words: /\bcupcakes?\b|\bcakes?\b|\bmuffins?\b/, kind: 'food', name: 'CAKE', sprite: ['..#..', '.###.', '#####', '#.#.#', '#####'] },
  { words: /\bworms?\b/, kind: 'food', name: 'WORM', sprite: ['#..#.', '.##.#', '....#'] },
  { words: /\bshrimps?\b|\bprawns?\b/, kind: 'food', name: 'SHRIMP', sprite: ['.##..', '#..#.', '...##', '..##.'] },
  { words: /\bberr(?:y|ies)\b|\bpeas?\b/, kind: 'food', name: 'BERRY', sprite: ['.#.', '###', '###', '.#.'] },
  {
    words: /\bskulls?\b/,
    kind: 'decor',
    name: 'PIRATE SKULL',
    sprite: ['...######...', '.##########.', '############', '##..####..##', '##..####..##', '############', '####.##.####', '.##########.', '..#oooooo#..', '..#oooooo#..', '..#oooooo#..', '...######...'],
  },
  {
    words: /\bcastles?\b|\btowers?\b/,
    kind: 'decor',
    name: 'CASTLE',
    sprite: ['#.#.##.#.#', '##########', '.########.', '.##.##.##.', '.########.', '.##oooo##.', '.##oooo##.', '.##oooo##.', '.##oooo##.', '##########'],
  },
  { words: /\bshells?\b|\bconch\b/, kind: 'decor', name: 'SHELL', sprite: ['....##..', '..####..', '.##..##.', '##.##.##', '#.#..#.#', '########'] },
  { words: /\bchests?\b|\btreasure\b/, kind: 'decor', name: 'TREASURE CHEST', sprite: ['.########.', '#..#..#..#', '##########', '#...##...#', '#........#', '##########'] },
  { words: /\banchors?\b/, kind: 'decor', name: 'ANCHOR', sprite: ['..###..', '...#...', '.#####.', '...#...', '#..#..#', '##.#.##', '.#####.'] },
  { words: /\bballoons?\b/, kind: 'game', name: 'BALLOON', sprite: ['.###.', '#####', '#####', '.###.', '..#..', '..#..'] },
  { words: /\bballs?\b/, kind: 'game', name: 'BALL', sprite: ['.###.', '##.##', '#.#.#', '##.##', '.###.'] },
  {
    words: /\b(?:tv|tvs|television|televisions|telly|screens?|cartoons?|monitors?|cinemas?|projectors?)\b/,
    kind: 'thing',
    name: 'TELEVISION',
    sprite: ['.##########.', '#..........#', '#.#.#.#.#..#', '#..#.#.#.#.#', '#.#.#.#.#..#', '#..........#', '.##########.', '....#..#....', '...######...'],
    frame2: ['.##########.', '#..........#', '#.########.#', '#..........#', '#.########.#', '#..........#', '.##########.', '....#..#....', '...######...'],
  },
  { words: /\bclocks?\b|\bwatch\b/, kind: 'thing', name: 'CLOCK', sprite: ['..####..', '.#....#.', '#...#..#', '#...##.#', '#......#', '.#....#.', '..####..'] },
  { words: /\bsigns?\b/, kind: 'thing', name: 'SIGN', sprite: ['##########', '#.##.#.#.#', '#........#', '##########', '....##....', '....##....'] },
  {
    words: /\bpictures?\b|\bphotos?\b|\bphotographs?\b|\bpaintings?\b|\bposters?\b|\bframes?\b|\bportraits?\b/,
    kind: 'thing',
    name: 'PICTURE FRAME',
    sprite: ['.##########.', '############', '##........##', '##........##', '##........##', '##........##', '##........##', '############', '.##########.'],
  },
  {
    words: /\bradios?\b|\bwireless\b|\bboom ?box(?:es)?\b/,
    kind: 'thing',
    name: 'RADIO',
    sprite: ['.........#..', '........#...', '.##########.', '#..........#', '#.###..#.#.#', '#.###......#', '#.###.####.#', '#..........#', '.##########.'],
  },
  { words: /\bmusic ?box(?:es)?\b/, kind: 'decor', name: 'MUSIC BOX', sprite: ['.#########.', '#.........#', '###########', '#..#...#..#', '#.........#', '###########'] },
  { words: /\b(?:wind ?)?chimes?\b/, kind: 'thing', name: 'WIND CHIME', sprite: ['..#####..', '....#....', '.#.#.#.#.', '.#.#.#.#.', '.#.#.#.#.', '.#...#...'] },
  { words: /\bbells?\b|\bgongs?\b/, kind: 'decor', name: 'BELL', sprite: ['....##....', '...####...', '..######..', '..######..', '..######..', '.########.', '##########', '....##....'] },
];

const LIKES: Record<WishKind, RegExp> = { food: /\bgreedy\b/, game: /\bplayful\b/, decor: /\bshy\b/, thing: /\bcurious\b/ };

/** The stand-in's judgement of the offer in a wish prompt, in the JSON Claude is asked for. */
export const stubJudge = (prompt: string): unknown => {
  const line = /^OFFER: (".*")$/m.exec(prompt);
  let offer = '';
  try {
    offer = line ? String(JSON.parse(line[1])).toLowerCase() : '';
  } catch {
    offer = '';
  }
  const found = LIBRARY.find((e) => e.words.test(offer));
  if (!found) return { understood: false, safe: true };
  const temperament = /^- temperament: (.*)$/m.exec(prompt)?.[1] ?? '';
  const already = /^- it already has: (.*)$/m.exec(prompt)?.[1] ?? '[]';
  // The stand-in thinks simply: a fish takes what suits its temperament, and not what it already has.
  const suits = LIKES[found.kind].test(temperament);
  const has = already.includes(`"${found.name}"`);
  return {
    understood: true,
    safe: true,
    kind: found.kind,
    thought: has ? 'I have one of these.' : suits ? 'That is just my kind of thing.' : 'Something new. Why not.',
    take: !has && (suits || !/on edge|unwell/.test(prompt)),
    name: found.name,
    base: found.name,
    sprite: [...found.sprite],
    ...(found.frame2 ? { frame2: [...found.frame2] } : {}),
    // The stand-in gives each thing the sound and the smart kind its name suggests, as Claude would choose.
    sound: keywordSound(found.name, found.kind),
    smart: keywordSmart(found.name, found.kind) ?? 'none',
  };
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
