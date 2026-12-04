import { advance, createWorld, freshSeed } from './world';
import { needDaily } from './biology';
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

/**
 * Fills in fields that older saves lack, so a tank saved by an earlier build
 * keeps living instead of starting over.
 */
export const migrate = (state: WorldState): WorldState => {
  const s = state as WorldState & Record<string, unknown>;
  const L = s.ledger as WorldState['ledger'] & Record<string, unknown>;
  L.feedFx ??= 0.5;
  L.lastMealReward ??= -1e15;
  L.foodDropped ??= 0;
  L.foodEaten ??= 0;
  L.foodRotted ??= 0;
  s.warnings ??= { ammonia: false, nitrite: false, nitrate: false, algae: false };
  s.careLog ??= [];
  s.history ??= [];
  s.historyHour ??= Math.floor(s.simTime / 3_600_000);
  s.debug ??= { enrichmentOverride: null, autoCare: null };
  if (s.fish) {
    const f = s.fish as WorldState['fish'] & Record<string, unknown>;
    f!.needRolling ??= needDaily(f!.growth);
  }
  return state;
};

export const loadOrCreate = (storage: Storage, nowMs = Date.now()): LoadResult => {
  const raw = storage.getItem(KEY);
  if (raw) {
    try {
      const file = JSON.parse(raw) as SaveFile;
      if (file.state?.version === 1) {
        const state = migrate(file.state);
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
