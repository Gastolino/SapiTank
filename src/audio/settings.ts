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
