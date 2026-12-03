import { advance, createWorld, freshSeed } from './world';
import type { WorldEvent, WorldState } from './types';

const KEY = 'sapitank.world.v1';
/** The longest absence the catch-up simulates; anything longer counts as this much. */
const MAX_CATCH_UP_S = 30 * 86400;

interface SaveFile {
  savedAtReal: number;
  state: WorldState;
}

export interface LoadResult {
  state: WorldState;
  /** Real seconds that passed since the last save, and were simulated. */
  awaySeconds: number;
  /** Events that happened while the owner was away. */
  awayEvents: WorldEvent[];
  fresh: boolean;
}

const tzOffset = (): number => -new Date().getTimezoneOffset();

export const loadOrCreate = (storage: Storage, nowMs = Date.now()): LoadResult => {
  const raw = storage.getItem(KEY);
  if (raw) {
    try {
      const file = JSON.parse(raw) as SaveFile;
      if (file.state?.version === 1) {
        const state = file.state;
        const away = Math.min(MAX_CATCH_UP_S, Math.max(0, (nowMs - file.savedAtReal) / 1000));
        const seqBefore = state.eventSeq;
        advance(state, away, { ownerPresent: false });
        return {
          state,
          awaySeconds: away,
          awayEvents: state.events.filter((e) => e.seq > seqBefore),
          fresh: false,
        };
      }
    } catch {
      // A corrupt save starts a new tank.
    }
  }
  return { state: createWorld(freshSeed(), nowMs, tzOffset()), awaySeconds: 0, awayEvents: [], fresh: true };
};

export const save = (storage: Storage, state: WorldState, nowMs = Date.now()): void => {
  const file: SaveFile = { savedAtReal: nowMs, state };
  storage.setItem(KEY, JSON.stringify(file));
};

export const wipe = (storage: Storage): void => storage.removeItem(KEY);
