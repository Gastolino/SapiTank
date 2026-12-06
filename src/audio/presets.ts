/**
 * The vocabulary of sounds a wished thing or a decoration may make, with the
 * few numbers each takes and their ranges. It is plain data with no Web Audio
 * in it, so the world, the question to Claude and the tests share it: Claude
 * chooses a preset from this list, code validates what it chose, and anything
 * outside the list becomes a default code picks from the thing's name.
 *
 * Every number is a whole number in a friendly unit (hertz, beats a minute,
 * or a scale of 1 to 10), so the question to Claude carries no decimals.
 */
import type { WishKind } from '../world/types';

export const SOUND_PRESETS = ['bell', 'chime', 'music-box', 'clock', 'creak', 'burble', 'none'] as const;
export type SoundPreset = (typeof SOUND_PRESETS)[number];

/** A preset and its numbers, each within its range. */
export interface WishSound {
  preset: SoundPreset;
  params?: Record<string, number>;
}

export interface ParamSpec {
  min: number;
  max: number;
  def: number;
  /** What the number means, for the question to Claude. */
  what: string;
}

/** Each preset's numbers: their ranges and defaults. A preset without numbers takes none. */
export const PRESET_PARAMS: Record<SoundPreset, Record<string, ParamSpec>> = {
  bell: {
    pitch: { min: 200, max: 1400, def: 660, what: 'hertz' },
    ring: { min: 1, max: 10, def: 6, what: 'how long it rings' },
    bright: { min: 0, max: 10, def: 5, what: 'how bright it is' },
  },
  chime: {
    pitch: { min: 400, max: 1600, def: 880, what: 'hertz of the lowest tube' },
    tubes: { min: 3, max: 6, def: 4, what: 'how many tubes' },
    ring: { min: 1, max: 10, def: 5, what: 'how long they ring' },
  },
  'music-box': {
    pitch: { min: 300, max: 900, def: 520, what: 'hertz of its key note' },
    tempo: { min: 60, max: 150, def: 96, what: 'beats a minute' },
    tune: { min: 0, max: 999, def: 7, what: 'which tune, any number' },
    notes: { min: 6, max: 16, def: 10, what: 'how many notes' },
  },
  clock: {
    rate: { min: 30, max: 120, def: 60, what: 'ticks a minute' },
    pitch: { min: 800, max: 3000, def: 1800, what: 'hertz of the tick' },
  },
  creak: {
    pitch: { min: 120, max: 600, def: 260, what: 'hertz of the wood' },
    length: { min: 1, max: 10, def: 5, what: 'how long it creaks' },
    rough: { min: 0, max: 10, def: 5, what: 'how rough it is' },
  },
  burble: {
    size: { min: 1, max: 10, def: 5, what: 'how big the air pocket is' },
    often: { min: 1, max: 10, def: 4, what: 'how often it lets air out' },
  },
  none: {},
};

/** What each preset is, in words for the question to Claude. */
export const PRESET_WORDS: Record<SoundPreset, string> = {
  bell: 'a struck bell',
  chime: 'wind chimes the fish or the current stirs',
  'music-box': 'a music box playing a short tune now and then',
  clock: 'a ticking clock',
  creak: 'creaking wood, as an old ship or a barrel',
  burble: 'trapped air escaping in bubbles now and then, as a treasure chest or a diver',
  none: 'silent',
};

/** A preset's numbers, each read, rounded and held within its range; a missing or unreadable number takes the default. */
export const presetParams = (preset: SoundPreset, raw?: Record<string, unknown>): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const [k, spec] of Object.entries(PRESET_PARAMS[preset])) {
    const v = raw?.[k];
    out[k] = typeof v === 'number' && Number.isFinite(v) ? Math.min(spec.max, Math.max(spec.min, Math.round(v))) : spec.def;
  }
  return out;
};

/**
 * Reads a sound a mind chose: a preset from the list, as a word or as an
 * object with its numbers alongside. Anything else is null, for code to pick a
 * default instead. Numbers outside their ranges are held to them, and
 * unknown numbers are dropped.
 */
export const validSound = (raw: unknown): WishSound | null => {
  let preset: unknown = raw;
  let nums: Record<string, unknown> | undefined;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>;
    preset = o.preset;
    nums = o.params && typeof o.params === 'object' && !Array.isArray(o.params) ? (o.params as Record<string, unknown>) : o;
  }
  if (typeof preset !== 'string') return null;
  const p = SOUND_PRESETS.find((x) => x === preset.trim().toLowerCase().replace(/[\s_]+/g, '-'));
  if (!p) return null;
  return p === 'none' ? { preset: 'none' } : { preset: p, params: presetParams(p, nums) };
};

/** Words in a thing's name that say how it sounds, most telling first, so a CLOCK TOWER ticks and a BELL BUOY rings. */
const KEYWORDS: [RegExp, SoundPreset][] = [
  [/\bmusic ?box(?:es)?\b|\bmusicbox\b|\bjewell?(?:e?ry)? box\b|\bmusical box\b/, 'music-box'],
  [/\bclocks?\b|\bwatch(?:es)?\b|\bcuckoo\b|\btimer\b|\bhourglass\b/, 'clock'],
  [/\bchimes?\b|\bwind ?chimes?\b|\bglockenspiel\b|\btriangle\b/, 'chime'],
  [/\bbells?\b|\bgongs?\b|\bcowbells?\b|\bbuoy\b/, 'bell'],
  [/\b(?:treasure )?chests?\b|\btreasure\b|\bskulls?\b|\bdivers?\b|\bhelmet\b|\bclams?\b|\boysters?\b|\bvolcano(?:es)?\b|\bbubblers?\b|\bsubmarines?\b|\bamphora\b|\bjars?\b|\bpots?\b|\burns?\b/, 'burble'],
  [/\bships?\b|\bboats?\b|\bwrecks?\b|\bshipwrecks?\b|\bbarrels?\b|\bcasks?\b|\bwooden\b|\blogs?\b|\bdriftwood\b|\bdoors?\b|\bpiers?\b|\bhut\b|\bcabin\b|\btree ?house\b|\brocking chair\b/, 'creak'],
];

/**
 * The sound code gives a thing from its name, where the mind chose none it
 * may use, and for wished things saved before sound existed. Food is silent.
 */
export const keywordSound = (words: string, kind: WishKind): WishSound => {
  if (kind === 'food') return { preset: 'none' };
  const t = words.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ');
  const hit = KEYWORDS.find(([re]) => re.test(t));
  return hit ? { preset: hit[1], params: presetParams(hit[1]) } : { preset: 'none' };
};

/** The lines that describe the presets to Claude. */
export const presetLines = (): string[] =>
  SOUND_PRESETS.map((p) => {
    const nums = Object.entries(PRESET_PARAMS[p]).map(([k, s]) => `${k} ${s.min} to ${s.max} (${s.what})`);
    return `  "${p}": ${PRESET_WORDS[p]}${nums.length ? `; numbers: ${nums.join(', ')}` : ''}`;
  });
