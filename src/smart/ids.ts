/**
 * The kinds of "smart" wished things: things that take something from the
 * owner's world, such as a radio tuned to a station, a TV showing stills from
 * videos, or a picture frame holding a picture. This file is plain data, so the
 * world, the question to Claude and the tests share it; each kind's behaviour
 * lives in its own adapter in this folder, listed in registry.ts.
 *
 * Adding a kind means writing its adapter, adding it to the registry, and
 * adding its id here, with the words that describe it to Claude and the
 * keywords code reads from a thing's name.
 */
import type { WishKind } from '../world/types';

export const SMART_IDS = ['radio', 'screen', 'frame', 'board', 'letterbox'] as const;
export type SmartId = (typeof SMART_IDS)[number];

/** What each kind is, in words for the question to Claude. */
export const SMART_WORDS: Record<SmartId, string> = {
  radio: 'a radio, which plays a station the owner tunes it to',
  screen: 'a TV or a screen, which shows stills from videos the owner links',
  frame: 'a picture frame, a poster or a painting, which shows a picture the owner links',
  board: "a notice board, a calendar or a planner, which shows the shape of the owner's day from their linked calendar",
  letterbox: "a letterbox or a mailbox, which holds a letter for each unread conversation in the owner's linked inbox",
};

/** Words in a thing's name that make it smart, most telling first. */
const KEYWORDS: [RegExp, SmartId][] = [
  [/\bnotice ?boards?\b|\bcork ?boards?\b|\bcalendars?\b|\bplanners?\b|\bdiar(?:y|ies)\b|\bschedules?\b/, 'board'],
  [/\bletter ?box(?:es)?\b|\bmail ?box(?:es)?\b|\bpost ?box(?:es)?\b|\binbox(?:es)?\b/, 'letterbox'],
  [/\bradios?\b|\bwireless\b|\bboom ?box(?:es)?\b|\btransistor\b/, 'radio'],
  [/\btvs?\b|\btelevisions?\b|\btelly\b|\bscreens?\b|\bmonitors?\b|\bcinemas?\b|\bprojectors?\b/, 'screen'],
  [/\bpictures?\b|\bphotos?\b|\bphotographs?\b|\bpaintings?\b|\bposters?\b|\bframes?\b|\bportraits?\b/, 'frame'],
];

/** What smart state a wished thing keeps in the save: its kind, the source its adapter parsed, and whether the owner switched it off. */
export interface SmartState {
  kind: SmartId;
  /** The adapter's own typed source, checked again by the adapter whenever it is read. */
  source?: unknown;
  /** The owner switched it off. */
  off?: boolean;
}

/** Only things that stand in the tank or hang on its glass can be smart. */
const canBeSmart = (kind: WishKind): boolean => kind === 'decor' || kind === 'thing';

/**
 * Reads the smart kind a mind chose: an id from the list, or "none". Undefined
 * means the mind gave nothing usable, so code picks one from the name; null
 * means none.
 */
export const validSmart = (raw: unknown, kind: WishKind): SmartId | null | undefined => {
  if (typeof raw !== 'string') return undefined;
  const t = raw.trim().toLowerCase();
  if (t === 'none') return null;
  const id = SMART_IDS.find((x) => x === t);
  if (!id) return undefined;
  return canBeSmart(kind) ? id : null;
};

/** The smart kind code gives a thing from its name, where the mind chose none it may use, and for things saved before smart things existed. */
export const keywordSmart = (words: string, kind: WishKind): SmartId | null => {
  if (!canBeSmart(kind)) return null;
  const t = words.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ');
  return KEYWORDS.find(([re]) => re.test(t))?.[1] ?? null;
};
