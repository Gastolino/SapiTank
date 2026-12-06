/**
 * Whether sound is on, remembered on this device in local storage, never in
 * the world save: the same tank can be heard on a phone and kept quiet on a
 * computer. It is on unless the owner turned it off.
 */
export const SOUND_KEY = 'sapitank.sound';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export const readSoundSetting = (store: Store | null): boolean => {
  try {
    return store?.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
};

export const writeSoundSetting = (store: Store | null, on: boolean): void => {
  try {
    store?.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    // A browser that keeps nothing forgets the choice when the page closes.
  }
};

/** The device's own storage, or null where the browser refuses it, as sandboxed frames do. */
export const deviceStore = (): Store | null => {
  try {
    const s = globalThis.localStorage;
    s.getItem(SOUND_KEY);
    return s;
  } catch {
    return null;
  }
};

/**
 * The owner's levels, 0 to 1, kept on this device like the SOUND setting: the
 * whole tank, and each group of sounds on its own. The game's own balance
 * already sits under these; 1 leaves a group as the game balances it.
 */
export interface SoundMix {
  master: number;
  fish: number;
  bubbles: number;
  water: number;
  things: number;
  games: number;
  glass: number;
}

export const SOUND_MIX_KEY = 'sapitank.sound.mix';

export const DEFAULT_MIX: Readonly<SoundMix> = { master: 0.6, fish: 1, bubbles: 1, water: 1, things: 1, games: 1, glass: 1 };

/** The three steps the KIT panel's SOUND row cycles through after OFF, as overall levels. */
export const LEVEL_STEPS = [
  { word: 'LOW', master: 0.3 },
  { word: 'MEDIUM', master: 0.6 },
  { word: 'HIGH', master: 1 },
] as const;

export type LevelWord = 'OFF' | (typeof LEVEL_STEPS)[number]['word'];

/** The step nearest an overall level, for the KIT row. */
export const levelWord = (on: boolean, master: number): LevelWord => {
  if (!on || master <= 0) return 'OFF';
  let best: (typeof LEVEL_STEPS)[number] = LEVEL_STEPS[0];
  for (const s of LEVEL_STEPS) if (Math.abs(s.master - master) < Math.abs(best.master - master)) best = s;
  return best.word;
};

const unit = (v: unknown, def: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : def);

/** Reads a stored mix, keeping each level within 0 to 1 and falling back to the default for anything missing or broken. */
export const parseMix = (raw: string | null | undefined): SoundMix => {
  let j: Record<string, unknown> = {};
  try {
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (v && typeof v === 'object' && !Array.isArray(v)) j = v as Record<string, unknown>;
  } catch {
    // A broken value is the default.
  }
  const out = { ...DEFAULT_MIX };
  for (const k of Object.keys(DEFAULT_MIX) as (keyof SoundMix)[]) out[k] = unit(j[k], DEFAULT_MIX[k]);
  return out;
};

export const readMix = (store: Store | null): SoundMix => {
  try {
    return parseMix(store?.getItem(SOUND_MIX_KEY));
  } catch {
    return { ...DEFAULT_MIX };
  }
};

export const writeMix = (store: Store | null, mix: SoundMix): void => {
  try {
    store?.setItem(SOUND_MIX_KEY, JSON.stringify(mix));
  } catch {
    // As above: a browser that keeps nothing forgets it.
  }
};
