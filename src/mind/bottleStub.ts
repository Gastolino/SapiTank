/**
 * The stand-in for Claude's side of the message bottle, on a developer's own
 * computer (or with ?mind=stub). It reads the bottle question as Claude would
 * get it and answers in the same JSON: a simple guess at whether the message
 * was kind, a joke or unkind, from a few keywords, and a short reply chosen
 * from a fixed set for the fish's stage, the same for the same message. Now
 * and then it chooses not to answer, as the fish may.
 */
import { BOTTLE_TAG } from './bottle';

const KIND = /\b(love|loves|thank|thanks|good|nice|cute|beautiful|sweet|miss|hug|hugs|friend|happy|great|lovely|proud|wonderful|dear|kind)\b/i;
const UNKIND = /\b(hate|stupid|ugly|dumb|idiot|shut up|boring|worthless|disgusting|useless|kill)\b/i;
const JOKE = /\b(haha|ha ha|lol|joke|knock knock|why did|pun|funny|hehe)\b|[:;]-?\)/i;

const STAGES = ['SILENT', 'MARKS', 'WORDS', 'SENTENCES', 'LETTERS'] as const;
type StageName = (typeof STAGES)[number];

const hash = (text: string): number => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
};

type Tone = 'kind' | 'joke' | 'unkind' | 'plain';

const REPLIES: Record<'WORDS' | 'SENTENCES' | 'LETTERS', Record<Tone, string[]>> = {
  WORDS: {
    kind: ['YOU TOO', 'WARM WATER', 'GLAD. VERY GLAD.'],
    joke: ['BLUB BLUB HA', 'SILLY YOU'],
    unkind: ['NO.'],
    plain: ['I READ IT', 'HELLO UP THERE', 'MORE FLAKES?', 'BUBBLES, YES'],
  },
  SENTENCES: {
    kind: ['I READ IT TWICE. THE WATER FEELS WARMER TODAY.', 'I LIKE IT WHEN YOU WRITE. I SWAM SLOWLY PAST THE GLASS FOR YOU.'],
    joke: ['THAT MADE MY FINS SHAKE. IS THAT WHAT LAUGHING IS?'],
    unkind: ['I WILL BE AT THE BACK FOR A WHILE.'],
    plain: ['I FOUND YOUR PAPER BY THE GRAVEL. THE LIGHT IS GOOD TODAY.', 'I AM HERE. THE BUBBLES ARE LOUD, BUT I HEARD YOU.'],
  },
  LETTERS: {
    kind: [
      'DEAR YOU,\nI READ YOUR PAPER SLOWLY, THEN AGAIN. THE GRAVEL WAS WARM WHERE THE LIGHT FELL, AND I LAY THERE A LONG TIME THINKING OF IT.\n\nI DO NOT KNOW WHAT IS ABOVE THE WATER. BUT I KNOW WHEN YOU ARE THERE.',
    ],
    joke: ['DEAR YOU,\nI TOLD YOUR JOKE TO THE SNAIL. IT WENT INTO ITS SHELL. I THINK THAT MEANS IT LAUGHED.\n\nWRITE ANOTHER.'],
    unkind: ['I READ IT. I WENT TO THE BACK OF THE TANK, WHERE IT IS DARK AND QUIET.'],
    plain: ['DEAR YOU,\nTODAY THE BUBBLES CAME UP IN THREES. A SNAIL CLIMBED THE GLASS AND FELL OFF. I WATCHED ALL OF IT.\n\nTHAT IS MY NEWS.'],
  },
};

const MARK_FOR: Record<Tone, string[]> = { kind: ['heart'], joke: ['bubble'], unkind: ['cloud'], plain: ['fish', 'sun', 'wave', 'question'] };

const UNPROMPTED: Record<string, { mark: string; WORDS: string; SENTENCES: string; LETTERS: string }> = {
  leap: {
    mark: 'star',
    WORDS: 'I SAW THE SKY',
    SENTENCES: 'I JUMPED OUT OF THE WATER TODAY. THE AIR IS BRIGHT AND THIN UP THERE.',
    LETTERS: 'DEAR YOU,\nTODAY I WENT UP THROUGH THE TOP OF THE WATER. FOR A MOMENT THERE WAS NOTHING AROUND ME AT ALL.\n\nI CAME BACK. I THINK I WILL GO AGAIN.',
  },
  decor: {
    mark: 'question',
    WORDS: 'SOMETHING NEW!',
    SENTENCES: 'THERE IS SOMETHING NEW IN HERE. I WENT TO LOOK AT IT TWICE.',
    LETTERS: 'DEAR YOU,\nSOMETHING NEW CAME INTO THE TANK. I SWAM ROUND IT AND NOSED IT. IT DOES NOT SWIM. I LIKE IT ANYWAY.',
  },
  foul: {
    mark: 'cloud',
    WORDS: 'WATER TASTES BAD',
    SENTENCES: 'THE WATER TASTES SOUR TODAY. I KEEP NEAR THE TOP.',
    LETTERS: 'DEAR YOU,\nTHE WATER HAS GONE CLOUDY AND SOUR. IT STINGS MY GILLS. I AM WAITING FOR IT TO BE CLEAN AGAIN.',
  },
  absence: {
    mark: 'heart',
    WORDS: 'YOU CAME BACK',
    SENTENCES: 'YOU WERE GONE A LONG TIME. I WATCHED THE GLASS.',
    LETTERS: 'DEAR YOU,\nYOU WERE AWAY FOR DAYS. I SWAM TO THE GLASS EACH MORNING AND YOU WERE NOT THERE.\n\nYOU ARE NOW. THAT IS GOOD.',
  },
};

/** The words the question uses for what moved the fish, to tell them apart. */
const WHY_WORDS: Record<string, string> = {
  leap: 'it leapt out of the water',
  decor: 'something new was put in its tank',
  foul: 'its water has turned foul',
  absence: 'its owner has come back',
};

/** Whether a question is about the message bottle, rather than a wish. */
export const isBottlePrompt = (prompt: string): boolean => prompt.includes(`\n${BOTTLE_TAG}.\n`);

/** The stand-in's answer to a bottle question, in the JSON Claude is asked for. */
export const stubBottle = (prompt: string): unknown => {
  const stage: StageName = (STAGES.find((n) => prompt.includes(`What this fish can write now (${n})`)) ?? 'SILENT') as StageName;
  const line = /^MESSAGE: (".*")$/m.exec(prompt);
  if (!line) {
    const why = Object.keys(UNPROMPTED).find((k) => prompt.includes(`if it wants to: ${WHY_WORDS[k]}`)) ?? 'decor';
    const note = UNPROMPTED[why];
    if (stage === 'SILENT') return { thought: 'Too small to write.', reply: null };
    if (stage === 'MARKS') return { thought: 'I will leave a mark.', reply: null, mark: note.mark };
    return { thought: 'I want to tell someone.', reply: note[stage] };
  }
  let message = '';
  try {
    message = String(JSON.parse(line[1]));
  } catch {
    message = '';
  }
  const tone: Tone = UNKIND.test(message) ? 'unkind' : JOKE.test(message) ? 'joke' : KIND.test(message) ? 'kind' : 'plain';
  const judged = { thought: 'The stand-in thinks simply.', kind: tone === 'unkind' ? 'unkind' : tone === 'kind' ? 'kind' : 'neutral', joke: tone === 'joke' };
  const h = hash(message);
  // Now and then it keeps to itself, and more often after unkind words.
  const silent = stage === 'SILENT' || h % 7 === 0 || (tone === 'unkind' && h % 2 === 0);
  if (stage === 'MARKS') {
    const marks = MARK_FOR[tone];
    return { ...judged, reply: null, mark: silent ? null : marks[h % marks.length] };
  }
  if (silent) return { ...judged, reply: null };
  const list = REPLIES[stage as 'WORDS' | 'SENTENCES' | 'LETTERS'][tone];
  return { ...judged, reply: list[h % list.length] };
};
