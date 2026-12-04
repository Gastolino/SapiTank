/**
 * What would happen next: copies of the tank run forward for thirty
 * simulated days under three kinds of care, without the owner's visits. The
 * copies run a few days per frame so the page never freezes, and the real
 * tank is never touched.
 */
import { advance, dayIndexOf, hourOfDay } from '../world/world';
import type { WorldState } from '../world/types';

export type Policy = 'alone' | 'fed' | 'kept';

export const POLICIES: { id: Policy; label: string; care: WorldState['debug']['autoCare'] }[] = [
  { id: 'alone', label: 'LEFT ALONE', care: null },
  { id: 'fed', label: 'FED, WATER NEVER CHANGED', care: { feed: true, waterChangeEveryDays: 0 } },
  { id: 'kept', label: 'FED, 30% WATER WEEKLY', care: { feed: true, waterChangeEveryDays: 7 } },
];

export interface ForecastResult {
  policy: Policy;
  label: string;
  daysRun: number;
  /** Days from now until each event, or null if it did not happen. */
  stageDays: Partial<Record<string, number>>;
  deathDay: number | null;
  deathCause: string | null;
  /** Fish that died during the run; each leaves an egg, so a neglected tank can lose several. */
  deaths: number;
  hatchDay: number | null;
  /** Whether the run began with an egg rather than a living fish. */
  startedAsEgg: boolean;
  /** Whether the fish alive at the end hatched during the run, after the first one died. */
  endIsLaterFish: boolean;
  minHealth: number;
  maxNitrate: number;
  maxAmmonia: number;
  firstWarning: { day: number; text: string } | null;
  endStage: string;
  endHealth: number | null;
}

interface Run {
  policy: (typeof POLICIES)[number];
  world: WorldState;
  result: ForecastResult;
  startGeneration: number;
  startEventSeq: number;
}

export class Forecast {
  days = 30;
  runs: Run[] = [];
  startedAtSim = 0;
  done = false;

  get running(): boolean {
    return this.runs.length > 0 && !this.done;
  }

  get progress(): number {
    if (!this.runs.length) return 0;
    return this.runs.reduce((a, r) => a + r.result.daysRun, 0) / (this.runs.length * this.days);
  }

  get results(): ForecastResult[] {
    return this.runs.map((r) => r.result);
  }

  start(world: WorldState, days = 30): void {
    this.days = days;
    this.startedAtSim = world.simTime;
    this.done = false;
    this.runs = POLICIES.map((policy) => {
      const copy = structuredClone(world) as WorldState;
      copy.debug = { ...copy.debug, autoCare: policy.care ? { ...policy.care } : null };
      // Feeding starts at the next usual time (08:00 or 19:00), not at once.
      const h = hourOfDay(copy);
      const d = dayIndexOf(copy);
      copy.ledger.lastAutoFeedSlot = h >= 19 ? d * 2 + 1 : h >= 8 ? d * 2 : d * 2 - 1;
      return {
        policy,
        world: copy,
        startGeneration: copy.generation,
        startEventSeq: copy.eventSeq,
        result: {
          policy: policy.id,
          label: policy.label,
          daysRun: 0,
          stageDays: {},
          deathDay: null,
          deathCause: null,
          deaths: 0,
          hatchDay: null,
          startedAsEgg: !copy.fish?.alive && !!copy.egg,
          endIsLaterFish: false,
          minHealth: copy.fish?.alive ? copy.fish.health : 1,
          maxNitrate: copy.water.nitrate,
          maxAmmonia: copy.water.ammonia,
          firstWarning: null,
          endStage: copy.fish?.alive ? copy.fish.stage : copy.egg ? 'egg' : 'none',
          endHealth: copy.fish?.alive ? copy.fish.health : null,
        },
      };
    });
  }

  /** Runs simulated hours until the time budget for this frame is spent. */
  step(budgetMs = 6): void {
    if (!this.running) return;
    const deadline = performance.now() + budgetMs;
    while (performance.now() < deadline) {
      const run = this.runs.find((r) => r.result.daysRun < this.days);
      if (!run) {
        this.done = true;
        return;
      }
      this.advanceHours(run, 6);
    }
  }

  private advanceHours(run: Run, hours: number): void {
    const w = run.world;
    const r = run.result;
    for (let i = 0; i < hours; i++) {
      const stageBefore = w.fish?.alive ? w.fish.stage : null;
      const hadEgg = !!w.egg;
      advance(w, 3600, { ownerPresent: false });
      const day = (w.simTime - this.startedAtSim) / 86_400_000;
      const firstFish = w.generation === run.startGeneration;
      if (w.fish?.alive) {
        if (firstFish) r.minHealth = Math.min(r.minHealth, w.fish.health);
        if (firstFish && stageBefore && w.fish.stage !== stageBefore && r.stageDays[w.fish.stage] === undefined) r.stageDays[w.fish.stage] = round1(day);
        if (hadEgg && r.hatchDay === null) r.hatchDay = round1(day);
      }
      r.maxNitrate = Math.max(r.maxNitrate, w.water.nitrate);
      r.maxAmmonia = Math.max(r.maxAmmonia, w.water.ammonia);
      const died = w.deaths.filter((d) => d.t > this.startedAtSim);
      r.deaths = died.length;
      if (r.deathDay === null && died.length) {
        const d = died[0];
        r.deathDay = round1((d.t - this.startedAtSim) / 86_400_000);
        r.deathCause = d.drains.length ? d.drains.map(([k]) => k).slice(0, 2).join(' AND ') : 'UNKNOWN';
      }
      if (!r.firstWarning) {
        const warn = w.events.find((e) => e.seq > run.startEventSeq && e.type === 'care' && /RISING|STALE|STRUGGLING|CLOUDING/.test(e.text));
        if (warn) r.firstWarning = { day: round1((warn.t - this.startedAtSim) / 86_400_000), text: warn.text };
      }
    }
    r.daysRun = Math.min(this.days, round1((w.simTime - this.startedAtSim) / 86_400_000));
    r.endStage = w.fish?.alive ? w.fish.stage : w.egg ? 'egg' : 'none';
    r.endHealth = w.fish?.alive ? w.fish.health : null;
    r.endIsLaterFish = !!w.fish?.alive && w.generation !== run.startGeneration;
  }
}

const round1 = (v: number): number => Math.round(v * 10) / 10;
