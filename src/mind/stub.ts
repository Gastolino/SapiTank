/**
 * A stand-in for Claude on a developer's own computer, where the page cannot
 * reach it. It reads the offer back out of the same prompt Claude would get
 * and answers in the same JSON, from a small library of things drawn by hand,
 * so the whole path from prompt to world runs as it does with Claude. The
 * page uses it only in development, or with ?mind=stub in the address.
 */
import type { WishKind } from '../world/types';
import type { SampleFn } from './link';
import { keywordSound } from '../audio/presets';
import { keywordSmart } from '../smart/ids';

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

/** The stand-in, shaped like the sample capability: it thinks for a moment, and stops when asked to. */
export const stubSample: SampleFn = {
  json: (input, opts) =>
    new Promise((resolve, reject) => {
      const signal = opts?.signal;
      if (signal?.aborted) {
        reject({ code: 'cancelled', message: 'aborted' });
        return;
      }
      const timer = setTimeout(() => resolve(stubJudge(String(input))), 700);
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
