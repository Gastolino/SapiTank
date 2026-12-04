/**
 * Flagged moments: when a tester sees something worth reporting, a flag
 * captures what the fish was doing at that instant, and an optional note says
 * what the tester noticed. Flags live in the browser, apart from the world,
 * because they describe the test, not the tank.
 */
import type { Brain } from '../creature/brain';
import type { FishBody } from '../creature/body';
import { lengthFor, hungerOf } from '../world/biology';
import type { WorldState } from '../world/types';
import { effectiveStress, nightness } from '../world/world';

export interface FlagSnapshot {
  behaviour: string;
  /** The behaviours before this one, oldest first. */
  recent: string[];
  scores: { id: string; score: number }[];
  drives: { tired: number; curious: number; afraid: number };
  /** Head position as fractions of the tank: 0,0 is the top left. */
  fx: number;
  fy: number;
  /** Speed in body lengths per second. */
  speedBl: number;
  stage: string | null;
  lengthPx: number | null;
  growth: number | null;
  health: number | null;
  stress: number | null;
  hunger: number | null;
  bond: number | null;
  water: { ammonia: number; nitrite: number; nitrate: number; algae: number };
  night: number;
  pellets: number;
  game: boolean;
  speed: number;
}

export interface Flag {
  id: number;
  realTime: number;
  simTime: number;
  note: string;
  snap: FlagSnapshot;
}

const KEY = 'sapitank.dev.flags';
const MAX_FLAGS = 40;

const r2 = (v: number): number => Math.round(v * 100) / 100;

export const takeSnapshot = (
  world: WorldState,
  brain: Brain | null,
  body: FishBody | null,
  tankSize: { w: number; h: number },
  speed: number,
  game: boolean,
): FlagSnapshot => {
  const fish = world.fish;
  const alive = !!fish?.alive;
  return {
    behaviour: brain && body ? brain.current : fish ? 'none' : 'egg',
    recent: brain ? brain.history.slice(-7, -1).map((h) => h.id) : [],
    scores: brain ? brain.lastScores.slice(0, 3).map((x) => ({ id: x.id, score: r2(x.score) })) : [],
    drives: brain ? { tired: r2(brain.fatigue), curious: r2(brain.curiosity), afraid: r2(brain.fear) } : { tired: 0, curious: 0, afraid: 0 },
    fx: body ? r2(body.x / Math.max(1, tankSize.w)) : 0,
    fy: body ? r2(body.y / Math.max(1, tankSize.h)) : 0,
    speedBl: body ? r2(body.speed / Math.max(1, body.length)) : 0,
    stage: fish ? fish.stage : null,
    lengthPx: fish ? Math.round(lengthFor(fish.growth)) : null,
    growth: fish ? r2(fish.growth) : null,
    health: alive ? r2(fish!.health) : null,
    stress: alive ? r2(effectiveStress(fish!)) : null,
    hunger: alive ? r2(hungerOf(fish!, world.ledger)) : null,
    bond: fish ? r2(fish.bond) : null,
    water: {
      ammonia: r2(world.water.ammonia),
      nitrite: r2(world.water.nitrite),
      nitrate: r2(world.water.nitrate),
      algae: r2(world.water.algae),
    },
    night: r2(nightness(world)),
    pellets: world.pellets.length,
    game,
    speed,
  };
};

export class FlagStore {
  private flags: Flag[] = [];

  constructor(private storage: Storage) {
    try {
      const raw = storage.getItem(KEY);
      const parsed = raw ? (JSON.parse(raw) as Flag[]) : [];
      if (Array.isArray(parsed)) this.flags = parsed.filter((f) => f && typeof f.id === 'number' && f.snap);
    } catch {
      this.flags = [];
    }
  }

  get list(): readonly Flag[] {
    return this.flags;
  }

  add(snap: FlagSnapshot, simTime: number, realTime: number): Flag {
    const id = (this.flags[this.flags.length - 1]?.id ?? 0) + 1;
    const flag: Flag = { id, realTime, simTime, note: '', snap };
    this.flags.push(flag);
    if (this.flags.length > MAX_FLAGS) this.flags.splice(0, this.flags.length - MAX_FLAGS);
    this.save();
    return flag;
  }

  setNote(id: number, note: string): void {
    const f = this.flags.find((x) => x.id === id);
    if (!f) return;
    f.note = note.trim().slice(0, 280);
    this.save();
  }

  clear(): void {
    this.flags = [];
    this.save();
  }

  private save(): void {
    try {
      this.storage.setItem(KEY, JSON.stringify(this.flags));
    } catch {
      // Storage refused: the flags last until the page closes.
    }
  }
}
