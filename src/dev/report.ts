/**
 * The developer report: what the tank and the fish are doing, and why, in
 * words a tester can act on. The same report drives the DEV panel and the
 * plain-text export that a tester pastes into a conversation as feedback.
 * Every number comes from the functions the simulation itself uses.
 */
import { clamp01 } from '../util/math';
import { CHANNEL_KEYS, CHANNELS, COMFORT_WEIGHT, ENRICHMENT_CAP, MIND_STAGES, MIND_CAP_BY_STAGE, STAGES, STAGE_START } from '../world/constants';
import type { Stage } from '../world/constants';
import { capacity, channelSum, hungerOf, lengthFor, massFor, mealSize, tankTier } from '../world/biology';
import type { CareEntry, Sample, WorldState } from '../world/types';
import {
  comfortOf,
  dirtOf,
  effectiveStress,
  finrotDirtOf,
  growthOf,
  healthFlowOf,
  hoursSinceOwner,
  mindStageOf,
  nightness,
  plantCover,
  stressTargetOf,
} from '../world/world';
import { anticipationOf } from '../creature/creature';
import type { Brain } from '../creature/brain';
import type { FishBody } from '../creature/body';
import type { BehaviourStats, Telemetry } from '../creature/telemetry';
import type { Flag } from './flags';

export type Level = 'ok' | 'watch' | 'bad';

export interface RLine {
  label: string;
  value?: string;
  /** A fill from 0 to 1, drawn as a small bar. */
  bar?: number;
  level?: Level;
  /** A sentence shown under the line in the panel and after it in the export. */
  note?: string;
}

export interface RChart {
  label: string;
  values: (number | null)[];
  /** Hours covered by the values, newest last. */
  hours: number;
  unit: string;
  /** A level above which the reading does harm, drawn as a dotted line. */
  danger?: number;
}

export interface RSection {
  id: SectionId;
  title: string;
  lines: RLine[];
  charts?: RChart[];
  heat?: { cols: number; rows: number; cells: number[]; caption: string };
}

export type SectionId = 'summary' | 'growth' | 'care' | 'health' | 'water' | 'behaviour' | 'events' | 'flags';

export const SECTION_ORDER: SectionId[] = ['summary', 'growth', 'care', 'health', 'water', 'behaviour', 'events', 'flags'];

export interface ReportInput {
  world: WorldState;
  brain: Brain | null;
  body: FishBody | null;
  telemetry: Telemetry | null;
  flags: readonly Flag[];
  build: string;
  realNow: number;
  speed: number;
  fps: number;
  /** Length in seconds of the recent window for behaviour statistics. */
  windowSec: number;
}

export interface DevReport {
  header: string[];
  sections: RSection[];
  /** Compact behaviour log of the kind the mind layer will read. */
  audit: Record<string, unknown> | null;
}

// ------------------------------------------------------------ formatting

const f = (v: number, d = 2): string => (Number.isFinite(v) ? v.toFixed(d) : '-');
const pct = (v: number): string => `${Math.round(v * 100)}%`;
const signed = (v: number, d = 2): string => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;
const up = (s: string): string => s.toUpperCase();

/** A simulated duration in days, hours and minutes. */
export const span = (ms: number): string => {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const h = Math.floor(m / 60);
  const d = Math.floor(h / 24);
  if (d > 0) return `${d}D ${h % 24}H`;
  if (h > 0) return `${h}H ${m % 60}M`;
  if (m > 0) return `${m}M`;
  return `${sec}S`;
};

/** How long ago something happened, by the tank clock. */
const agoText = (ms: number): string => (ms < 60_000 ? 'JUST NOW' : `${span(ms)} AGO`);

const clockAt = (s: WorldState, t: number): string => {
  const h = (((t / 3_600_000 + s.tzOffsetMin / 60) % 24) + 24) % 24;
  return `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
};

const level = (v: number, watch: number, bad: number): Level => (v >= bad ? 'bad' : v >= watch ? 'watch' : 'ok');

/** Change per day of a history field over up to the last 24 hours, or null with too little history. */
const trend = (hist: Sample[], key: keyof Sample, now: number | null): number | null => {
  if (now === null || hist.length < 3) return null;
  const last = hist[hist.length - 1];
  let then: Sample | null = null;
  for (let i = hist.length - 1; i >= 0; i--) {
    if (last.t - hist[i].t > 24 * 3_600_000) break;
    if (hist[i][key] !== null) then = hist[i];
  }
  if (!then) return null;
  const hours = (last.t - then.t) / 3_600_000;
  if (hours < 2) return null;
  return ((now - (then[key] as number)) / hours) * 24;
};

const series = (hist: Sample[], key: keyof Sample): (number | null)[] => hist.map((x) => x[key] as number | null);

/** Food in the last 24 hours, from the cumulative counters and the sample nearest to a day ago. */
const foodLastDay = (s: WorldState): { dropped: number; eaten: number; rotted: number; hours: number } => {
  const L = s.ledger;
  let base: Sample | null = null;
  for (let i = s.history.length - 1; i >= 0; i--) {
    base = s.history[i];
    if (s.simTime - s.history[i].t >= 24 * 3_600_000) break;
  }
  if (!base) return { dropped: L.foodDropped, eaten: L.foodEaten, rotted: L.foodRotted, hours: 0 };
  return {
    dropped: L.foodDropped - base.foodDropped,
    eaten: L.foodEaten - base.foodEaten,
    rotted: L.foodRotted - base.foodRotted,
    hours: (s.simTime - base.t) / 3_600_000,
  };
};

const lastCare = (s: WorldState, kind: CareEntry['kind']): CareEntry | null => {
  for (let i = s.careLog.length - 1; i >= 0; i--) if (s.careLog[i].kind === kind) return s.careLog[i];
  return null;
};

const ago = (s: WorldState, e: CareEntry | null): string => (e ? agoText(s.simTime - e.t) : 'NOT YET');

const usualFeedingHours = (s: WorldState): string => {
  const h = s.ledger.feedHours;
  const max = Math.max(...h);
  if (max < 0.5) return 'NONE YET';
  const peaks: number[] = [];
  for (let i = 0; i < 24; i++) {
    const prev = h[(i + 23) % 24];
    const next = h[(i + 1) % 24];
    if (h[i] >= max * 0.35 && h[i] >= prev && h[i] >= next) peaks.push(i);
  }
  return peaks.slice(0, 4).map((i) => `${String(i).padStart(2, '0')}H`).join(' ');
};

const nextStageOf = (stage: Stage): Stage | null => STAGES[STAGES.indexOf(stage) + 1] ?? null;

// ------------------------------------------------------------ sections

const growthSection = (s: WorldState): RSection => {
  const lines: RLine[] = [];
  const charts: RChart[] = [];
  const fish = s.fish;
  if (!fish?.alive) {
    lines.push({ label: 'NO LIVING FISH', note: s.egg ? `THE EGG IS ${pct(s.egg.progress)} DEVELOPED; IT HATCHES AFTER 48 HOURS IN CLEAN WATER.` : undefined });
    return { id: 'growth', title: 'GROWTH', lines };
  }
  const g = growthOf(s, fish);
  const L = lengthFor(fish.growth);
  lines.push({ label: 'STAGE', value: `${up(fish.stage)} ${Math.round(L)}PX` });
  lines.push({ label: 'GROWTH POINTS', value: f(fish.growth, 1) });
  lines.push({
    label: 'RATE',
    value: `${signed(g.ratePerDay)}/DAY`,
    level: g.ratePerDay < 0 ? 'bad' : g.ratePerDay < 0.6 ? 'watch' : 'ok',
    note: 'RATE = NUTRITION X HEALTH X (1 + ENRICHMENT) X SPACE - SHRINK.',
  });
  lines.push({ label: 'NUTRITION', value: f(g.nutrition), bar: g.nutrition, level: g.nutrition < 0.5 ? 'bad' : g.nutrition < 0.8 ? 'watch' : 'ok', note: `DIGESTED ${f(g.share)} OF NEED X REGULARITY ${f(g.regularityFactor)}.` });
  lines.push({ label: 'HEALTH', value: f(g.health), bar: g.health, level: level(1 - g.health, 0.2, 0.5) });
  lines.push({ label: 'ENRICHMENT', value: `${f(g.enrichment)}/${f(ENRICHMENT_CAP)}`, bar: g.enrichment / ENRICHMENT_CAP });
  lines.push({ label: 'SPACE', value: f(g.growFactor), bar: g.growFactor, level: g.growFactor < 1 ? (g.growFactor < 0.5 ? 'bad' : 'watch') : 'ok', note: g.cramp > 0 ? `THE FISH HAS OUTGROWN THE ${tankTier(s).name} TANK; A BIGGER TANK RESTORES GROWTH.` : undefined });
  if (g.shrink > 0) lines.push({ label: 'SHRINK', value: `-${f(g.shrink)}/DAY`, level: 'bad', note: 'NUTRITION UNDER 0.50 SHRINKS THE FISH.' });

  // What holds growth back most: the gain if each factor were ideal.
  const rateWith = (n: number, h: number, e: number, sp: number) => n * h * (1 + e) * sp - 2 * Math.max(0, 0.5 - n);
  const gains = [
    { what: 'NUTRITION', gain: rateWith(1, g.health, g.enrichment, g.growFactor) - g.ratePerDay },
    { what: 'HEALTH', gain: rateWith(g.nutrition, 1, g.enrichment, g.growFactor) - g.ratePerDay },
    { what: 'ENRICHMENT', gain: rateWith(g.nutrition, g.health, ENRICHMENT_CAP, g.growFactor) - g.ratePerDay },
    { what: 'SPACE', gain: rateWith(g.nutrition, g.health, g.enrichment, 1) - g.ratePerDay },
  ].sort((a, b) => b.gain - a.gain);
  if (gains[0].gain > 0.02) {
    lines.push({ label: 'BIGGEST BRAKE', value: gains[0].what, note: `FIXING IT WOULD ADD ${f(gains[0].gain)} POINTS A DAY.` });
    for (const x of gains.slice(1)) if (x.gain > 0.02) lines.push({ label: `IF ${x.what} IDEAL`, value: `+${f(x.gain)}/DAY` });
  }

  const next = nextStageOf(fish.stage);
  if (next) {
    const need = STAGE_START[next] - fish.growth;
    lines.push({ label: up(next), value: g.ratePerDay > 0.01 ? `IN ${f(need / g.ratePerDay, 1)} DAYS` : 'NOT GROWING', note: `${f(need, 1)} POINTS TO GO AT THE CURRENT RATE.` });
  }
  if (fish.stage !== 'behemoth') {
    const need = STAGE_START.behemoth - fish.growth;
    lines.push({ label: 'BEHEMOTH', value: g.ratePerDay > 0.01 ? `IN ${f(need / g.ratePerDay, 1)} DAYS` : 'NOT GROWING' });
  }

  // Enrichment channels, including those the prototype cannot fill yet.
  const available = new Set(['presence', 'play']);
  for (const ch of CHANNEL_KEYS) {
    if (!available.has(ch)) continue;
    const c = CHANNELS[ch];
    const amount = channelSum(s.ledger, ch);
    const value = c.weight * (1 - Math.exp(-amount / c.k));
    const target = ch === 'presence' ? '16 MIN' : '2 GAMES';
    const shown = ch === 'presence' ? `${Math.round(amount)} MIN` : `${Math.round(amount)} GAMES`;
    lines.push({ label: c.label, value: `${f(value)}/${f(c.weight)}`, bar: value / c.weight, note: `${shown} IN 24H; ${target} GIVES 80%.` });
  }
  const comfort = comfortOf(s);
  lines.push({ label: 'COMFORT', value: `${f(COMFORT_WEIGHT * comfort)}/${f(COMFORT_WEIGHT)}`, bar: comfort, note: 'PLANTS, ROCKS, CLEAN WATER AND ROOM TO SWIM.' });
  const missing = CHANNEL_KEYS.filter((ch) => !available.has(ch));
  const missingWeight = missing.reduce((a, ch) => a + CHANNELS[ch].weight, 0);
  lines.push({
    label: 'NOT YET BUILT',
    value: `${f(missingWeight)} OF ${f(missingWeight + 0.5)}`,
    note: `${missing.map((ch) => CHANNELS[ch].label).join(', ')} ARRIVE WITH THE MIND AND THE PHONE APP, SO THIS PROTOTYPE TOPS OUT NEAR 0.50 ENRICHMENT.`,
  });

  const mindStage = mindStageOf(fish);
  lines.push({
    label: 'MIND',
    value: `${f(fish.mind, 1)} ${MIND_STAGES[mindStage]}`,
    note: `BOTTLES GO NO FURTHER THAN ${MIND_STAGES[MIND_CAP_BY_STAGE[fish.stage]]} AT THIS BODY STAGE.`,
  });

  charts.push({ label: 'GROWTH POINTS', values: series(s.history, 'growth'), hours: s.history.length, unit: 'PTS' });
  charts.push({ label: 'NUTRITION', values: series(s.history, 'nutrition'), hours: s.history.length, unit: '' });
  return { id: 'growth', title: 'GROWTH', lines, charts };
};

const careSection = (s: WorldState): RSection => {
  const lines: RLine[] = [];
  const fish = s.fish;
  const meal = mealSize(fish?.growth ?? 0);
  const food = foodLastDay(s);
  const inMeals = (v: number) => f(v / Math.max(1e-6, meal), 1);
  const window = food.hours >= 23 ? '24H' : `${Math.max(0, Math.round(food.hours))}H`;
  const inWater = s.pellets.reduce((a, p) => a + p.value, 0);
  const rottedShare = food.dropped > 0 ? food.rotted / food.dropped : 0;
  lines.push({
    label: `MEALS ${window}`,
    value: `${inMeals(food.dropped)} DROP ${inMeals(food.eaten)} ATE`,
    level: fish?.alive && food.hours >= 12 && food.eaten < meal ? 'bad' : 'ok',
    note: `A MEAL IS HALF A DAY'S NEED (${f(meal)} FOOD UNITS). TWO MEALS A DAY KEEPS THE FISH FED.`,
  });
  if (inWater > 0) lines.push({ label: 'IN THE WATER NOW', value: `${inMeals(inWater)} MEALS`, note: 'FOOD STILL SINKING OR LYING ON THE GRAVEL; IT ROTS AFTER HALF AN HOUR ON THE BOTTOM.' });
  lines.push({
    label: `ROTTED ${window}`,
    value: `${inMeals(food.rotted)} MEALS`,
    level: food.rotted > meal ? 'bad' : food.rotted > meal * 0.4 ? 'watch' : 'ok',
    note: rottedShare > 0.2 ? `${pct(rottedShare)} OF THE FOOD ROTTED UNEATEN AND TURNED INTO AMMONIA.` : undefined,
  });
  lines.push({ label: 'LAST MEAL', value: ago(s, lastCare(s, 'feed')) });
  lines.push({ label: 'USUAL FEEDING', value: usualFeedingHours(s), note: 'THE FISH LEARNS THESE HOURS AND BEGS AT THE SURFACE JUST BEFORE THEM.' });
  if (fish?.alive) {
    const g = growthOf(s, fish);
    lines.push({ label: 'REGULARITY', value: f(g.regularity), bar: g.regularity, level: g.regularity < 0.5 ? 'watch' : 'ok' });
    lines.push({ label: 'EXPECTS FOOD NOW', value: f(anticipationOf(s)) });
    lines.push({ label: 'STOMACH', value: pct(clamp01(fish.stomach / capacity(fish.growth))), bar: clamp01(fish.stomach / capacity(fish.growth)) });
    lines.push({ label: 'HUNGER', value: f(hungerOf(fish, s.ledger)), bar: hungerOf(fish, s.ledger), level: level(hungerOf(fish, s.ledger), 0.55, 0.8) });
  }
  lines.push({ label: 'WATER CHANGE', value: ago(s, lastCare(s, 'water')) });
  lines.push({ label: 'GRAVEL VACUUM', value: ago(s, lastCare(s, 'vacuum')) });
  lines.push({ label: 'GLASS WIPE', value: ago(s, lastCare(s, 'wipe')) });
  lines.push({ label: 'TIME TOGETHER 24H', value: `${Math.round(channelSum(s.ledger, 'presence'))} MIN` });
  lines.push({ label: 'GAMES TODAY', value: String(s.ledger.gamesToday) });
  lines.push({ label: 'PEARLS', value: String(s.pearls) });
  if (fish) {
    const bondTrend = trend(s.history, 'bond', fish.bond);
    lines.push({ label: 'BOND', value: `${f(fish.bond)}${bondTrend === null ? '' : ` ${signed(bondTrend)}/D`}`, bar: fish.bond, note: 'BOND RISES WHILE YOU WATCH, FEED AND PLAY, AND FALLS AFTER A DAY ALONE.' });
  }
  const recent = s.careLog.slice(-8).reverse();
  if (recent.length) {
    lines.push({ label: 'RECENT CARE', note: 'NEWEST FIRST, BY THE TANK CLOCK.' });
    for (const e of recent) {
      const amount = e.kind === 'feed' && e.amount !== undefined ? ` ${f(e.amount / Math.max(1e-6, meal), 1)} MEAL` : e.kind === 'game' && e.amount !== undefined ? ` SCORE ${e.amount}` : '';
      lines.push({ label: `${clockAt(s, e.t)} ${up(e.kind)}${amount}`, value: e.detail ?? '' });
    }
  }
  return { id: 'care', title: 'CARE', lines };
};

const healthSection = (s: WorldState): RSection => {
  const lines: RLine[] = [];
  const charts: RChart[] = [];
  const fish = s.fish;
  if (!fish?.alive) {
    lines.push({ label: fish ? 'THE FISH HAS DIED' : 'NO FISH YET' });
    return { id: 'health', title: 'HEALTH', lines };
  }
  const g = growthOf(s, fish);
  const eff = effectiveStress(fish);
  const flow = healthFlowOf(s, fish, g.nutrition, g.cramp, eff);
  const hTrend = trend(s.history, 'health', fish.health);
  lines.push({ label: 'HEALTH', value: `${f(fish.health)}${hTrend === null ? '' : ` ${signed(hTrend)}/D`}`, bar: fish.health, level: level(1 - fish.health, 0.2, 0.5) });
  if (flow.damage > 0.0005) {
    lines.push({ label: 'LOSING', value: `${f(flow.damage * 24)}/DAY`, level: 'bad', note: flow.damage * 24 > 0 ? `AT THIS PACE HEALTH RUNS OUT IN ${f(fish.health / (flow.damage * 24), 1)} DAYS.` : undefined });
    const causes = (
      [
        ['AMMONIA', flow.ammonia],
        ['NITRITE', flow.nitrite],
        ['NITRATE', flow.nitrate],
        ['STARVING', flow.starvation],
        ['WHITE SPOT', flow.ich],
        ['FIN ROT', flow.finrot],
        ['SWIM BLADDER', flow.swimBladder],
        ['CRAMPED TANK', flow.cramp],
      ] as [string, number][]
    )
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1]);
    for (const [name, v] of causes) lines.push({ label: `  ${name}`, value: `-${f(v * 24)}/DAY` });
  } else if (flow.recovery > 0) {
    lines.push({ label: 'RECOVERING', value: `+${f(flow.recovery * 24)}/DAY`, note: 'HEALTH RECOVERS ONLY WHILE NOTHING DAMAGES IT AND NUTRITION STAYS ABOVE 0.60.' });
  } else {
    lines.push({ label: 'STEADY', note: 'NOTHING DAMAGES THE FISH, BUT NUTRITION UNDER 0.60 STOPS IT RECOVERING.' });
  }
  const st = stressTargetOf(s, fish, g.nutrition, g.cramp);
  lines.push({ label: 'STRESS', value: f(eff), bar: eff, level: level(eff, 0.4, 0.55), note: 'ABOVE 0.55, STRESS BRINGS WHITE SPOT.' });
  lines.push({ label: '  HEADING FOR', value: f(st.target), note: 'STRESS MOVES TOWARDS THIS LEVEL OVER ABOUT SIX HOURS.' });
  const parts = (
    [
      ['WATER', st.water],
      ['ILLNESS', st.illness],
      ['CRAMPED', st.cramp],
      ['LONELY', st.lonely],
      ['HUNGRY', st.hunger],
      ['BASELINE', st.base],
    ] as [string, number][]
  ).filter(([, v]) => v > 0.005);
  for (const [name, v] of parts) lines.push({ label: `  ${name}`, value: f(v) });
  if (fish.acuteStress > 0.01) lines.push({ label: '  STARTLED', value: f(fish.acuteStress), note: 'TAPS ON THE GLASS AND WATER CHANGES ADD SHORT-LIVED STRESS.' });
  const ill = fish.illness;
  const dirt = finrotDirtOf(s);
  lines.push({ label: 'WHITE SPOT', value: f(ill.ich), level: level(ill.ich, 0.15, 0.3), note: `FOLLOWS STRESS ABOVE 0.55 (NOW ${f(eff)}).` });
  lines.push({ label: 'FIN ROT', value: f(ill.finrot), level: level(ill.finrot, 0.15, 0.3), note: `FOLLOWS DIRTY WATER: DIRT ${f(dirt)}, GROWS ABOVE 0.35, HEALS BELOW 0.35.` });
  lines.push({ label: 'SWIM BLADDER', value: f(ill.swimBladder), level: level(ill.swimBladder, 0.2, 0.4), note: 'FOLLOWS EATING PAST A FULL STOMACH; FASTING CURES IT.' });
  if (hoursSinceOwner(s) > 1) lines.push({ label: 'ALONE FOR', value: span(hoursSinceOwner(s) * 3_600_000) });
  charts.push({ label: 'HEALTH', values: series(s.history, 'health'), hours: s.history.length, unit: '' });
  charts.push({ label: 'STRESS', values: series(s.history, 'stress'), hours: s.history.length, unit: '', danger: 0.55 });
  return { id: 'health', title: 'HEALTH', lines, charts };
};

const waterSection = (s: WorldState): RSection => {
  const w = s.water;
  const lines: RLine[] = [];
  const tier = tankTier(s);
  const reading = (label: string, key: 'ammonia' | 'nitrite' | 'nitrate' | 'algae' | 'detritus', value: number, watch: number, bad: number, d: number, note?: string) => {
    const t = trend(s.history, key, value);
    lines.push({ label, value: `${f(value, d)}${t === null ? '' : ` ${signed(t, d)}/D`}`, level: level(value, watch, bad), note });
  };
  reading('AMMONIA', 'ammonia', w.ammonia, 0.15, 0.25, 2, 'HARMS ABOVE 0.25. THE FILTER TURNS IT INTO NITRITE.');
  reading('NITRITE', 'nitrite', w.nitrite, 0.3, 0.5, 2, 'HARMS ABOVE 0.50. THE FILTER TURNS IT INTO NITRATE.');
  reading('NITRATE', 'nitrate', w.nitrate, 30, 50, 1, 'STRESSES ABOVE 30 AND HARMS ABOVE 50. ONLY PLANTS AND WATER CHANGES REMOVE IT.');
  reading('ALGAE', 'algae', w.algae, 0.2, 0.4, 2, 'GROWS ON NITRATE ABOVE 10 IN THE LIGHT; SNAILS AND PLANTS HOLD IT BACK.');
  reading('DEBRIS', 'detritus', w.detritus, tier.volume * 0.015, tier.volume * 0.03, 2, 'ROTTING FOOD AND WASTE; IT RELEASES AMMONIA AS IT ROTS.');

  // How much ammonia the filter could clear in a day against what the tank made over the last day.
  // A meal makes a short spike that the bacteria absorb; the daily load is what they must match.
  const fish = s.fish?.alive ? s.fish : null;
  const madePerDay =
    ((fish ? fish.digestedRolling * 2 + massFor(fish.growth) * 0.08 * 24 : 0) + w.detritus * 8 * (1 - Math.exp(-24 / 10))) / tier.volume;
  const canClearPerDay = w.aob * 0.15 * 24;
  const headroom = madePerDay > 1e-6 ? canClearPerDay / madePerDay : Infinity;
  lines.push({
    label: 'FILTER HEADROOM',
    value: Number.isFinite(headroom) ? `${f(headroom, 1)}X` : 'IDLE',
    // A full filter matters only once ammonia shows it; a new fry keeps the bacteria near 1X with harmless ammonia.
    level: headroom < 1 && w.ammonia > 0.15 ? 'bad' : headroom < 1.3 && w.ammonia > 0.1 ? 'watch' : 'ok',
    note: 'WHAT THE BACTERIA CAN CLEAR IN A DAY OVER THE AMMONIA MADE IN THE LAST DAY. A SETTLED TANK SITS NEAR 3.5X; A NEW FRY KEEPS IT NEAR 1X FOR ITS FIRST WEEK. UNDER 1X, AMMONIA CLIMBS UNTIL THE BACTERIA CATCH UP.',
  });
  lines.push({ label: 'DIRT', value: f(dirtOf(s)), bar: dirtOf(s), note: 'TINTS THE PALETTE OLIVE AND FILLS THE WATER WITH MOTES.' });
  const cover = plantCover(s);
  const plantHealth = s.plants.length ? s.plants.reduce((a, p) => a + p.health, 0) / s.plants.length : 0;
  lines.push({ label: 'PLANTS', value: `${s.plants.length} ${pct(cover)} COVER`, note: `MEAN HEALTH ${f(plantHealth)}. COVER BETWEEN 25% AND 60% IS COMFORTABLE; OVER 100% CROWDS THEM.` });
  lines.push({ label: 'SNAILS', value: String(s.snails.length) });
  lines.push({ label: 'TANK', value: `${tier.name} ${tier.volume}L` });
  const changed = lastCare(s, 'water');
  lines.push({ label: 'LAST WATER CHANGE', value: changed ? agoText(s.simTime - changed.t) : 'NEVER' });
  const charts: RChart[] = [
    { label: 'AMMONIA', values: series(s.history, 'ammonia'), hours: s.history.length, unit: 'PPM', danger: 0.25 },
    { label: 'NITRITE', values: series(s.history, 'nitrite'), hours: s.history.length, unit: 'PPM', danger: 0.5 },
    { label: 'NITRATE', values: series(s.history, 'nitrate'), hours: s.history.length, unit: 'PPM', danger: 50 },
    { label: 'ALGAE', values: series(s.history, 'algae'), hours: s.history.length, unit: '' },
  ];
  return { id: 'water', title: 'WATER', lines, charts };
};

/** Plain-language readings of the behaviour statistics. They are heuristics, not measurements of feeling. */
export const behaviourVerdicts = (b: BehaviourStats, night: boolean): { text: string; level: Level }[] => {
  const out: { text: string; level: Level }[] = [];
  if (b.seconds < 90) return [{ text: 'TOO EARLY TO JUDGE: WATCH FOR TWO MINUTES OR MORE.', level: 'ok' }];
  const top = b.shares[0];
  if (top && top.share > 0.6 && !(night && top.id === 'rest'))
    out.push({ text: `${up(top.id)} TAKES ${pct(top.share)} OF THE TIME.`, level: 'watch' });
  if (night) out.push({ text: 'IT IS NIGHT, WHEN A FISH SHOULD MOSTLY REST; JUDGE VARIETY BY DAY.', level: 'ok' });
  if (b.variety < 0.3 && !night) out.push({ text: 'FEW BEHAVIOURS ARE IN USE.', level: 'watch' });
  if (b.trigrams >= 8 && b.repeatRate > 0.5) out.push({ text: 'THE SAME SEQUENCES REPEAT; THE FISH MAY BE LOOPING.', level: 'bad' });
  if (b.switchesPerMin > 6) out.push({ text: 'IT CHANGES ITS MIND VERY OFTEN.', level: 'watch' });
  if (b.switchesPerMin < 0.4 && !night) out.push({ text: 'IT RARELY CHANGES WHAT IT DOES.', level: 'watch' });
  if (b.spread < 0.3 && !night) out.push({ text: 'IT USES LITTLE OF THE TANK.', level: 'watch' });
  if (b.stillShare > 0.6 && !night) out.push({ text: 'IT IS STILL MOST OF THE TIME.', level: 'watch' });
  if (!out.some((v) => v.level !== 'ok')) out.push({ text: 'NO SIGN OF REPETITION IN THIS WINDOW.', level: 'ok' });
  return out;
};

const behaviourLines = (b: BehaviourStats, title: string): RLine[] => {
  const lines: RLine[] = [{ label: title, value: span(b.seconds * 1000) }];
  for (const x of b.shares.slice(0, 6)) lines.push({ label: `  ${up(x.id)}`, value: pct(x.share), bar: x.share });
  lines.push({ label: 'SWITCHES/MIN', value: f(b.switchesPerMin, 1) });
  lines.push({ label: 'MEAN BOUT', value: `${f(b.meanBout, 0)}S` });
  if (b.longestBout) lines.push({ label: 'LONGEST', value: `${up(b.longestBout.id)} ${f(b.longestBout.seconds, 0)}S` });
  lines.push({ label: 'VARIETY', value: f(b.variety), bar: b.variety, note: '0 IS ONE BEHAVIOUR; 1 IS ALL THIRTEEN EQUALLY.' });
  lines.push({
    label: 'REPEATED SEQUENCES',
    value: b.trigrams ? pct(b.repeatRate) : '-',
    level: b.trigrams >= 8 && b.repeatRate > 0.5 ? 'bad' : 'ok',
    note: 'SHARE OF THREE-STEP SEQUENCES SEEN BEFORE IN THE WINDOW.',
  });
  for (const t of b.topTransitions.slice(0, 3)) lines.push({ label: `  ${up(t.from)} > ${up(t.to)}`, value: `X${t.count}` });
  lines.push({ label: 'TANK USED', value: pct(b.spread), bar: b.spread });
  lines.push({ label: 'BODY LENGTHS/MIN', value: f(b.bodyLengthsPerMin, 1) });
  lines.push({ label: 'BURSTS/MIN', value: f(b.burstsPerMin, 1), note: 'TAIL-BEAT BURSTS BETWEEN GLIDES.' });
  lines.push({ label: 'STILL', value: pct(b.stillShare) });
  if (b.nightRestShare !== null) lines.push({ label: 'RESTING AT NIGHT', value: pct(b.nightRestShare) });
  const e = b.events;
  lines.push({ label: 'TAPS', value: `${e.startled} FLED ${e.curious} CAME` });
  lines.push({ label: 'FOOD', value: `${e.ate} EATEN ${e.refused} REFUSED` });
  if (e.surfaced) lines.push({ label: 'SURFACED', value: String(e.surfaced) });
  return lines;
};

const behaviourSection = (input: ReportInput): RSection => {
  const { brain, body, telemetry, world } = input;
  const lines: RLine[] = [];
  if (!brain || !body || !telemetry || !world.fish?.alive) {
    lines.push({ label: 'NO FISH TO WATCH' });
    return { id: 'behaviour', title: 'BEHAVIOUR', lines };
  }
  lines.push({ label: 'DOING NOW', value: up(brain.current) });
  if (brain.lastScores.length)
    lines.push({ label: 'LAST CHOICE', note: brain.lastScores.slice(0, 4).map((x) => `${up(x.id)} ${f(x.score)}`).join(', ') + '.' });
  lines.push({ label: 'TIRED', value: f(brain.fatigue), bar: brain.fatigue });
  lines.push({ label: 'CURIOUS', value: f(brain.curiosity), bar: brain.curiosity });
  lines.push({ label: 'AFRAID', value: f(brain.fear), bar: brain.fear });
  const night = nightness(world) > 0.5;
  const recent = telemetry.stats(input.windowSec);
  for (const v of behaviourVerdicts(recent, night))
    lines.push({ label: v.level === 'ok' ? (recent.seconds < 90 ? 'VERDICT' : 'LOOKS LIVELY') : 'CHECK', level: v.level, note: v.text });
  lines.push(...behaviourLines(recent, `LAST ${Math.round(input.windowSec / 60)} MIN`));
  const all = telemetry.stats();
  if (all.seconds > recent.seconds + 30) {
    lines.push({ label: 'WHOLE SESSION', value: span(all.seconds * 1000) });
    lines.push({ label: '  VARIETY', value: f(all.variety) });
    lines.push({ label: '  REPEATED SEQUENCES', value: all.trigrams ? pct(all.repeatRate) : '-' });
    if (all.shares[0]) lines.push({ label: `  MOST: ${up(all.shares[0].id)}`, value: pct(all.shares[0].share) });
  }
  return {
    id: 'behaviour',
    title: 'BEHAVIOUR',
    lines,
    heat: { cols: recent.cols, rows: recent.rows, cells: recent.heat, caption: 'WHERE IT SWAM, SURFACE AT THE TOP' },
  };
};

const eventsSection = (s: WorldState): RSection => {
  const lines: RLine[] = s.events
    .slice(-14)
    .reverse()
    .map((e) => ({ label: `${clockAt(s, e.t)} ${agoText(s.simTime - e.t)}`, note: e.text }));
  if (!lines.length) lines.push({ label: 'NOTHING HAS HAPPENED YET' });
  return { id: 'events', title: 'EVENTS', lines };
};

const flagsSection = (input: ReportInput): RSection => {
  const s = input.world;
  const lines: RLine[] = [];
  if (!input.flags.length) {
    lines.push({ label: 'NO FLAGS YET', note: 'WHEN SOMETHING LOOKS WRONG OR WONDERFUL, PRESS FLAG. THE REPORT KEEPS WHAT THE FISH WAS DOING AT THAT MOMENT.' });
  }
  for (const fl of [...input.flags].reverse()) {
    lines.push({
      label: `#${fl.id} ${clockAt(s, fl.simTime)} ${up(fl.snap.behaviour)}`,
      value: agoText(s.simTime - fl.simTime),
      note: fl.note ? `"${fl.note.toUpperCase()}"` : 'NO NOTE.',
    });
  }
  return { id: 'flags', title: 'FLAGS', lines };
};

const summarySection = (input: ReportInput, sections: Map<SectionId, RSection>): RSection => {
  const s = input.world;
  const lines: RLine[] = [];
  const fish = s.fish;
  if (fish?.alive) {
    const g = growthOf(s, fish);
    const day = Math.floor((s.simTime - fish.bornAt) / 86_400_000) + 1;
    lines.push({ label: fish.name ? up(fish.name) : 'YOUR FISH', value: `${up(fish.stage)} DAY ${day}` });
    const next = nextStageOf(fish.stage);
    lines.push({
      label: 'GROWING',
      value: `${signed(g.ratePerDay)}/DAY`,
      level: g.ratePerDay < 0 ? 'bad' : g.ratePerDay < 0.6 ? 'watch' : 'ok',
      note: next && g.ratePerDay > 0.01 ? `${up(next)} IN ${f((STAGE_START[next] - fish.growth) / g.ratePerDay, 1)} DAYS AT THIS RATE.` : g.ratePerDay <= 0.01 ? 'NOT GROWING.' : undefined,
    });
    const brake = sections.get('growth')?.lines.find((l) => l.label === 'BIGGEST BRAKE');
    if (brake) lines.push({ label: 'HELD BACK BY', value: brake.value, note: brake.note });
  } else if (fish) {
    lines.push({ label: fish.name ? up(fish.name) : 'YOUR FISH', value: 'DIED', level: 'bad' });
  } else if (s.egg) {
    lines.push({ label: 'EGG', value: pct(s.egg.progress), note: 'HATCHES AFTER 48 HOURS IN CLEAN WATER.' });
  }
  // The worst line in each section stands in for it on the summary.
  for (const id of ['care', 'health', 'water', 'behaviour'] as SectionId[]) {
    const sec = sections.get(id);
    if (!sec) continue;
    const bad = sec.lines.find((l) => l.level === 'bad') ?? sec.lines.find((l) => l.level === 'watch');
    if (bad) lines.push({ label: `${sec.title}: ${bad.label.trim()}`, value: bad.value, level: bad.level, note: bad.note });
    else lines.push({ label: `${sec.title}`, value: 'FINE', level: 'ok' });
  }
  lines.push({ label: 'FLAGS', value: String(input.flags.length) });
  return { id: 'summary', title: 'SUMMARY', lines };
};

// ------------------------------------------------------------ assembly

export const buildReport = (input: ReportInput): DevReport => {
  const s = input.world;
  const map = new Map<SectionId, RSection>();
  map.set('growth', growthSection(s));
  map.set('care', careSection(s));
  map.set('health', healthSection(s));
  map.set('water', waterSection(s));
  map.set('behaviour', behaviourSection(input));
  map.set('events', eventsSection(s));
  map.set('flags', flagsSection(input));
  map.set('summary', summarySection(input, map));
  const fish = s.fish;
  const real = new Date(input.realNow);
  const realText = `${real.getFullYear()}-${String(real.getMonth() + 1).padStart(2, '0')}-${String(real.getDate()).padStart(2, '0')} ${String(real.getHours()).padStart(2, '0')}:${String(real.getMinutes()).padStart(2, '0')}`;
  const header = [
    `SAPITANK DEVELOPER REPORT`,
    `BUILD ${input.build} | WRITTEN ${realText} | TIME SPEED X${input.speed} | ${Math.round(input.fps)} FPS`,
    `TANK ${tankTier(s).name} ${tankTier(s).volume}L | TANK CLOCK ${clockAt(s, s.simTime)} | GENERATION ${s.generation}`,
    fish
      ? `FISH ${fish.name ? up(fish.name) : 'UNNAMED'} | ${up(fish.stage)} | ${Math.round(lengthFor(fish.growth))}PX | ${fish.alive ? 'ALIVE' : 'DEAD'}`
      : s.egg
        ? `EGG ${pct(s.egg.progress)}`
        : 'NO FISH',
  ];
  let audit: Record<string, unknown> | null = null;
  if (input.telemetry && fish?.alive) {
    const b = input.telemetry.stats(input.windowSec);
    audit = {
      window_s: Math.round(b.seconds),
      shares: Object.fromEntries(b.shares.map((x) => [x.id, Math.round(x.share * 100) / 100])),
      switches_per_min: Math.round(b.switchesPerMin * 10) / 10,
      mean_bout_s: Math.round(b.meanBout),
      variety: Math.round(b.variety * 100) / 100,
      repeat_rate: Math.round(b.repeatRate * 100) / 100,
      transitions: b.topTransitions.map((t) => [t.from, t.to, t.count]),
      heat_rows: Array.from({ length: b.rows }, (_, r) => b.heat.slice(r * b.cols, r * b.cols + b.cols).map((v) => Math.round(v * 100) / 100)),
      body_lengths_per_min: Math.round(b.bodyLengthsPerMin * 10) / 10,
      bursts_per_min: Math.round(b.burstsPerMin * 10) / 10,
      still: Math.round(b.stillShare * 100) / 100,
      night_rest: b.nightRestShare === null ? null : Math.round(b.nightRestShare * 100) / 100,
      events: b.events,
    };
  }
  return { header, sections: SECTION_ORDER.map((id) => map.get(id)!), audit };
};

// ------------------------------------------------------------ text export

const SPARK = ' .:-=+*#';

/** A one-line text chart of a series, scaled between its own minimum and maximum. */
export const textSpark = (values: (number | null)[], width = 36, danger?: number): string => {
  const present = values.filter((v): v is number => v !== null);
  if (present.length < 2) return '(NOT ENOUGH HISTORY)';
  const step = Math.max(1, values.length / width);
  const cols: (number | null)[] = [];
  for (let i = 0; i < values.length; i += step) {
    const chunk = values.slice(Math.floor(i), Math.floor(i + step)).filter((v): v is number => v !== null);
    cols.push(chunk.length ? chunk.reduce((a, b) => a + b, 0) / chunk.length : null);
  }
  // Scaled from zero (or the lowest reading, if negative) so small wobbles do not look like swings.
  const lo = Math.min(0, ...present);
  let hi = Math.max(...present);
  if (danger !== undefined) hi = Math.max(hi, danger * 1.15);
  if (hi - lo < 1e-9) hi = lo + 1;
  return cols
    .map((v) => (v === null ? ' ' : SPARK[Math.min(SPARK.length - 1, Math.round(((v - lo) / Math.max(1e-9, hi - lo)) * (SPARK.length - 1)))]))
    .join('');
};

const markOf = (l: RLine): string => (l.level === 'bad' ? '!! ' : l.level === 'watch' ? '!  ' : '   ');

export const reportToText = (report: DevReport, flags: readonly Flag[]): string => {
  const out: string[] = [...report.header, ''];
  for (const sec of report.sections) {
    out.push(`== ${sec.title} ==`);
    for (const l of sec.lines) {
      const value = l.value ? `: ${l.value}` : '';
      out.push(`${markOf(l)}${l.label.trim()}${value}${l.note ? ` -- ${l.note}` : ''}`);
    }
    for (const c of sec.charts ?? []) {
      const present = c.values.filter((v): v is number => v !== null);
      if (present.length < 2) continue;
      const last = present[present.length - 1];
      out.push(`   ${c.label} ${c.hours}H [${textSpark(c.values, 36, c.danger)}] MIN ${f(Math.min(...present))} MAX ${f(Math.max(...present))} NOW ${f(last)}${c.danger !== undefined ? ` HARM ${c.danger}` : ''}`);
    }
    if (sec.heat) {
      out.push(`   ${sec.heat.caption}:`);
      const max = Math.max(1e-9, ...sec.heat.cells);
      for (let r = 0; r < sec.heat.rows; r++) {
        const row = sec.heat.cells.slice(r * sec.heat.cols, (r + 1) * sec.heat.cols);
        out.push(`   |${row.map((v) => SPARK[Math.round((v / max) * (SPARK.length - 1))].repeat(2)).join('')}|`);
      }
    }
    out.push('');
  }
  if (flags.length) {
    out.push('== FLAG DETAILS ==');
    for (const fl of flags) {
      const sn = fl.snap;
      out.push(
        `#${fl.id} real ${new Date(fl.realTime).toISOString()} | ${sn.behaviour} after ${sn.recent.join('>') || '-'} | scores ${sn.scores.map((x) => `${x.id} ${x.score}`).join(', ') || '-'}`,
      );
      out.push(
        `   at x ${sn.fx} y ${sn.fy} | speed ${sn.speedBl} BL/s | tired ${sn.drives.tired} curious ${sn.drives.curious} afraid ${sn.drives.afraid} | stage ${sn.stage ?? '-'} ${sn.lengthPx ?? '-'}px | health ${sn.health ?? '-'} stress ${sn.stress ?? '-'} hunger ${sn.hunger ?? '-'} bond ${sn.bond ?? '-'}`,
      );
      out.push(
        `   water NH3 ${sn.water.ammonia} NO2 ${sn.water.nitrite} NO3 ${sn.water.nitrate} algae ${sn.water.algae} | night ${sn.night} | pellets ${sn.pellets} | game ${sn.game ? 'yes' : 'no'} | speed x${sn.speed}`,
      );
      out.push(`   note: ${fl.note || '(none)'}`);
    }
    out.push('');
  }
  if (report.audit) {
    out.push('== BEHAVIOUR LOG FOR THE MIND (JSON) ==');
    out.push(JSON.stringify(report.audit));
  }
  return out.join('\n');
};
