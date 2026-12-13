import { genomeOf } from './genome';
import { SCHEMA, advance, createWorld, freshDay, freshSeed, noHabits, wishHasHole } from './world';
import { clamp01 } from '../util/math';
import { needDaily } from './biology';
import { noAbilities } from './abilities';
import { migrateTaught } from './teach';
import type { WishItem, WorldEvent, WorldState } from './types';
import { SANDBOX } from './sandbox';
import { soundAndSmart } from './wishes';
import { validDrawing } from '../art/shapes';
import { validSound } from '../audio/presets';
import { migrateBottle } from './bottle';
import { migrateFeeds } from './feeds';
import { coralAtBack, stepCorals } from './coral';

/** Where the tank is saved in a browser's storage, and the key the site's server storage keeps on the server. The sandbox keeps its own. */
export const SAVE_KEY = SANDBOX ? 'sapitank.sandbox.v1' : 'sapitank.world.v1';
const KEY = SAVE_KEY;
/** The longest absence the catch-up simulates; anything longer counts as this much. */
const MAX_CATCH_UP_S = 30 * 86400;

interface SaveFile {
  savedAtReal: number;
  state: WorldState;
}

export interface LoadResult {
  state: WorldState;
  /** A save was found but could not be read; it was kept aside rather than lost. */
  unreadable?: boolean;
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
  L.foodVacuumed ??= 0;
  L.foodOver ??= 0;
  L.ammoniaMade ??= 0;
  L.nitrateMade ??= 0;
  L.nitrateTaken ??= 0;
  L.nitrateChanged ??= 0;
  L.waterChanges ??= 0;
  L.accelPresence ??= new Array(24).fill(0);
  L.pearlsEarned ??= {};
  L.pearlsSpent ??= 0;
  s.warnings ??= { ammonia: false, nitrite: false, nitrate: false, algae: false };
  s.careLog ??= [];
  s.lastCareAt ??= {};
  s.history ??= [];
  s.historyHour ??= Math.floor(s.simTime / 3_600_000);
  s.daybook ??= [];
  s.deaths ??= [];
  s.turningPoints ??= [];
  s.debug ??= { enrichmentOverride: null, autoCare: null };
  s.debug.wishesEarly ??= false;
  s.stored ??= [];
  s.wishes ??= [];
  s.wishLog ??= [];
  s.want ??= null;
  for (const w of s.wishes) {
    settleSound(w);
    settleDrawing(w);
    settleCoral(w);
  }
  // A tank from before taught games has none; a game whose parts or name code would not accept is dropped.
  migrateTaught(state);
  // A tank from before the message bottle gets one, empty, at its usual spot.
  migrateBottle(state);
  // Cursors of linked sources: only well-formed ones are kept; a tank from before them has none.
  migrateFeeds(state);
  // A tank from before mounds has none; a mound that is not whole is dropped.
  s.mounds = (Array.isArray(s.mounds) ? s.mounds : []).filter((m) => Number.isFinite(m?.fx) && Number.isFinite(m?.size));
  for (const m of s.mounds) {
    m.z = (m.z ?? 0) > 0.5 ? 1 : 0;
    m.fx = clamp01(m.fx);
    m.size = clamp01(m.size);
  }
  const from = s.schema ?? 1;
  // Every load: layers are whole, a snail's depth is a number, holes stand at the back,
  // and a wished thing whose wish is gone leaves the tank. A save that passed through an
  // older build may have gained plants or snails without these fields.
  for (const p of s.plants) p.z = !p.front && (p.z ?? 0) > 0.5 ? 1 : 0;
  for (const n of s.snails) {
    n.z = Number.isFinite(n.z) ? clamp01(n.z) : 0;
    n.zTarget = (n.zTarget ?? n.z) > 0.5 ? 1 : 0;
  }
  s.decor = s.decor.filter((d) => d.kind !== 'wish' || s.wishes.some((w) => w.id === d.wishId));
  for (const d of s.decor) {
    d.kind ??= 'rock';
    d.z = d.kind === 'cave' || (d.kind === 'wish' && (wishHasHole(state, d.wishId) || coralAtBack(s.wishes.find((w) => w.id === d.wishId)))) ? 1 : (d.z ?? 0) > 0.5 ? 1 : 0;
  }
  // A coral's decoration carries its stage, read again from the clock.
  stepCorals(state);
  // Once, when a save first reaches the layout with depth: its first rock becomes the cave at the back.
  if (from < 2 && !s.decor.some((d) => d.kind === 'cave') && !s.stored.some((i) => i.kind === 'cave')) {
    const first = [...s.decor].filter((d) => d.kind === 'rock').sort((a, b) => a.id - b.id)[0];
    if (first) {
      first.kind = 'cave';
      first.z = 1;
      first.scale = Math.max(1.3, first.scale);
    }
  }
  s.schema = SCHEMA;
  if (s.fish) {
    const f = s.fish as NonNullable<WorldState['fish']> & Record<string, unknown>;
    f.needRolling ??= needDaily(f.growth);
    f.stageLog ??= [{ stage: f.stage, t: f.bornAt }];
    f.eggDays ??= 2;
    f.unwell ??= f.illness.ich > 0.3 || f.illness.finrot > 0.3 || f.illness.swimBladder > 0.3;
    // A fish from before abilities has practised nothing yet; a level that is not a number starts again from nothing.
    const a = (f.abilities ??= noAbilities());
    for (const k of ['speed', 'stamina', 'agility'] as const) a[k] = Number.isFinite(a[k]) ? clamp01(a[k]) : 0;
    const hb = (f.habits ??= noHabits()) as unknown as Record<string, number>;
    for (const [k, v] of Object.entries(noHabits())) hb[k] = Number.isFinite(hb[k]) ? Math.max(0, hb[k]) : v;
  }
  // A genome an older build gave an egg lacks the parts that came later; the egg's seed gives them.
  for (const genes of [s.egg?.genes, s.fish?.genes]) if (genes?.genome) genes.genome = { ...genomeOf(genes) };
  // The day accumulator reads the ledger's counters, so it is filled last.
  L.day ??= freshDay(state);
  L.day.pearls ??= 0;
  return state;
};

/**
 * A wished thing saved before things had sounds and smart kinds gets them from its name, with no new
 * question to Claude. What a save holds is read again: a known preset is held to its ranges, and a
 * preset or a smart kind this build does not know is kept as it is for a later build, and left silent here.
 */
const settleSound = (w: WishItem): void => {
  const given = soundAndSmart(w);
  const raw = w.sound as unknown;
  const known = validSound(raw);
  if (known) w.sound = known;
  else if (!raw || typeof raw !== 'object' || typeof (raw as { preset?: unknown }).preset !== 'string') w.sound = given.sound;
  const smart = w.smart as unknown;
  if (smart === undefined) w.smart = given.smart;
  else if (smart !== null && (typeof smart !== 'object' || typeof (smart as { kind?: unknown }).kind !== 'string')) w.smart = null;
};

/**
 * A wished thing's drawing in shapes is read again on every load, as code reads
 * one from a mind: bounded in shapes, points and numbers, with known fills. One
 * that does not pass is dropped, and the thing is drawn from its sprite, as
 * things from before drawings are. A library id is kept only as a plain word.
 */
const settleDrawing = (w: WishItem): void => {
  const raw = w as WishItem & Record<string, unknown>;
  if (raw.drawing !== undefined) {
    const d = validDrawing(raw.drawing);
    if (d) w.drawing = d;
    else delete raw.drawing;
  }
  if (raw.art !== undefined && !(typeof raw.art === 'string' && /^[a-z0-9-]{1,40}$/.test(raw.art))) delete raw.art;
};

/**
 * A wished coral is read again on every load: its version and its type are
 * kept as they are, so a coral of a version or a type this build does not
 * know waits for a later build and is drawn from its sprite meanwhile; a
 * planting time that is not a number is dropped, and the coral grows from
 * when the fish took it; anything that is not a coral at all is dropped.
 */
const settleCoral = (w: WishItem): void => {
  const raw = w as WishItem & Record<string, unknown>;
  if (raw.coral === undefined) return;
  const c = raw.coral as unknown as Record<string, unknown> | null;
  if (!c || typeof c !== 'object' || Array.isArray(c) || typeof c.v !== 'number' || typeof c.type !== 'string') {
    delete raw.coral;
    return;
  }
  if (c.planted !== undefined && !Number.isFinite(c.planted)) delete c.planted;
};

export const loadOrCreate = (storage: Storage, nowMs = Date.now(), make: (nowMs: number) => WorldState = (t) => createWorld(freshSeed(), t, tzOffset())): LoadResult => {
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
      // A save this build cannot read is kept aside, so a later build can still recover it.
      try {
        storage.setItem(`${KEY}.unreadable`, raw);
      } catch {
        // Without room to keep it, the new tank still starts.
      }
      return { state: make(nowMs), awaySeconds: 0, awayEvents: [], fresh: true, unreadable: true };
    }
  }
  return { state: make(nowMs), awaySeconds: 0, awayEvents: [], fresh: true };
};

export const save = (storage: Storage, state: WorldState, nowMs = Date.now()): void => {
  const file: SaveFile = { savedAtReal: nowMs, state };
  storage.setItem(KEY, JSON.stringify(file));
};

export const wipe = (storage: Storage): void => storage.removeItem(KEY);
