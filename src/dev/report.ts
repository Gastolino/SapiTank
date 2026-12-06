/**
 * The developer report: what the tank and the fish are doing, and why, in
 * words a tester can act on. The same report drives the DEV panel and the
 * text exports that a tester pastes into a conversation as feedback. Every
 * number comes from the functions the simulation itself uses, and the report
 * marks the numbers that testing distorted (sped-up time, DEV buttons).
 */
import { clamp01 } from '../util/math';
import { CHANNELS, COMFORT_WEIGHT, ENRICHMENT_CAP, GROWTH_SLOWING, MIND_CAP_BY_STAGE, MIND_STAGES, STAGES, STAGE_START, TANK_TIERS } from '../world/constants';

/**
 * Days for a fish growing `rate` points a day now to gain `need` more points,
 * under the same care: growth slows by e every GROWTH_SLOWING points, so the
 * days add up exponentially, not in a straight line.
 */
const daysToGrow = (need: number, rate: number): number => (GROWTH_SLOWING / rate) * (Math.exp(need / GROWTH_SLOWING) - 1);
import type { Channel, Stage } from '../world/constants';
import { capacity, channelSum, feedingRegularity, hungerOf, lengthFor, massFor, mealSize, tankTier } from '../world/biology';
import type { CareEntry, Sample, WorldState } from '../world/types';
import {
  comfortParts,
  dirtOf,
  drainsOf,
  effectiveStress,
  finrotDirtOf,
  formFrom,
  juvenileHours,
  growthOf,
  healthFlowOf,
  hoursSinceOwner,
  mindStageOf,
  nextTankPrice,
  plantCover,
  stressTargetOf,
  wishesOpen,
} from '../world/world';
import {
  ABILITY_HALF_LIFE_DAYS,
  GAME_FULL_SCORE,
  STAGE_ABILITY,
  STAMINA_PER_DAY,
  effectiveAbilities,
} from '../world/abilities';
import {
  CURIOSITY_STALE_DAYS,
  LEAPS_PER_DAY,
  LEAP_AGILITY,
  LEAP_COOLDOWN_H,
  LEAP_SPEED,
  LEAP_TEMPER,
  MAX_MOUNDS,
  MOUND_PER_DAY,
  SPECK,
  leapReady,
} from '../world/world';
import {
  FRESH_LESSONS,
  LESSON_GAIN,
  LEVEL_WORDS,
  OVERTRAIN_STRESS,
  PLAY_GAIN,
  REWARD_WINDOW_S,
  SKILL_STAGES,
  TREATS_PER_LESSON,
  criterionOf,
  learnRate,
  partsKey,
  stageWords,
} from '../world/teach';
import { anticipationOf } from '../creature/creature';
import { BEHAVIOUR_GATES, RIDES_LEARNED } from '../creature/brain';
import type { Brain } from '../creature/brain';
import type { FishBody } from '../creature/body';
import { REPERTOIRE } from '../creature/telemetry';
import type { BehaviourStats, Telemetry } from '../creature/telemetry';
import type { Flag } from './flags';
import { describeBehaviour } from './flags';
import type { ForecastResult } from './forecast';
import { BUILD } from './build';
import { bottleReportLines } from '../world/bottle';

export type Level = 'ok' | 'watch' | 'bad';

export interface RLine {
  label: string;
  value?: string;
  /** A fill from 0 to 1, drawn as a small bar. */
  bar?: number;
  level?: Level;
  /** A sentence shown under the line in the panel and after it in the export. */
  note?: string;
  /** A command the line runs when pressed in the panel. */
  action?: 'forecast';
}

export interface RChart {
  label: string;
  values: (number | null)[];
  /** Span of the values, for the label: hours or days. */
  span: string;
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
  /** An ethogram: one row per behaviour, a cell per slice of time, set while the behaviour held. */
  timeline?: { rows: { label: string; cells: boolean[] }[]; secondsPerCell: number; caption: string };
}

export type SectionId = 'summary' | 'growth' | 'care' | 'health' | 'water' | 'behaviour' | 'abilities' | 'teaching' | 'forecast' | 'events' | 'flags';

export const SECTION_ORDER: SectionId[] = ['summary', 'growth', 'care', 'health', 'water', 'behaviour', 'abilities', 'teaching', 'forecast', 'events', 'flags'];

export interface SessionInfo {
  storage: 'server' | 'local' | 'memory';
  /** Real seconds the tester watched the tank with no panel or sheet open. */
  watching: { total: number; longest: number; current: number; lastBreak: string | null };
  /** Screen, raster and input, for layout feedback. */
  device?: string;
  /** Frames slower than 50 ms in the last minute, and the slowest frame. */
  frames?: { slowPerMin: number; worstMs: number };
  /** Share of this session's real time spent at each time speed. */
  speeds?: { speed: number; share: number }[];
  /** The number of this report, and the state at the previous copied report, for changes since then. */
  reportNo?: number;
  since?: { n: number; realMs: number; simTime: number; growth: number | null; health: number | null; bond: number | null; flags: number; generation?: number } | null;
}

export interface ForecastView {
  running: boolean;
  done: boolean;
  progress: number;
  startedAtSim: number;
  results: ForecastResult[];
}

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
  session?: SessionInfo;
  forecast?: ForecastView | null;
}

export interface DevReport {
  header: string[];
  sections: RSection[];
  /** Compact behaviour log of the kind the mind layer will read. */
  audit: Record<string, unknown> | null;
}

// ------------------------------------------------------------ constants from the design record

/** Days in each stage at the design's two calibration paces: feeding and clean water only, and full enrichment. */
const DESIGN_STAGE_DAYS: Record<string, [number, number]> = { fry: [6, 3.3], juvenile: [10, 5.6], adult: [24, 13.3] };
/** Channels this build can fill; the others arrive with the mind layer and the phone app. */
const BUILT_CHANNELS: Channel[] = ['presence', 'teach', 'play'];
export const BUILD_CEILING = Math.min(ENRICHMENT_CAP, BUILT_CHANNELS.reduce((a, ch) => a + CHANNELS[ch].weight, 0) + COMFORT_WEIGHT);

// ------------------------------------------------------------ formatting

/** A real time in the tester's own clock with its offset, the same form everywhere in the report. */
export const realStamp = (ms: number): string => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  const offset = -d.getTimezoneOffset();
  const tz = `UTC${offset >= 0 ? '+' : '-'}${p(Math.floor(Math.abs(offset) / 60))}:${p(Math.abs(offset) % 60)}`;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} ${tz}`;
};

const f = (v: number, d = 2): string => {
  if (!Number.isFinite(v)) return '-';
  // Rounding a tiny negative number must not print as -0.0.
  return (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toFixed(d);
};
const pct = (v: number): string => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : '-');
const signed = (v: number, d = 2): string => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;
const up = (s: string): string => s.toUpperCase();

/** A duration in days, hours, minutes or seconds. */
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

// ------------------------------------------------------------ history helpers

/** The hourly sample nearest to a day ago, and the hours it covers. */
const dayAgo = (s: WorldState): { base: Sample | null; hours: number } => {
  let base: Sample | null = null;
  for (let i = s.history.length - 1; i >= 0; i--) {
    base = s.history[i];
    if (s.simTime - s.history[i].t >= 24 * 3_600_000) break;
  }
  return { base, hours: base ? (s.simTime - base.t) / 3_600_000 : 0 };
};

/**
 * Change per day of a reading over up to the last 24 hours, from the oldest
 * sample in that span (and no older than `since`, such as the fish's birth) to
 * the live value now. Null with less than two hours of history.
 */
const trend = (s: WorldState, key: keyof Sample, now: number | null, since = -Infinity): number | null => {
  const hist = s.history;
  if (now === null || hist.length < 2) return null;
  let then: Sample | null = null;
  for (let i = hist.length - 1; i >= 0; i--) {
    const x = hist[i];
    if (s.simTime - x.t > 24 * 3_600_000 || x.t < since) break;
    if (x[key] !== null && x[key] !== undefined) then = x;
  }
  if (!then) return null;
  const hours = (s.simTime - then.t) / 3_600_000;
  if (hours < 2) return null;
  return ((now - (then[key] as number)) / hours) * 24;
};

/** Hourly values of a reading, with the live value appended so the chart ends now. */
const series = (hist: Sample[], key: keyof Sample, live?: number | null): (number | null)[] => {
  const out = hist.map((x) => (x[key] ?? null) as number | null);
  if (live !== undefined) out.push(live);
  return out;
};

/** Difference per day of a cumulative ledger counter over the last day, or null without a baseline. */
const perDay = (s: WorldState, now: number, key: keyof Sample): number | null => {
  const { base, hours } = dayAgo(s);
  if (!base || hours < 3 || base[key] === undefined || base[key] === null) return null;
  return ((now - (base[key] as number)) / hours) * 24;
};

const lastCare = (s: WorldState, kind: CareEntry['kind']): CareEntry | null => {
  for (let i = s.careLog.length - 1; i >= 0; i--) if (s.careLog[i].kind === kind) return s.careLog[i];
  return null;
};

/** How long ago a kind of care last happened, even when the bounded log has forgotten it. */
const agoKind = (s: WorldState, kind: CareEntry['kind']): string => {
  const t = s.lastCareAt?.[kind] ?? lastCare(s, kind)?.t;
  return t === undefined ? 'NOT YET' : agoText(s.simTime - t);
};

const devSince = (s: WorldState, t: number): CareEntry[] => s.careLog.filter((e) => e.kind === 'dev' && e.t >= t);

/** Hours the owner feeds at, and whether the fish has learned them (it needs repeated meals at the same hour). */
const usualFeedingHours = (s: WorldState): { text: string; learned: boolean } => {
  const h = s.ledger.feedHours;
  const max = Math.max(...h);
  if (max < 0.5) return { text: 'NONE YET', learned: false };
  const peaks: number[] = [];
  for (let i = 0; i < 24; i++) {
    const prev = h[(i + 23) % 24];
    const next = h[(i + 1) % 24];
    if (h[i] >= max * 0.35 && h[i] >= prev && h[i] >= next) peaks.push(i);
  }
  return { text: peaks.slice(0, 4).map((i) => `${String(i).padStart(2, '0')}H`).join(' '), learned: max >= 1 };
};

const nextStageOf = (stage: Stage): Stage | null => STAGES[STAGES.indexOf(stage) + 1] ?? null;

/**
 * Growth gained per day over up to the last day of hourly samples, for this
 * fish only, with growth added by the DEV button taken out. Null with less
 * than six hours of history.
 */
export const measuredRate = (s: WorldState): number | null => {
  const fish = s.fish;
  if (!fish?.alive) return null;
  let base: Sample | null = null;
  for (let i = s.history.length - 1; i >= 0; i--) {
    const x = s.history[i];
    if (x.t < fish.bornAt || x.growth === null) break;
    base = x;
    if (s.simTime - x.t >= 24 * 3_600_000) break;
  }
  if (!base || base.growth === null) return null;
  const hours = (s.simTime - base.t) / 3_600_000;
  if (hours < 6) return null;
  const devGrowth = devSince(s, base.t).filter((e) => e.detail === 'GROWTH +5').length * 5;
  return ((fish.growth - base.growth - devGrowth) / hours) * 24;
};

/** Growth points at which the fish no longer fits a tank with this shorter side. */
export const crampPoint = (short: number): number => {
  let lo = 0;
  let hi = 400;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (lengthFor(mid) < short * 1.05) lo = mid;
    else hi = mid;
  }
  return lo;
};

/** Pearls earned per day lately, from the daybook or the running day. */
const pearlRate = (s: WorldState): number => {
  const rows = s.daybook.slice(-3);
  if (rows.length) return rows.reduce((a, r) => a + (r.pearls ?? 0), 0) / rows.length;
  const d = s.ledger.day;
  return d.hours > 2 ? (d.pearls / d.hours) * 24 : 0;
};

// ------------------------------------------------------------ sections

const growthSection = (s: WorldState): RSection => {
  const lines: RLine[] = [];
  const charts: RChart[] = [];
  const fish = s.fish;
  if (!fish?.alive) {
    lines.push({ label: 'NO LIVING FISH', note: s.egg ? `THE EGG IS ${pct(s.egg.progress)} DEVELOPED; IT HATCHES AFTER FIVE MINUTES IN CLEAN WATER.` : undefined });
    return { id: 'growth', title: 'GROWTH', lines, charts: [{ label: 'GROWTH PER DAY', values: s.daybook.map((r) => r.growthGained), span: `${s.daybook.length}D`, unit: 'PTS' }] };
  }
  const g = growthOf(s, fish);
  const measured = measuredRate(s);
  const pace = measured ?? g.ratePerDay;
  const L = lengthFor(fish.growth);
  const age = (s.simTime - fish.bornAt) / 86_400_000;
  lines.push({ label: 'STAGE', value: `${up(fish.stage)} ${Math.round(L)}PX` });
  lines.push({ label: 'GROWTH POINTS', value: f(fish.growth, 1) });
  lines.push({
    label: 'RATE NOW',
    value: `${signed(g.ratePerDay)}/DAY`,
    level: g.ratePerDay < 0 ? 'bad' : g.ratePerDay < 0.6 * g.pace ? 'watch' : 'ok',
    note: `RATE = PACE X (NUTRITION X HEALTH X (1 + ENRICHMENT) X SPACE - SHRINK). PACE FALLS BY E EVERY ${GROWTH_SLOWING} POINTS: ${f(g.pace)} A DAY AT THIS SIZE. IT DIPS BEFORE EACH MEAL.`,
  });
  lines.push({
    label: 'LAST 24H',
    value: measured === null ? 'TOO SOON' : `${signed(measured)}/DAY`,
    note: `DESIGN AT THIS SIZE: ${f(g.pace)} WITH FEEDING AND CLEAN WATER ONLY, ${f(1.8 * g.pace)} WITH FULL ENRICHMENT. THIS BUILD ALLOWS AT MOST ${f((1 + BUILD_CEILING) * g.pace)}.`,
  });
  lines.push({
    label: 'NUTRITION',
    value: f(g.nutrition),
    bar: g.nutrition,
    level: g.nutrition < 0.5 ? 'bad' : g.nutrition < 0.8 ? 'watch' : 'ok',
    note:
      age < 1 && s.careLog.every((e) => e.kind !== 'feed')
        ? 'THE YOLK SAC FEEDS A NEW FRY FOR ITS FIRST DAY, SO NUTRITION READS FULL WITHOUT ANY FOOD.'
        : `IT DIGESTED ${pct(g.share)} OF ITS NEED; IRREGULAR MEAL TIMES SCALE THAT BY ${f(g.regularityFactor)} (REGULARITY ${f(g.regularity)}).`,
  });
  lines.push({ label: 'HEALTH', value: f(g.health), bar: g.health, level: level(1 - g.health, 0.2, 0.5) });
  const forced = s.debug.enrichmentOverride !== null;
  lines.push({
    label: 'ENRICHMENT',
    value: `${f(g.enrichment)}/${f(BUILD_CEILING)}`,
    bar: g.enrichment / BUILD_CEILING,
    level: forced ? 'watch' : 'ok',
    note: forced ? 'FORCED TO 0.80 BY THE DEV BUTTON; THE CHANNELS BELOW SHOW WHAT THE FISH WOULD EARN WITHOUT IT.' : `THE DESIGN CAP IS ${f(ENRICHMENT_CAP)}; THIS BUILD CAN REACH ${f(BUILD_CEILING)}.`,
  });
  const biggerTank = nextTankPrice(s) !== null;
  lines.push({
    label: 'SPACE',
    value: f(g.growFactor),
    bar: g.growFactor,
    level: g.growFactor < 1 ? (g.growFactor < 0.5 ? 'bad' : 'watch') : 'ok',
    note:
      g.cramp > 0
        ? biggerTank
          ? `THE FISH HAS OUTGROWN THE ${tankTier(s).name} TANK; A BIGGER TANK RESTORES GROWTH.`
          : 'THE FISH HAS OUTGROWN THE LARGEST TANK; NO BIGGER TANK EXISTS, SO THIS IS ITS FULL SIZE.'
        : undefined,
  });
  if (g.shrink > 0)
    lines.push({
      label: 'UNDERFED',
      value: `-${f(g.shrink)}/DAY`,
      level: g.ratePerDay < 0 ? 'bad' : 'watch',
      note: g.ratePerDay < 0 ? 'NUTRITION UNDER 0.50 MAKES THE FISH SHRINK.' : 'NUTRITION UNDER 0.50 TAKES THIS MUCH OFF ITS GROWTH EACH DAY.',
    });

  // What holds growth back most, measured against what this build can reach.
  const rateWith = (n: number, h: number, e: number, sp: number) => g.pace * (n * h * (1 + e) * sp - 2 * Math.max(0, 0.5 - n));
  const flow = healthFlowOf(s, fish, g.nutrition, g.cramp, effectiveStress(fish));
  const drains = drainsOf(flow);
  const presence = channelSum(s.ledger, 'presence');
  const games = channelSum(s.ledger, 'play');
  const gains = [
    {
      what: 'NUTRITION',
      gain: rateWith(1, g.health, g.enrichment, g.growFactor) - g.ratePerDay,
      why: 1 - g.share >= 1 - g.regularityFactor ? `TOO LITTLE FOOD: IT DIGESTED ${pct(g.share)} OF ITS NEED.` : `IRREGULAR MEAL TIMES: REGULARITY ${f(g.regularity)}.`,
    },
    {
      what: 'HEALTH',
      gain: rateWith(g.nutrition, 1, g.enrichment, g.growFactor) - g.ratePerDay,
      why: drains.length ? `${drains[0][0]} IS DAMAGING IT.` : 'IT IS STILL RECOVERING FROM EARLIER HARM.',
    },
    {
      what: 'ENRICHMENT',
      gain: rateWith(g.nutrition, g.health, BUILD_CEILING, g.growFactor) - g.ratePerDay,
      why:
        presence < 16
          ? `ONLY ${Math.round(presence)} MINUTES TOGETHER IN 24 HOURS; 16 MINUTES GIVE 80% OF WHAT TIME TOGETHER CAN ADD.`
          : games < 2
            ? `${Math.round(games)} GAMES IN 24 HOURS; 2 GAMES GIVE 80% OF WHAT PLAY CAN ADD.`
            : 'THE TANK COULD BE MORE COMFORTABLE.',
    },
    { what: 'SPACE', gain: rateWith(g.nutrition, g.health, g.enrichment, 1) - g.ratePerDay, why: 'THE FISH HAS OUTGROWN ITS TANK.' },
  ].sort((a, b) => b.gain - a.gain);
  if (gains[0].gain > 0.02) {
    lines.push({ label: 'BIGGEST BRAKE', value: gains[0].what, note: `${gains[0].why} FIXING IT WOULD ADD ${f(gains[0].gain)} POINTS A DAY.` });
    for (const x of gains.slice(1)) if (x.gain > 0.02) lines.push({ label: `IF ${x.what} IDEAL`, value: `+${f(x.gain)}/DAY` });
  } else lines.push({ label: 'BIGGEST BRAKE', value: 'NONE', note: 'THE FISH GROWS AS FAST AS THIS BUILD ALLOWS.' });

  // Projections use growth measured over the last day, which smooths the dip before meals.
  const next = nextStageOf(fish.stage);
  const basis = measured === null ? 'THE CURRENT RATE' : 'THE LAST 24 HOURS';
  if (next && next !== 'behemoth') {
    const need = STAGE_START[next] - fish.growth;
    lines.push({ label: up(next), value: pace > 0.01 ? `IN ${f(daysToGrow(need, pace), 1)} DAYS` : 'NOT GROWING', note: `${f(need, 1)} POINTS TO GO, FROM THE PACE OF ${basis}, SLOWING AS IT GROWS.` });
  }
  if (fish.stage !== 'behemoth') {
    const need = STAGE_START.behemoth - fish.growth;
    const days = daysToGrow(need, pace);
    const lifeDay = fish.eggDays + age + days;
    lines.push({
      label: 'BEHEMOTH',
      value: pace > 0.01 ? `IN ${f(days, 1)} DAYS` : 'NOT GROWING',
      note:
        pace > 0.01
          ? `ON DAY ${f(lifeDay, 0)} COUNTED FROM THE EGG, FROM THE PACE OF ${basis}, SLOWING AS IT GROWS. THE DESIGN RECORD SAYS ABOUT DAY 110 WITH FULL ENRICHMENT AND DAY 200 WITH FEEDING AND CLEAN WATER ONLY.`
          : undefined,
    });
  }

  // How long until the fish outgrows this tank, and whether the next tank is affordable by then.
  const tier = tankTier(s);
  const runway = crampPoint(tier.short) - fish.growth;
  const price = nextTankPrice(s);
  const rate = pearlRate(s);
  lines.push({
    label: 'ROOM TO GROW',
    value: runway <= 0 ? 'NONE' : pace > 0.01 ? `${f(daysToGrow(runway, pace), 1)} DAYS` : `${f(runway, 1)} PTS`,
    level: runway <= 0 ? 'bad' : pace > 0.01 && daysToGrow(runway, pace) < 3 ? 'watch' : 'ok',
    note:
      price === null
        ? `THE ${tier.name} TANK IS THE LARGEST.`
        : `THE ${TANK_TIERS[s.tankTier + 1].name} TANK COSTS ${price} PEARLS; YOU HAVE ${s.pearls}${rate > 0 && s.pearls < price ? ` AND EARN ABOUT ${f(rate, 1)} A DAY, SO ABOUT ${f((price - s.pearls) / rate, 1)} DAYS MORE` : ''}.`,
  });

  // Stage times against the design table.
  const log = fish.stageLog;
  for (let i = 0; i + 1 < log.length; i++) {
    const days = (log[i + 1].t - log[i].t) / 86_400_000;
    const design = DESIGN_STAGE_DAYS[log[i].stage];
    lines.push({
      label: `${up(log[i].stage)} LASTED`,
      value: `${f(days, 1)} DAYS`,
      note: design ? `DESIGN: ${design[1]} DAYS WITH FULL ENRICHMENT, ${design[0]} WITH FEEDING AND CLEAN WATER ONLY.` : undefined,
    });
  }

  // Enrichment channels this build fills, with the worth of the next step.
  const C = g.nutrition * g.health * g.growFactor;
  for (const ch of BUILT_CHANNELS) {
    const c = CHANNELS[ch];
    const amount = channelSum(s.ledger, ch);
    const value = c.weight * (1 - Math.exp(-amount / c.k));
    const stepAmount = ch === 'presence' ? 16 : 1;
    const nextValue = c.weight * (1 - Math.exp(-(amount + stepAmount) / c.k));
    const shown = ch === 'presence' ? `${Math.round(amount)} MIN` : ch === 'teach' ? `${Math.round(amount)} LESSONS` : `${Math.round(amount)} GAMES`;
    const more = ch === 'presence' ? '16 MORE MINUTES' : ch === 'teach' ? 'ONE MORE LESSON' : 'ONE MORE GAME';
    lines.push({
      label: c.label,
      value: `${f(value)}/${f(c.weight)}`,
      bar: value / c.weight,
      note: `${shown} IN 24H. ${more} WOULD ADD ${f(C * (nextValue - value), 3)} POINTS A DAY.`,
    });
  }
  const cp = comfortParts(s);
  lines.push({
    label: 'COMFORT',
    value: `${f(COMFORT_WEIGHT * cp.total)}/${f(COMFORT_WEIGHT)}`,
    bar: cp.total,
    note: `PLANTS ${f(cp.plantScore)} X 0.35, ROCKS ${f(cp.decorScore)} X 0.20, CLEAN ${f(cp.clean)} X 0.30, ROOM ${f(cp.space)} X 0.15. ROCKS BEYOND THE SECOND ADD NOTHING.`,
  });
  const missing = (Object.keys(CHANNELS) as Channel[]).filter((ch) => !BUILT_CHANNELS.includes(ch));
  lines.push({ label: 'NOT YET BUILT', value: `${missing.length} CHANNELS`, note: `${missing.map((ch) => CHANNELS[ch].label).join(', ')} ARRIVE WITH THE MIND AND THE PHONE APP.` });

  const mindStage = mindStageOf(fish);
  lines.push({ label: 'MIND', value: `${f(fish.mind, 1)} ${MIND_STAGES[mindStage]}`, note: `BOTTLES GO NO FURTHER THAN ${MIND_STAGES[MIND_CAP_BY_STAGE[fish.stage]]} AT THIS BODY STAGE.` });

  if (fish.stage === 'juvenile') {
    const form = formFrom(fish.care, juvenileHours(fish, s.simTime));
    const traits = [
      form.eyeScale > 1.2 ? 'LARGE EYES' : null,
      form.finScale > 1.2 ? 'LONG FINS' : null,
      form.tailScale > 1.2 ? 'A BROAD TAIL' : null,
      form.barbels > 0.3 ? 'BARBELS' : null,
      form.blotches > 0.1 ? 'CAMOUFLAGE BLOTCHES' : null,
      form.scars > 0.2 ? 'SCARS' : null,
    ].filter(Boolean);
    lines.push({ label: 'ADULT FORM SO FAR', value: traits.length ? `${traits.length} TRAITS` : 'PLAIN', note: traits.length ? `HEADING FOR ${traits.join(', ')}.` : 'NO CARE HAS DOMINATED YET.' });
  }

  const own = (k: keyof Sample) => s.history.map((x) => (x.t >= fish.bornAt ? ((x[k] ?? null) as number | null) : null));
  charts.push({ label: 'GROWTH POINTS', values: [...own('growth'), fish.growth], span: `${s.history.length}H`, unit: 'PTS' });
  charts.push({ label: 'GROWTH PER DAY', values: s.daybook.map((r) => r.growthGained), span: `${s.daybook.length}D`, unit: 'PTS' });
  charts.push({ label: 'NUTRITION', values: [...own('nutrition'), g.nutrition], span: `${s.history.length}H`, unit: '' });
  return { id: 'growth', title: 'GROWTH', lines, charts };
};

const careSection = (s: WorldState, input: ReportInput): RSection => {
  const lines: RLine[] = [];
  const fish = s.fish;
  // A meal is half a day's need. A growing fish needs more each day, so the day's food is
  // measured against the need over the same day (needRolling), not against today's size.
  const meal = fish?.alive ? Math.max(1e-6, fish.needRolling / 2) : mealSize(fish?.growth ?? 0);
  const inMeals = (v: number | null) => (v === null ? '-' : f(v / Math.max(1e-6, meal), 1));
  const { hours } = dayAgo(s);
  const fishAge = fish?.alive ? (s.simTime - fish.bornAt) / 86_400_000 : 0;
  const window = hours >= 23 ? '24H' : `${Math.max(0, Math.round(hours))}H`;
  const L = s.ledger;
  const dropped = perDay(s, L.foodDropped, 'foodDropped');
  const eaten = perDay(s, L.foodEaten, 'foodEaten');
  const rotted = perDay(s, L.foodRotted, 'foodRotted');
  const vacuumed = perDay(s, L.foodVacuumed, 'foodVacuumed');
  const over = perDay(s, L.foodOver, 'foodOver');
  const inWater = s.pellets.reduce((a, p) => a + p.value, 0);
  lines.push({
    label: `MEALS A DAY (${window})`,
    value: `${inMeals(dropped)} DROP ${inMeals(eaten)} ATE`,
    // A fry lives on its yolk for its first day, so missing meals only count after that.
    level: fish?.alive && fishAge >= 1 && eaten !== null && hours >= 12 && eaten < meal ? 'bad' : 'ok',
    note: `A MEAL IS HALF OF WHAT THE FISH NEEDED OVER THE LAST DAY (${f(meal)} FOOD UNITS). TWO MEALS A DAY KEEP IT FED.`,
  });
  if (inWater > 0) lines.push({ label: 'IN THE WATER NOW', value: `${inMeals(inWater)} MEALS`, note: 'FOOD STILL SINKING OR LYING ON THE GRAVEL; IT ROTS HALF AN HOUR AFTER IT SETTLES.' });
  lines.push({
    label: 'ROTTED A DAY',
    value: `${inMeals(rotted)} MEALS`,
    level: rotted !== null && rotted > meal ? 'bad' : rotted !== null && rotted > meal * 0.4 ? 'watch' : 'ok',
    note: 'UNEATEN FOOD ROTS INTO AMMONIA.',
  });
  if (vacuumed !== null && vacuumed > 0.05 * meal)
    lines.push({
      label: 'VACUUMED A DAY',
      value: `${inMeals(vacuumed)} MEALS`,
      level: vacuumed > meal ? 'watch' : 'ok',
      note: 'UNEATEN FOOD THE GRAVEL VACUUM LIFTED BEFORE IT ROTTED. MORE THAN A MEAL A DAY MEANS TOO MUCH FOOD.',
    });
  if (over !== null && over > 0.05 * meal)
    lines.push({ label: 'OVEREATEN A DAY', value: `${inMeals(over)} MEALS`, level: 'watch', note: 'FOOD EATEN PAST A FULL STOMACH BRINGS SWIM BLADDER TROUBLE; A GREEDY FISH KEEPS EATING.' });
  lines.push({ label: 'LAST MEAL', value: agoKind(s, 'feed') });
  const fedEver = L.feedHours.reduce((a, b) => a + b, 0) >= 1;
  const usual = usualFeedingHours(s);
  lines.push({
    label: 'USUAL FEEDING',
    value: usual.text,
    note: usual.learned
      ? 'THE FISH HAS LEARNED THESE HOURS AND BEGS AT THE SURFACE IN THE HOUR BEFORE THEM.'
      : 'THE FISH LEARNS A FEEDING HOUR AFTER SEVERAL MEALS AT IT; IT HAS NOT YET.',
  });
  if (fish?.alive) {
    const reg = feedingRegularity(L);
    lines.push({
      label: 'REGULARITY',
      value: fedEver ? f(reg) : 'NO HISTORY',
      bar: fedEver ? reg : undefined,
      level: fedEver && reg < 0.5 ? 'watch' : 'ok',
      note: fedEver ? 'IRREGULAR MEALS COST UP TO 20% OF NUTRITION.' : 'NO MEALS IN THE LAST WEEK OR SO, SO REGULARITY CANNOT BE JUDGED.',
    });
    lines.push({ label: 'EXPECTS FOOD NOW', value: f(anticipationOf(s)) });
    const fill = clamp01(fish.stomach / capacity(fish.growth));
    lines.push({ label: 'STOMACH', value: pct(fill), bar: fill });
    const hunger = hungerOf(fish, L);
    lines.push({ label: 'HUNGER', value: f(hunger), bar: hunger, level: level(hunger, 0.55, 0.8) });
  }
  lines.push({ label: 'WATER CHANGE', value: agoKind(s, 'water'), note: lastCare(s, 'water')?.detail });
  lines.push({ label: 'GRAVEL VACUUM', value: agoKind(s, 'vacuum'), note: lastCare(s, 'vacuum')?.detail });
  lines.push({ label: 'GLASS WIPE', value: agoKind(s, 'wipe'), note: lastCare(s, 'wipe')?.detail });

  // Pearls: where they came from, and what each rule needs now.
  const sources = Object.entries(L.pearlsEarned)
    .filter(([, n]) => (n ?? 0) > 0)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .map(([k, n]) => `${up(k)} ${n}`)
    .join(', ');
  lines.push({ label: 'PEARLS', value: `${s.pearls}`, note: `TODAY +${L.day.pearls}. SINCE THE TANK BEGAN: ${sources || 'NONE'}; SPENT ${L.pearlsSpent}.` });
  if (s.wishLog.length) {
    const yes = s.wishLog.filter((w) => w.accepted).length;
    const recent = s.wishLog
      .slice(-3)
      .reverse()
      .map((w) => `${w.answer === 'unclear' ? 'UNCLEAR' : w.accepted ? 'YES' : 'NO'} TO ${w.asked.toUpperCase().slice(0, 24)}`)
      .join('; ');
    const judge = { claude: 'CLAUDE', offline: 'THE STAND-IN FOR CLAUDE', dev: 'A DEVELOPER' }[s.wishLog[s.wishLog.length - 1].source];
    lines.push({ label: 'WISHES', value: `${yes} OF ${s.wishLog.length} WANTED`, note: `LATEST: ${recent}. JUDGED BY ${judge}; THE FISH'S OWN NUMBERS DECIDED.` });
  }
  if (s.want) lines.push({ label: 'WANTS BY ITSELF', value: up(s.want.kind), note: `FOR ${span(s.simTime - s.want.since)}; IT LAPSES AFTER A DAY.` });
  // The message bottle: how many messages went each way, never their words.
  lines.push(...bottleReportLines(s, fish?.alive ? mindStageOf(fish) : null));
  // What stands in the tank, layer by layer, and what waits in the store.
  const layerList = (layer: number): string => {
    const parts: string[] = [];
    const count = (n: number, one: string, many: string) => n && parts.push(`${n} ${n === 1 ? one : many}`);
    const at = (z: number) => (z > 0.5 ? 1 : 0) === layer;
    count(s.decor.filter((d) => d.kind === 'rock' && at(d.z)).length, 'ROCK', 'ROCKS');
    count(s.decor.filter((d) => d.kind === 'cave' && at(d.z)).length, 'CAVE', 'CAVES');
    count(s.decor.filter((d) => d.kind === 'wish' && at(d.z)).length, 'WISHED THING', 'WISHED THINGS');
    count(s.plants.filter((p) => at(p.z)).length, 'PLANT', 'PLANTS');
    count(s.snails.filter((n) => at(n.z)).length, 'SNAIL', 'SNAILS');
    return parts.join(', ') || 'NOTHING';
  };
  lines.push({ label: 'SCENERY', value: `${s.decor.length} THINGS`, note: `FRONT: ${layerList(0)}. BACK: ${layerList(1)}. STORED: ${s.stored.length}.` });
  const mealWait = Math.max(0, 3 * 3_600_000 - (s.simTime - L.lastMealReward));
  const waterWait = Math.max(0, 2 * 86_400_000 - (s.simTime - L.lastWaterReward));
  const hungryEnough = fish?.alive ? fish.stomach < capacity(fish.growth) * 0.55 : false;
  const rules = [
    `MEAL +1 WHEN THE STOMACH IS UNDER 55% FULL, 3 HOURS APART, 3 A DAY: ${L.pearlMealsToday >= 3 ? 'DONE FOR TODAY' : mealWait > 0 ? `NEXT IN ${span(mealWait)}` : hungryEnough ? 'READY' : 'NOT HUNGRY ENOUGH'}`,
    `WATER CHANGE +2 WHEN NITRATE IS OVER 15, EVERY 2 DAYS: ${waterWait > 0 ? `NEXT IN ${span(waterWait)}` : s.water.nitrate > 15 ? 'READY' : `NITRATE ${f(s.water.nitrate, 0)}`}`,
    `VACUUM +1 WHEN DEBRIS IS OVER 0.5: ${s.water.detritus > 0.5 ? 'READY' : 'NOT YET'}`,
    `WIPE +1 WHEN ALGAE IS OVER 15%: ${s.water.algae > 0.15 ? 'READY' : 'NOT YET'}`,
    `GAMES UP TO +5 EACH FOR 3 A DAY: ${L.gamesToday} PLAYED`,
    'FIRST VISIT EACH DAY +1',
  ];
  lines.push({ label: 'PEARL RULES', note: rules.join('. ') + '.' });

  const presence = channelSum(L, 'presence');
  const accel = L.accelPresence.reduce((a, b) => a + b, 0);
  lines.push({
    label: 'TIME TOGETHER 24H',
    value: `${Math.round(presence)} MIN`,
    level: presence > 1 && accel / presence > 0.5 ? 'watch' : 'ok',
    note: presence > 1 && accel > 0 ? `${pct(accel / presence)} OF IT PASSED AT A SPED-UP TIME, SO BOND AND ENRICHMENT READ HIGHER THAN AN OWNER WOULD EARN.` : 'COUNTS WHILE THE PAGE IS VISIBLE.',
  });
  if (fish) {
    const bondTrend = trend(s, 'bond', fish.bond, fish.bornAt);
    lines.push({ label: 'BOND', value: `${f(fish.bond)}${bondTrend === null ? '' : ` ${signed(bondTrend)}/D`}`, bar: fish.bond, note: 'RISES WHILE YOU WATCH, FEED AND PLAY; FALLS AFTER A DAY ALONE. TAPS FRIGHTEN A FISH WITH A WEAK BOND.' });
  }

  // Which of the owner's verbs the tester has tried.
  const tried = new Set<string>(s.careLog.map((e) => e.kind));
  const all = input.telemetry?.stats();
  if (all && all.events.startled + all.events.curious + all.events.ignored > 0) tried.add('tap');
  if (all?.seen.includes('follow')) tried.add('drag');
  const verbs = ['feed', 'water', 'vacuum', 'wipe', 'trim', 'game', 'buy', 'arrange', 'tap', 'drag', ...(wishesOpen(s) ? ['wish'] : [])];
  const notTried = verbs.filter((v) => !tried.has(v));
  lines.push({ label: 'NOT TRIED YET', value: notTried.length ? `${notTried.length} OF ${verbs.length}` : 'NONE', note: notTried.length ? notTried.map(up).join(', ') + '.' : undefined });

  const recent = s.careLog.slice(-8).reverse();
  if (recent.length) {
    lines.push({ label: 'RECENT CARE', note: 'NEWEST FIRST, BY THE TANK CLOCK.' });
    for (const e of recent) {
      const amount = e.kind === 'feed' && e.amount !== undefined ? ` ${f(e.amount / Math.max(1e-6, meal), 1)} MEAL` : e.kind === 'game' && e.amount !== undefined ? ` SCORE ${e.amount}` : '';
      lines.push({ label: `${clockAt(s, e.t)} ${up(e.kind)}${amount}`, value: e.auto ? 'AUTO' : e.kind === 'dev' ? 'DEV' : '', note: e.kind === 'dev' || e.kind === 'buy' || e.kind === 'name' || e.kind === 'arrange' || e.kind === 'wish' ? e.detail : undefined });
    }
  }
  return { id: 'care', title: 'CARE', lines };
};

/** The reading under which each health drain stops. */
const HARMLESS_AT: Record<string, string> = {
  AMMONIA: 'AMMONIA UNDER 0.25',
  NITRITE: 'NITRITE UNDER 0.50',
  NITRATE: 'NITRATE UNDER 50',
  STARVING: 'NUTRITION OVER 0.45',
  'WHITE SPOT': 'WHITE SPOT UNDER 0.30',
  'FIN ROT': 'FIN ROT UNDER 0.30',
  'SWIM BLADDER': 'SWIM BLADDER UNDER 0.40',
  'CRAMPED TANK': 'A BIGGER TANK',
};

const healthSection = (s: WorldState): RSection => {
  const lines: RLine[] = [];
  const charts: RChart[] = [];
  const fish = s.fish;
  const lastDeath = s.deaths[s.deaths.length - 1];
  if (!fish?.alive) {
    lines.push({ label: fish ? 'THE FISH HAS DIED' : 'NO FISH YET' });
  } else {
    const g = growthOf(s, fish);
    const eff = effectiveStress(fish);
    const flow = healthFlowOf(s, fish, g.nutrition, g.cramp, eff);
    const net = flow.netPerHour * 24;
    const hTrend = trend(s, 'health', fish.health, fish.bornAt);
    lines.push({ label: 'HEALTH', value: `${f(fish.health)}${hTrend === null ? '' : ` ${signed(hTrend)}/D`}`, bar: fish.health, level: level(1 - fish.health, 0.2, 0.5) });
    // The direction comes from the net flow: healing happens only while total damage stays under 0.024 a day.
    if (net < -0.0005) {
      lines.push({ label: 'LOSING', value: `${f(-net)}/DAY`, level: 'bad', note: `AT THIS PACE HEALTH RUNS OUT IN ${f(fish.health / -net, 1)} DAYS.` });
    } else if (net > 0 && fish.health < 0.999) {
      lines.push({ label: 'RECOVERING', value: `+${f(net)}/DAY`, note: `FULL HEALTH IN ABOUT ${f((1 - fish.health) / net, 1)} DAYS.` });
    } else {
      lines.push({ label: fish.health < 1 ? 'NOT RECOVERING' : 'STEADY', level: fish.health < 1 ? 'watch' : 'ok' });
    }
    for (const [name, drain] of drainsOf(flow)) lines.push({ label: `  ${name}`, value: `-${f(drain)}/DAY`, note: `IT STOPS WITH ${HARMLESS_AT[name] ?? '-'}.` });
    if (flow.recovery === 0 && fish.health < 1) {
      const blockers: string[] = [];
      if (flow.damage >= 0.001) blockers.push('ALL DAMAGE MUST STOP');
      if (g.nutrition <= 0.6) blockers.push(`NUTRITION ${f(g.nutrition)} MUST RISE ABOVE 0.60`);
      if (blockers.length) lines.push({ label: 'HEALING BLOCKED', level: 'watch', note: `${blockers.join(', AND ')}. HEALING IS ALL OR NOTHING.` });
    }
    const st = stressTargetOf(s, fish, g.nutrition, g.cramp);
    lines.push({ label: 'STRESS', value: f(eff), bar: eff, level: level(eff, 0.4, 0.55), note: 'STRESS HARMS ONLY THROUGH WHITE SPOT, WHICH COMES ABOVE 0.55, AND THROUGH SLOWER RECOVERY.' });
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

    // Each illness: its level, which way it is heading and how fast, and what drives it.
    const ill = fish.illness;
    const dirt = finrotDirtOf(s);
    const ichRate = (eff > 0.55 ? 0.02 * (eff - 0.55) : -0.008 * (1 - eff)) * 24;
    const finRate = (dirt > 0.35 ? 0.015 * (dirt - 0.35) : -0.006) * 24;
    const sbRate = fish.stomach < capacity(fish.growth) * 0.25 ? -0.24 : 0;
    const clock = (v: number, rate: number) => (rate > 0 && v < 0.3 ? ` IT HARMS IN ${f((0.3 - v) / rate, 1)} DAYS.` : '');
    const shown = (v: number, rate: number) => `${f(v)} ${v <= 0 && rate < 0 ? '' : `${signed(rate)}/D`}`.trim();
    lines.push({ label: 'WHITE SPOT', value: shown(ill.ich, ichRate), level: level(ill.ich, 0.15, 0.3), note: `FOLLOWS STRESS ABOVE 0.55 (NOW ${f(eff)}).${clock(ill.ich, ichRate)}` });
    lines.push({ label: 'FIN ROT', value: shown(ill.finrot, finRate), level: level(ill.finrot, 0.15, 0.3), note: `FOLLOWS FIN-ROT DIRT ${f(dirt)}: IT GROWS ABOVE 0.35 AND HEALS BELOW.${clock(ill.finrot, finRate)}` });
    lines.push({ label: 'SWIM BLADDER', value: shown(ill.swimBladder, sbRate), level: level(ill.swimBladder, 0.2, 0.4), note: 'COMES FROM EATING PAST A FULL STOMACH; IT HEALS ONLY WHILE THE STOMACH IS NEARLY EMPTY, SO FASTING CURES IT.' });
    if (hoursSinceOwner(s) > 1) lines.push({ label: 'ALONE FOR', value: span(hoursSinceOwner(s) * 3_600_000) });
  }
  if (lastDeath) {
    lines.push({
      label: 'LAST DEATH',
      value: `${lastDeath.name ? up(lastDeath.name) : 'UNNAMED'} DAY ${f(lastDeath.ageDays, 1)}`,
      level: lastDeath.byDev ? 'ok' : 'bad',
      note: lastDeath.byDev
        ? 'KILLED WITH THE DEV BUTTON.'
        : `${up(lastDeath.stage)} IN THE ${lastDeath.tank} TANK. ${lastDeath.drains.length ? lastDeath.drains.map(([k, v]) => `${k} -${f(v)}/DAY`).join(', ') : 'NO DRAIN RECORDED'}. NITRATE ${f(lastDeath.readings.nitrate ?? 0, 0)}, AMMONIA ${f(lastDeath.readings.ammonia ?? 0)}.`,
    });
  }
  const born = fish?.alive ? fish.bornAt : Infinity;
  const own = (k: keyof Sample) => s.history.map((x) => (x.t >= born ? ((x[k] ?? null) as number | null) : null));
  charts.push({ label: 'HEALTH', values: [...own('health'), fish?.alive ? fish.health : null], span: `${s.history.length}H`, unit: '' });
  charts.push({ label: 'STRESS', values: [...own('stress'), fish?.alive ? effectiveStress(fish) : null], span: `${s.history.length}H`, unit: '', danger: 0.55 });
  charts.push({ label: 'LOWEST HEALTH A DAY', values: s.daybook.map((r) => r.healthMin), span: `${s.daybook.length}D`, unit: '' });
  return { id: 'health', title: 'HEALTH', lines, charts };
};

const waterSection = (s: WorldState): RSection => {
  const w = s.water;
  const lines: RLine[] = [];
  const tier = tankTier(s);
  const reading = (label: string, key: 'ammonia' | 'nitrite' | 'nitrate' | 'algae' | 'detritus', value: number, watch: number, bad: number, d: number, note?: string) => {
    const t = trend(s, key, value);
    lines.push({ label, value: `${f(value, d)}${t === null ? '' : ` ${signed(t, d)}/D`}`, level: level(value, watch, bad), note });
  };
  reading('AMMONIA', 'ammonia', w.ammonia, 0.15, 0.25, 2, 'HARMS ABOVE 0.25. THE FILTER TURNS IT INTO NITRITE.');
  reading('NITRITE', 'nitrite', w.nitrite, 0.3, 0.5, 2, 'HARMS ABOVE 0.50. THE FILTER TURNS IT INTO NITRATE.');
  reading('NITRATE', 'nitrate', w.nitrate, 30, 50, 1, 'STRESSES ABOVE 30 AND HARMS ABOVE 50. ONLY PLANTS AND WATER CHANGES REMOVE IT.');
  reading('ALGAE', 'algae', w.algae, 0.2, 0.4, 2, 'GROWS ON NITRATE ABOVE 10 IN THE LIGHT; SNAILS AND PLANTS HOLD IT BACK.');
  reading('DEBRIS', 'detritus', w.detritus, tier.volume * 0.015, tier.volume * 0.03, 2, 'ROTTING FOOD AND WASTE; IT RELEASES AMMONIA AS IT ROTS.');

  // Where the nitrogen goes over a day, and when the water will need changing.
  const L = s.ledger;
  const made = perDay(s, L.ammoniaMade, 'ammoniaMade');
  const nitrateMade = perDay(s, L.nitrateMade, 'nitrateMade');
  const taken = perDay(s, L.nitrateTaken, 'nitrateTaken');
  const changed = perDay(s, L.nitrateChanged, 'nitrateChanged');
  if (made !== null && nitrateMade !== null && taken !== null) {
    lines.push({
      label: 'NITROGEN A DAY',
      value: `${f(made)} MADE`,
      note: `THE FISH AND ROTTING FOOD MADE ${f(made)} PPM OF AMMONIA; THE FILTER TURNED ${f(nitrateMade)} INTO NITRATE; PLANTS TOOK ${f(taken)}; WATER CHANGES REMOVED ${f(changed ?? 0)}.`,
    });
    const gross = nitrateMade - taken;
    if (gross > 0.01) {
      const to40 = w.nitrate < 40 ? (40 - w.nitrate) / gross : 0;
      const to50 = w.nitrate < 50 ? (50 - w.nitrate) / gross : 0;
      lines.push({
        label: 'NITRATE CLOCK',
        value: w.nitrate < 40 ? `40 IN ${f(to40, 1)}D` : 'OVER 40',
        level: w.nitrate >= 40 || to40 < 1 ? 'watch' : 'ok',
        note: `IT RISES ${f(gross)} A DAY AFTER PLANTS.${w.nitrate < 50 ? ` IT REACHES 50 IN ${f(to50, 1)} DAYS.` : ''} A 30% CHANGE EVERY ${f(12 / gross, 1)} DAYS KEEPS IT UNDER 40.`,
      });
    } else lines.push({ label: 'NITRATE CLOCK', value: 'NOT RISING', note: 'THE PLANTS TAKE ALL THE NITRATE THE FILTER MAKES.' });
  }

  // What the filter can clear in a day against what the tank made over the last day.
  const fish = s.fish?.alive ? s.fish : null;
  const madePerDay = ((fish ? fish.digestedRolling * 2 + massFor(fish.growth) * 0.08 * 24 : 0) + w.detritus * 8 * (1 - Math.exp(-24 / 10))) / tier.volume;
  const canClearPerDay = w.aob * 0.15 * 24;
  const headroom = madePerDay > 1e-6 ? canClearPerDay / madePerDay : Infinity;
  lines.push({
    label: 'FILTER HEADROOM',
    value: Number.isFinite(headroom) ? `${f(headroom, 1)}X` : 'IDLE',
    level: headroom < 1 && w.ammonia > 0.15 ? 'bad' : headroom < 1.3 && w.ammonia > 0.1 ? 'watch' : 'ok',
    note: 'WHAT THE BACTERIA CAN CLEAR IN A DAY OVER THE AMMONIA MADE IN THE LAST DAY. A SETTLED TANK SITS NEAR 3.5X; A NEW FRY KEEPS IT NEAR 1X FOR ITS FIRST WEEK.',
  });
  const dirtTerms = (
    [
      ['AMMONIA', w.ammonia / 0.8],
      ['NITRITE', w.nitrite / 1.5],
      ['NITRATE', Math.max(0, w.nitrate - 40) / 60],
      ['DEBRIS', w.detritus / (tier.volume * 0.04)],
    ] as [string, number][]
  ).sort((a, b) => b[1] - a[1]);
  const finDirt = finrotDirtOf(s);
  lines.push({
    label: 'FIN-ROT DIRT',
    value: f(finDirt),
    bar: finDirt,
    level: level(finDirt, 0.25, 0.35),
    note: `${finDirt > 0.01 ? `MOSTLY ${dirtTerms[0][0]}. ` : ''}FIN ROT GROWS ABOVE 0.35.`,
  });
  lines.push({ label: 'LOOKS DIRTY', value: f(dirtOf(s)), bar: dirtOf(s), note: 'ALGAE, DEBRIS AND NITRATE: IT TINTS THE TANK OLIVE, ADDS MOTES AND LOWERS COMFORT.' });
  const cover = plantCover(s);
  const plantHealth = s.plants.length ? s.plants.reduce((a, p) => a + p.health, 0) / s.plants.length : 0;
  lines.push({ label: 'PLANTS', value: `${s.plants.length} ${pct(cover)} COVER`, note: `MEAN HEALTH ${f(plantHealth)}. COVER FROM 25% TO 60% IS COMFORTABLE; OVER 100% CROWDS THEM.` });
  lines.push({ label: 'SNAILS', value: String(s.snails.length) });
  lines.push({ label: 'TANK', value: `${tier.name} ${tier.volume}L` });
  const charts: RChart[] = [
    { label: 'AMMONIA', values: series(s.history, 'ammonia', w.ammonia), span: `${s.history.length}H`, unit: 'PPM', danger: 0.25 },
    { label: 'NITRITE', values: series(s.history, 'nitrite', w.nitrite), span: `${s.history.length}H`, unit: 'PPM', danger: 0.5 },
    { label: 'NITRATE', values: series(s.history, 'nitrate', w.nitrate), span: `${s.history.length}H`, unit: 'PPM', danger: 50 },
    { label: 'HIGHEST NITRATE A DAY', values: s.daybook.map((r) => r.nitrateMax), span: `${s.daybook.length}D`, unit: 'PPM', danger: 50 },
    { label: 'ALGAE', values: series(s.history, 'algae', w.algae), span: `${s.history.length}H`, unit: '' },
  ];
  return { id: 'water', title: 'WATER', lines, charts };
};

/** Plain-language readings of the behaviour statistics. They are heuristics, not measurements of feeling. */
export const behaviourVerdicts = (b: BehaviourStats, night = b.nightShare >= 0.5): { text: string; level: Level }[] => {
  const out: { text: string; level: Level }[] = [];
  if (b.seconds < 90) return [{ text: 'TOO EARLY TO JUDGE: WATCH FOR TWO MINUTES OR MORE.', level: 'ok' }];
  const top = b.shares[0];
  if (b.liveShare < 0.8) out.push({ text: `TIME WAS SPED UP FOR ${pct(1 - b.liveShare)} OF THIS WINDOW, SO NIGHT, HUNGER AND MEALS RAN FASTER THAN ITS MOVEMENTS.`, level: 'watch' });
  if (night) out.push({ text: `NIGHT TOOK ${pct(b.nightShare)} OF THIS WINDOW, AND A FISH SHOULD MOSTLY REST AT NIGHT; JUDGE VARIETY BY DAY.`, level: 'ok' });
  else if (b.nightShare >= 0.2) out.push({ text: `NIGHT TOOK ${pct(b.nightShare)} OF THIS WINDOW, SO SOME OF ITS RESTING WAS DUE.`, level: 'ok' });
  if (top && top.share > 0.6 && !(night && top.id === 'rest')) out.push({ text: `${up(top.id)} TAKES ${pct(top.share)} OF THE TIME.`, level: 'watch' });
  if (b.variety < 0.25 && !night) out.push({ text: 'FEW BEHAVIOURS ARE IN USE. SIX OF THE THIRTEEN NEED YOU: FOOD, TAPS, DRAGS, ABSENCE OR STRESS.', level: 'watch' });
  // Sequences recur by chance when few behaviours are in use, so only repetition beyond chance counts.
  if (b.trigrams >= 15 && b.repeatRate - b.repeatChance > 0.2)
    out.push({ text: `SEQUENCES REPEAT MORE THAN CHANCE: ${pct(b.repeatRate)} AGAINST ${pct(b.repeatChance)} BY CHANCE.`, level: 'bad' });
  if (b.cycle && b.cycle.times >= 3)
    out.push({ text: `IT RAN ${b.cycle.pattern.map(up).join(' > ')} ${b.cycle.times} TIMES IN A ROW.`, level: b.cycle.times >= 4 ? 'bad' : 'watch' });
  if (b.switchesPerMin > 6) out.push({ text: 'IT CHANGES ITS MIND VERY OFTEN.', level: 'watch' });
  if (b.switchesPerMin < 0.4 && !night) out.push({ text: 'IT RARELY CHANGES WHAT IT DOES.', level: 'watch' });
  if (b.spread < 0.3 && !night) out.push({ text: 'IT USES LITTLE OF THE TANK.', level: 'watch' });
  if (b.stillShare > 0.6 && !night) out.push({ text: 'IT IS STILL MOST OF THE TIME.', level: 'watch' });
  if (b.stalls > 0) out.push({ text: `IT STALLED ${b.stalls} TIMES: ASKED TO SWIM, IT DID NOT MOVE.`, level: 'watch' });
  if (b.bumpsPerMin > 2) out.push({ text: `IT RAN INTO THE GLASS ${f(b.bumpsPerMin, 1)} TIMES A MINUTE.`, level: 'watch' });
  if (b.circlesPerMin > 1) out.push({ text: `IT TURNED ${f(b.circlesPerMin, 1)} FULL CIRCLES A MINUTE, WHICH LOOKS MECHANICAL.`, level: 'watch' });
  if (b.posture.samples >= 20 && b.posture.up + b.posture.down > 0.4)
    out.push({ text: `WHILE STILL IT POINTED ${b.posture.up >= b.posture.down ? 'NOSE UP' : 'NOSE DOWN'} ${pct(Math.max(b.posture.up, b.posture.down))} OF THE TIME; A RESTING FISH LIES LEVEL.`, level: 'watch' });
  if (b.flipsPerMin > 8) out.push({ text: `IT TURNED ROUND ${f(b.flipsPerMin, 1)} TIMES A MINUTE, WHICH LOOKS RESTLESS; A BIG FISH IN A SMALL TANK TURNS OFTEN.`, level: 'watch' });
  if (b.insideShare > 0.5 && !night) out.push({ text: `IT SPENT ${pct(b.insideShare)} OF THE DAY HIDDEN IN A HOLE: IT MAY BE FRIGHTENED OR UNWELL.`, level: 'watch' });
  if (b.ownerLed > 0.3) out.push({ text: `YOU STARTED ${pct(b.ownerLed)} OF WHAT IT DID WITH TAPS, DRAGS AND GAMES; JUDGE ITS OWN HABITS WITH YOUR HANDS OFF.`, level: 'ok' });
  if (!out.some((v) => v.level !== 'ok')) out.push({ text: 'NO SIGN OF LOOPING OR MECHANICAL MOVEMENT IN THIS WINDOW.', level: 'ok' });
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
    value: b.trigrams ? `${pct(b.repeatRate)} OF ${b.trigrams}` : '-',
    level: b.trigrams >= 15 && b.repeatRate - b.repeatChance > 0.2 ? 'bad' : 'ok',
    note: `SHARE OF THREE-STEP SEQUENCES SEEN BEFORE IN THE WINDOW. CHANCE ALONE GIVES ${pct(b.repeatChance)} WITH THESE BEHAVIOURS.`,
  });
  if (b.cycle) lines.push({ label: 'BACK-TO-BACK CYCLE', value: `X${b.cycle.times}`, level: b.cycle.times >= 4 ? 'bad' : 'watch', note: `${b.cycle.pattern.map(up).join(' > ')}, REPEATED IN A ROW.` });
  if (b.cutShort && b.cutShort.cut > 0)
    lines.push({ label: 'CUT SHORT MOST', value: `${up(b.cutShort.id)} ${b.cutShort.cut}/${b.cutShort.of}`, note: 'BOUTS ENDED BY A STRONGER URGE OR BY YOU BEFORE THEY FINISHED.' });
  lines.push({ label: 'LED BY YOU', value: pct(b.ownerLed), note: 'TIME IN BEHAVIOURS YOUR TAPS, DRAGS AND GAMES STARTED.' });
  for (const t of b.topTransitions.slice(0, 3)) lines.push({ label: `  ${up(t.from)} > ${up(t.to)}`, value: `X${t.count}` });
  lines.push({ label: 'TANK USED', value: pct(b.spread), bar: b.spread });
  lines.push({ label: 'BODY LENGTHS/MIN', value: f(b.bodyLengthsPerMin, 1) });
  lines.push({ label: 'BURSTS/MIN', value: f(b.burstsPerMin, 1), note: 'TAIL-BEAT BURSTS BETWEEN GLIDES.' });
  lines.push({ label: 'STILL', value: pct(b.stillShare) });
  // Rates from under ninety seconds of watching rest on a handful of events, so they are shown but not marked.
  const judged = b.seconds >= 90;
  lines.push({ label: 'GLASS BUMPS/MIN', value: f(b.bumpsPerMin, 1), level: judged && b.bumpsPerMin > 2 ? 'watch' : 'ok', note: 'THE HEAD MEETING THE SIDE GLASS AT SPEED.' });
  lines.push({ label: 'FULL CIRCLES/MIN', value: f(b.circlesPerMin, 1), level: judged && b.circlesPerMin > 1 ? 'watch' : 'ok' });
  lines.push({
    label: 'TURNS THROUGH THE DEPTH/MIN',
    value: f(b.flipsPerMin, 1),
    level: judged && b.flipsPerMin > 8 ? 'watch' : 'ok',
    note: 'TO REVERSE, THE FISH TURNS TOWARD OR AWAY FROM THE GLASS IN A FEW STEPS INSTEAD OF LOOPING.',
  });
  lines.push({ label: 'AT THE BACK', value: pct(b.backShare), bar: b.backShare, note: 'TIME IN THE SHADED LAYER BEHIND THE FRONT ONE.' });
  if (b.holeVisits || b.insideShare > 0)
    lines.push({
      label: 'IN THE CAVE',
      value: pct(b.insideShare),
      level: judged && b.insideShare > 0.5 && !(b.nightShare >= 0.5) ? 'watch' : 'ok',
      note: `${b.holeVisits} VISIT${b.holeVisits === 1 ? '' : 'S'}, THE LONGEST ${f(b.longestStay, 0)}S. FEAR, TIREDNESS AND CURIOSITY SEND IT IN; HUNGER AND YOUR ARRIVAL BRING IT OUT.`,
    });
  lines.push({ label: 'STALLS', value: String(b.stalls), level: b.stalls ? 'watch' : 'ok' });
  if (b.posture.samples >= 10)
    lines.push({
      label: 'STILL POSTURE',
      value: `${pct(b.posture.level)} LEVEL`,
      level: b.posture.samples >= 20 && b.posture.up + b.posture.down > 0.4 ? 'watch' : 'ok',
      note: `BY DAY WHILE RESTING, HIDING OR SULKING: LEVEL ${pct(b.posture.level)}, TILTED ${pct(b.posture.tilted)}, NOSE UP ${pct(b.posture.up)}, NOSE DOWN ${pct(b.posture.down)}.`,
    });
  if (b.nightRestShare !== null) lines.push({ label: 'RESTING AT NIGHT', value: pct(b.nightRestShare) });
  const e = b.events;
  lines.push({ label: 'TAPS', value: `${e.startled} FLED ${e.curious} CAME ${e.ignored} NO`, note: 'A BONDED, BOLD FISH COMES TO LOOK; A SHY OR NEW ONE FLEES.' });
  lines.push({
    label: 'FOOD',
    value: `${e.ate} EATEN ${e.refused} REFUSED`,
    note: b.foodEpisodes
      ? `IN ${b.foodEpisodes} FEEDING${b.foodEpisodes === 1 ? '' : 'S'} IT SET OFF AFTER ${b.noticeMedian === null ? '-' : f(b.noticeMedian, 1) + 'S'} AND BIT AFTER ${b.biteMedian === null ? '-' : f(b.biteMedian, 1) + 'S'} (MEDIANS); IT IGNORED ${b.foodIgnored}.`
      : 'NO FOOD DROPPED IN THIS WINDOW.',
  });
  if (e.surfaced) lines.push({ label: 'SURFACED', value: String(e.surfaced) });
  if (e.burst) lines.push({ label: 'BURSTS OF ENERGY', value: String(e.burst) });
  if (e.nudged) lines.push({ label: 'SNAILS NUDGED', value: String(e.nudged) });
  if (e.rode) lines.push({ label: 'RODE THE BUBBLES', value: String(e.rode) });
  if (e.built) lines.push({ label: 'SPECKS CARRIED', value: String(e.built) });
  if (e.leapt) lines.push({ label: 'LEAPT OUT OF THE WATER', value: String(e.leapt) });
  return lines;
};

const behaviourSection = (input: ReportInput): RSection => {
  const { brain, body, telemetry, world } = input;
  const lines: RLine[] = [];
  if (!brain || !body || !telemetry || !world.fish?.alive) {
    lines.push({ label: 'NO FISH TO WATCH' });
    return { id: 'behaviour', title: 'BEHAVIOUR', lines };
  }
  lines.push({ label: 'DOING NOW', value: up(brain.current), note: `IT IS ${up(describeBehaviour(brain.current))}.` });
  const last = brain.decisions[brain.decisions.length - 1];
  if (last) {
    const because: Record<string, string> = {
      done: 'THE LAST ACT ENDED',
      better: 'A STRONGER URGE INTERRUPTED',
      'tap-fright': 'A TAP FRIGHTENED IT',
      'tap-curious': 'A TAP MADE IT CURIOUS',
      drag: 'YOUR FINGER DREW IT',
      game: 'A GAME BEGAN',
      'food-found': 'IT FOUND FOOD ON THE GRAVEL',
      death: 'IT DIED',
    };
    const rolled = last.trigger === 'done' || last.trigger === 'better';
    const rivals = last.top.filter((x) => x.id !== last.chosen).slice(0, 3).map((x) => `${up(x.id)} ${f(x.score)}`).join(', ');
    lines.push({
      label: 'LAST DECISION',
      value: rolled ? `${up(last.chosen)} ${pct(last.chance)}` : `${up(last.chosen)} FORCED`,
      note: rolled
        ? `${because[last.trigger] ?? up(last.trigger)}; THE ROLL GAVE IT A ${pct(last.chance)} CHANCE${rivals ? ` AGAINST ${rivals}` : ''}.`
        : `${because[last.trigger] ?? up(last.trigger)}, AND THAT CHOSE IT WITHOUT A ROLL.`,
    });
  }
  lines.push({ label: 'TIRED', value: f(brain.fatigue), bar: brain.fatigue });
  lines.push({ label: 'CURIOUS', value: f(brain.curiosity), bar: brain.curiosity });
  lines.push({ label: 'AFRAID', value: f(brain.fear), bar: brain.fear });
  // The window can span hours of tank time when time runs fast, so night is judged by its share of the window.
  const recent = telemetry.stats(input.windowSec);
  for (const v of behaviourVerdicts(recent))
    lines.push({ label: v.level !== 'ok' ? 'CHECK' : v.text.startsWith('NO SIGN') ? 'LOOKS LIVELY' : 'NOTE', level: v.level, note: v.text });
  const seen = recent.seen;
  const unseen = REPERTOIRE.filter((id) => !seen.includes(id));
  lines.push({ label: 'SEEN THIS SESSION', value: `${seen.filter((id) => REPERTOIRE.includes(id)).length} OF ${REPERTOIRE.length}` });
  for (const id of unseen) lines.push({ label: `  NOT YET: ${up(id)}`, note: BEHAVIOUR_GATES[id] });
  lines.push(...behaviourLines(recent, `LAST ${Math.round(input.windowSec / 60)} MIN`));
  const all = telemetry.stats();
  if (all.seconds > recent.seconds + 30) {
    lines.push({
      label: 'WHOLE RECORD',
      value: span(all.seconds * 1000),
      note: all.clipped
        ? `THE RECORD KEEPS THE LAST 600 ACTS, WHICH REACH BACK THIS FAR; YOU BEGAN WATCHING THIS FISH ${span(telemetry.observed * 1000)} AGO.`
        : 'IT BEGINS WHEN THE FISH HATCHES, WHEN THE PAGE LOADS, OR WHEN YOU RESTART IT.',
    });
    lines.push({ label: '  VARIETY', value: f(all.variety) });
    lines.push({ label: '  REPEATED SEQUENCES', value: all.trigrams ? `${pct(all.repeatRate)} OF ${all.trigrams}, CHANCE ${pct(all.repeatChance)}` : '-' });
    if (all.shares[0]) lines.push({ label: `  MOST: ${up(all.shares[0].id)}`, value: pct(all.shares[0].share) });
  }
  const decisions = brain.decisions.slice(-5).reverse();
  if (decisions.length) {
    lines.push({ label: 'RECENT DECISIONS', note: 'NEWEST FIRST, IN SECONDS OF YOUR WATCHING.' });
    for (const d of decisions) lines.push({ label: `  ${up(d.chosen)}`, value: `${up(d.trigger)} ${f(Math.max(0, telemetry.clock - d.t), 0)}S` });
  }
  const tl = telemetry.timeline(input.windowSec, 60);
  return {
    id: 'behaviour',
    title: 'BEHAVIOUR',
    lines,
    heat: { cols: recent.cols, rows: recent.rows, cells: recent.heat, caption: 'WHERE IT SWAM, SURFACE AT THE TOP' },
    timeline: {
      rows: tl.rows.map((r) => ({ label: up(r.id), cells: r.cells })),
      secondsPerCell: tl.secondsPerCell,
      caption: `WHAT IT DID, OLDEST LEFT, ${f(tl.secondsPerCell, 0)}S A COLUMN`,
    },
  };
};

/** What each stage is like at bursts of energy, in words for testers. */
const STAGE_CHARACTER: Record<Stage, string> = {
  fry: 'A FRY DARTS BUT TIRES AT ONCE',
  juvenile: 'A JUVENILE HAS THE MOST ENERGY AND THE LEAST CONTROL',
  adult: 'AN ADULT HAS FULL POWER AND CONTROL',
  behemoth: 'A BEHEMOTH IS STRONG BUT SLOW TO GET GOING',
};

/**
 * What the fish has practised, and what it can do with it now. Testers only: the owner
 * never sees these numbers, only how the fish moves.
 */
const abilitiesSection = (s: WorldState): RSection => {
  const lines: RLine[] = [];
  const fish = s.fish;
  if (!fish?.alive) {
    lines.push({ label: 'NO FISH' });
    return { id: 'abilities', title: 'ABILITIES', lines };
  }
  const a = fish.abilities;
  const eff = effectiveAbilities(fish, s.ledger);
  const st = STAGE_ABILITY[fish.stage];
  lines.push({
    label: 'HOW IT WORKS',
    note: `WHAT IT CAN DO = STAGE x (0.35 + 0.65 x PRACTICE) x CONDITION. EVERY PRACTICE LEVEL HALVES IN ABOUT ${ABILITY_HALF_LIFE_DAYS} DAYS WITHOUT PRACTICE. THE OWNER SEES NONE OF THIS, ONLY HOW THE FISH MOVES.`,
  });
  const row = (name: string, practice: number, now: number, stage: number, trains: string) => {
    lines.push({ label: `${name} PRACTICE`, value: f(practice), bar: practice, note: trains });
    lines.push({ label: `  ${name} NOW`, value: f(now), bar: clamp01(now), note: `STAGE FACTOR ${f(stage)}.` });
  };
  row('SPEED', a.speed, eff.speed, st.speed, `BUBBLE TAP TRAINS IT BY SCORE (FULL AT ${GAME_FULL_SCORE}, THE FISH'S OWN CATCHES COUNT TWICE); PAST THE THIRD GAME OF A DAY A GAME TEACHES HALF.`);
  row('AGILITY', a.agility, eff.agility, st.agility, 'BUBBLE TAP TRAINS IT WITH SPEED. IT SETS HOW SHARPLY THE FISH TURNS IN A BURST.');
  row('STAMINA', a.stamina, eff.stamina, st.stamina, `ITS OWN BURSTS OF ENERGY TRAIN IT, UP TO ${f(STAMINA_PER_DAY, 3)} A DAY; TODAY ${f(s.ledger.staminaToday ?? 0, 3)}. IT SETS HOW LONG A BURST LASTS AND HOW SOON IT COMES AGAIN.`);
  lines.push({ label: 'GETTING GOING', value: f(eff.accel), note: `${STAGE_CHARACTER[fish.stage]}.` });
  lines.push({
    label: 'CONDITION',
    value: f(eff.condition),
    bar: eff.condition,
    level: eff.condition < 0.5 ? 'watch' : 'ok',
    note: 'HEALTH, A HUNGRY BELLY AND STRESS TAKE FROM WHAT IT CAN DO.',
  });
  const born = fish.genes.traits.curiosity;
  const unchanged = (s.simTime - Math.max(s.ledger.lastDecorAt ?? fish.bornAt, fish.bornAt)) / 86_400_000;
  lines.push({
    label: 'CURIOSITY',
    value: `${f(fish.traits.curiosity)} (HATCHED ${f(born)})`,
    note: `EACH WISH IT TAKES AND EACH NEW THING BOUGHT FOR THE TANK RAISES IT A LITTLE; A TANK UNCHANGED FOR ${CURIOSITY_STALE_DAYS} DAYS LOWERS IT SLOWLY. UNCHANGED FOR ${f(unchanged, 1)} DAYS.`,
  });
  const hb = fish.habits;
  lines.push({ label: 'HABITS', note: 'WHAT IT HAS TAKEN TO DOING, COUNTED SINCE IT HATCHED.' });
  lines.push({
    label: '  RIDES UP THE BUBBLES',
    value: String(hb.rides),
    bar: Math.min(1, hb.rides / RIDES_LEARNED),
    note: `A PLAYFUL FISH LEARNS TO LET THE STREAM FROM THE AIR STONE CARRY IT UP; EACH RIDE MAKES THE NEXT MORE LIKELY, UP TO ${RIDES_LEARNED} RIDES.`,
  });
  const mounds = s.mounds.map((m) => `${m.z ? 'BACK' : 'FRONT'} ${pct(m.fx)} ${f(m.size)}`).join(', ');
  lines.push({
    label: '  SPECKS CARRIED',
    value: String(hb.specks),
    note: `A CURIOUS OR GREEDY FISH FORAGING PICKS UP A SPECK OF GRAVEL NOW AND THEN AND DROPS IT ON ITS FAVOURITE MOUND (${f(SPECK)} A SPECK, UP TO ${MAX_MOUNDS} MOUNDS; WHILE NOBODY WATCHES IT ADDS UP TO ${f(MOUND_PER_DAY)} A DAY). VACUUMING LEVELS THEM. MOUNDS NOW: ${mounds || 'NONE'}.`,
  });
  const t = fish.traits;
  const lacks = [
    eff.speed < LEAP_SPEED ? `SPEED ${f(eff.speed)} OF ${f(LEAP_SPEED)}` : null,
    eff.agility < LEAP_AGILITY ? `AGILITY ${f(eff.agility)} OF ${f(LEAP_AGILITY)}` : null,
    t.boldness < LEAP_TEMPER ? 'NOT BOLD ENOUGH' : null,
    t.playfulness < LEAP_TEMPER ? 'NOT PLAYFUL ENOUGH' : null,
    (s.ledger.leapsToday ?? 0) >= LEAPS_PER_DAY ? `${LEAPS_PER_DAY} LEAPS TODAY ALREADY` : null,
    hb.lastLeapAt !== undefined && s.simTime - hb.lastLeapAt < LEAP_COOLDOWN_H * 3_600_000 ? `LEAPT ${span(s.simTime - hb.lastLeapAt)} AGO` : null,
  ].filter((x): x is string => !!x);
  const ready = leapReady(s);
  lines.push({
    label: '  LEAPS',
    value: `${hb.leaps}${ready ? ' (READY)' : ''}`,
    note: `A BOLD, PLAYFUL FISH WHOSE SPEED AND AGILITY GAMES HAVE TRAINED HIGH NOW AND THEN LEAPS OUT OF THE WATER BY DAY, ${LEAP_COOLDOWN_H} HOURS APART AT LEAST AND ${LEAPS_PER_DAY} A DAY AT MOST. ${ready ? 'IT COULD LEAP NOW.' : lacks.length ? `NOT YET: ${lacks.join(', ')}.` : 'NOT BY NIGHT.'}`,
  });
  lines.push({
    label: '  SNAILS NUDGED',
    value: String(hb.nudges),
    note: `A BOLD, PLAYFUL FISH NUDGES A SNAIL IT WATCHES; THE SNAIL HIDES IN ITS SHELL. SNAILS WARY NOW ${f(s.snailWary ?? 0)}; ABOVE 0.50 THEY KEEP TO THE BACK.`,
  });
  return { id: 'abilities', title: 'ABILITIES', lines };
};

/**
 * The games taught to the fish, with the numbers behind the stage words: skill, lessons, when each was
 * last practised and how far it fades, how fast this fish learns it, and what earns a treat now.
 * Testers only: the owner sees the stage words, never these numbers.
 */
const teachingSection = (s: WorldState): RSection => {
  const lines: RLine[] = [];
  lines.push({
    label: 'HOW IT WORKS',
    note: `A TREAT WITHIN ${REWARD_WINDOW_S} S AFTER WHAT EARNS ONE TEACHES: SKILL += ${f(LESSON_GAIN)} x RATE x (1 - SKILL), HALVED PAST ${FRESH_LESSONS} LESSONS A DAY AND FOR A FISH TOO FULL FOR ITS TREAT, LESS WHILE MUDDLED BY TREATS AT RANDOM. WHAT EARNS ONE: COMING TO THE TOY BELOW ${f(SKILL_STAGES[1].at)}, NOSING IT BELOW ${f(SKILL_STAGES[2].at)}, THE TASK FROM THEN. ${TREATS_PER_LESSON} TREATS A LESSON. A GAME PLAYED ADDS ${f(PLAY_GAIN)} x RATE x (1 - SKILL). SKILL HALVES IN ${ABILITY_HALF_LIFE_DAYS} DAYS WITHOUT PRACTICE. STAGES AT ${SKILL_STAGES.map((x) => f(x.at)).join(', ')}.`,
  });
  const today = s.ledger.lessonsToday ?? 0;
  lines.push({
    label: 'LESSONS TODAY',
    value: `${today} OF ${FRESH_LESSONS}`,
    level: today > FRESH_LESSONS ? 'watch' : 'ok',
    note: today > FRESH_LESSONS ? `EACH LESSON PAST ${FRESH_LESSONS} ADDED ${f(OVERTRAIN_STRESS)} ACUTE STRESS INSTEAD OF A LESSON ON THE TEACHING CHANNEL.` : undefined,
  });
  const ch = CHANNELS.teach;
  const amount = channelSum(s.ledger, 'teach');
  lines.push({ label: 'TEACHING CHANNEL', value: `${f(ch.weight * (1 - Math.exp(-amount / ch.k)))}/${f(ch.weight)}`, note: `${f(amount, 0)} LESSONS IN 24H.` });
  const fish = s.fish?.alive ? s.fish : null;
  if (!s.taught.length) lines.push({ label: 'GAMES', value: 'NONE' });
  for (const g of s.taught) {
    const ago = s.simTime - g.lastPractised;
    const week = g.skill * Math.pow(0.5, 7 / ABILITY_HALF_LIFE_DAYS);
    const look = g.parts.look !== undefined ? ` LOOKS LIKE ${s.wishes.find((w) => w.id === g.parts.look)?.name ?? 'A WISHED THING'}.` : '';
    lines.push({
      label: g.name,
      value: `${f(g.skill)} ${stageWords(g.skill)}`,
      bar: g.skill,
      note:
        `${partsKey(g.parts).toUpperCase()} ${g.parts.end.toUpperCase()}, FROM ${g.source === 'words' ? 'WORDS' : 'PARTS'}.${look} ${g.lessons} LESSONS. LAST PRACTISED ${agoText(ago)}; ` +
        `WITHOUT PRACTICE ${f(week)} IN A WEEK. ` +
        (fish ? `RATE X${f(learnRate(fish, g.parts))}. A TREAT NOW REWARDS ${LEVEL_WORDS[criterionOf(g.skill)]}.` : ''),
    });
  }
  const recent = s.teachLog.filter((e) => s.simTime - e.t <= 86_400_000);
  if (recent.length)
    lines.push({
      label: 'DESCRIBED TODAY',
      value: `${recent.filter((e) => e.answer === 'yes').length} YES ${recent.filter((e) => e.answer === 'no').length} NO`,
      note: `A NO STANDS FOR A DAY, FOR THE SAME WORDS AND FOR THE SAME TOY AND ROLE: ${recent
        .filter((e) => e.answer === 'no')
        .map((e) => (e.parts ?? 'DECLINED').toUpperCase())
        .join(', ') || 'NONE'}.`,
    });
  return { id: 'teaching', title: 'TEACHING', lines };
};

const forecastSection = (input: ReportInput): RSection => {
  const fc = input.forecast;
  const s = input.world;
  const lines: RLine[] = [];
  if (!fc || (!fc.running && !fc.done)) {
    lines.push({ label: 'RUN A 30-DAY FORECAST', action: 'forecast', note: 'COPIES OF THIS TANK RUN FORWARD UNDER THREE KINDS OF CARE, WITHOUT YOUR VISITS. THE REAL TANK IS NOT TOUCHED.' });
    return { id: 'forecast', title: 'FORECAST', lines };
  }
  if (fc.running) lines.push({ label: 'RUNNING', value: pct(fc.progress), bar: fc.progress });
  else lines.push({ label: 'RUN IT AGAIN', action: 'forecast', note: `THIS RUN STARTED AT THE TANK CLOCK ${clockAt(s, fc.startedAtSim)}, ${span(s.simTime - fc.startedAtSim)} AGO.` });
  for (const r of fc.results) {
    // Events in the order they happen, so a death never reads as following the hatch of its own egg.
    const dated: [number, string][] = [];
    if (r.hatchDay !== null) dated.push([r.hatchDay, r.startedAsEgg ? `HATCHES ON DAY ${r.hatchDay}` : `ITS EGG HATCHES ON DAY ${r.hatchDay}`]);
    for (const st of STAGES) if (r.stageDays[st] !== undefined) dated.push([r.stageDays[st]!, `${up(st)} ON DAY ${r.stageDays[st]}`]);
    if (r.deathDay !== null) dated.push([r.deathDay, `${r.startedAsEgg ? 'THE FISH' : 'IT'} DIES ON DAY ${r.deathDay} OF ${r.deathCause}`]);
    if (r.firstWarning) dated.push([r.firstWarning.day, `FIRST WARNING ON DAY ${r.firstWarning.day}`]);
    const parts = dated.sort((a, b) => a[0] - b[0]).map(([, text]) => text);
    if (r.deaths > 1) parts.push(`${r.deaths} FISH DIE IN ${f(r.daysRun, 0)} DAYS, EACH LEAVING AN EGG`);
    parts.push(`NITRATE PEAKS AT ${f(r.maxNitrate, 0)}`);
    if (r.maxAmmonia > 0.25) parts.push(`AMMONIA PEAKS AT ${f(r.maxAmmonia)}`);
    parts.push(
      r.endHealth === null
        ? `ENDS AS ${r.endStage === 'egg' ? 'AN EGG' : up(r.endStage)}`
        : r.endIsLaterFish
          ? `ENDS WITH A LATER FISH, A ${up(r.endStage)} WITH HEALTH ${f(r.endHealth)}`
          : `ENDS ${up(r.endStage)} WITH HEALTH ${f(r.endHealth)}`,
    );
    lines.push({
      label: r.label,
      value: r.deathDay !== null ? `DIES D${r.deathDay}` : `${f(r.daysRun, 0)}D ALIVE`,
      level: r.deathDay !== null ? 'bad' : r.firstWarning ? 'watch' : 'ok',
      note: parts.join('. ') + '.',
    });
  }
  return { id: 'forecast', title: 'FORECAST', lines };
};

const eventsSection = (s: WorldState): RSection => {
  const lines: RLine[] = [];
  const tps = s.turningPoints.slice(-6).reverse();
  if (tps.length) {
    lines.push({ label: 'TURNING POINTS', note: 'READINGS KEPT AT EACH STAGE, ILLNESS, DEATH AND WARNING.' });
    for (const tp of tps) {
      const r = tp.readings;
      const bits = [
        r.health !== undefined ? `HEALTH ${r.health}` : null,
        r.healthNetPerDay !== undefined ? `NET ${r.healthNetPerDay}/D` : null,
        r.topDrain && r.topDrain !== 'NONE' ? `DRAIN ${r.topDrain}` : null,
        `NO3 ${r.nitrate}`,
        `NH3 ${r.ammonia}`,
        r.stress !== undefined ? `STRESS ${r.stress}` : null,
      ].filter(Boolean);
      lines.push({ label: `${clockAt(s, tp.t)} ${agoText(s.simTime - tp.t)}`, note: `${tp.text} ${bits.join(', ')}.` });
    }
  }
  lines.push({ label: 'EVENTS', note: 'NEWEST FIRST, BY THE TANK CLOCK.' });
  const events = s.events.slice(-14).reverse();
  for (const e of events) lines.push({ label: `${clockAt(s, e.t)} ${agoText(s.simTime - e.t)}`, note: e.text });
  if (!events.length) lines.push({ label: 'NOTHING HAS HAPPENED YET' });
  return { id: 'events', title: 'EVENTS', lines };
};

const flagsSection = (input: ReportInput): RSection => {
  const s = input.world;
  const lines: RLine[] = [];
  if (!input.flags.length) {
    lines.push({ label: 'NO FLAGS YET', note: 'WHEN SOMETHING LOOKS WRONG OR WONDERFUL, PRESS FLAG. THE REPORT KEEPS WHAT THE FISH WAS DOING AT THAT MOMENT AND THE TWENTY SECONDS BEFORE.' });
  }
  for (const fl of [...input.flags].reverse()) {
    const other = fl.tank !== undefined && fl.tank !== s.seed;
    lines.push({
      label: `#${fl.id} ${fl.tag ? fl.tag + ' ' : ''}${up(fl.snap.behaviour)}`,
      value: `${span(input.realNow - fl.realTime)} AGO`,
      note: `${other ? 'FROM AN EARLIER TANK. ' : ''}${fl.note ? `"${fl.note.toUpperCase()}"` : 'NO NOTE.'}${fl.snap.alerts?.length ? ` THE REPORT THEN SAID: ${fl.snap.alerts.join('; ')}.` : ''}`,
    });
  }
  return { id: 'flags', title: 'FLAGS', lines };
};

/** How the test itself shaped the numbers: time speed, DEV buttons, storage, overrides and attention. */
const conditionLines = (input: ReportInput): RLine[] => {
  const s = input.world;
  const lines: RLine[] = [];
  const session = input.session;
  if (session?.storage === 'memory')
    lines.push({ label: 'STORAGE', value: 'MEMORY ONLY', level: 'bad', note: 'THIS BROWSER REFUSES TO SAVE: THE TANK AND ITS FLAGS VANISH WHEN THE PAGE CLOSES. EXPORT FIRST.' });
  const presence = channelSum(s.ledger, 'presence');
  const accel = s.ledger.accelPresence.reduce((a, b) => a + b, 0);
  const devs = devSince(s, s.simTime - 86_400_000);
  const overrides = [s.debug.autoCare ? 'AUTO CARE' : null, s.debug.enrichmentOverride !== null ? 'FULL ENRICHMENT' : null, s.debug.wishesEarly ? 'WISHES EARLY' : null].filter(Boolean);
  const distorted = input.speed !== 1 || devs.length > 0 || overrides.length > 0 || (presence > 1 && accel / presence > 0.25);
  lines.push({
    label: 'TEST CONDITIONS',
    value: distorted ? 'DISTORTED' : 'CLEAN',
    level: distorted ? 'watch' : 'ok',
    note:
      [
        `TIME SPEED X${input.speed}`,
        presence > 1 ? `${pct(accel / presence)} OF TIME TOGETHER WAS SPED UP` : null,
        devs.length ? `${devs.length} DEV ACTIONS IN 24H: ${devs.slice(-4).map((e) => e.detail).join(', ')}` : 'NO DEV ACTIONS IN 24H',
        overrides.length ? `${overrides.join(' AND ')} ON` : null,
      ]
        .filter(Boolean)
        .join('. ') + '.',
  });
  if (session) {
    const w = session.watching;
    lines.push({
      label: 'WATCHED',
      value: span(w.total * 1000),
      note: `LONGEST STRETCH WITH NO PANEL OPEN ${span(w.longest * 1000)}; THE DESIGN AIMS FOR TEN MINUTES.${w.lastBreak ? ` THE LAST STRETCH ENDED WHEN ${w.lastBreak}.` : ''}`,
    });
  }
  return lines;
};

const summarySection = (input: ReportInput, sections: Map<SectionId, RSection>): RSection => {
  const s = input.world;
  const lines: RLine[] = [];
  const fish = s.fish;
  if (fish?.alive) {
    const g = growthOf(s, fish);
    const measured = measuredRate(s);
    const pace = measured ?? g.ratePerDay;
    const day = Math.floor((s.simTime - fish.bornAt) / 86_400_000) + 1;
    lines.push({ label: fish.name ? up(fish.name) : 'YOUR FISH', value: `${up(fish.stage)} DAY ${day}` });
    const next = nextStageOf(fish.stage);
    lines.push({
      label: 'GROWING',
      value: `${signed(pace)}/DAY`,
      level: pace < 0 ? 'bad' : pace < 0.6 * g.pace ? 'watch' : 'ok',
      note: next && pace > 0.01 ? `${up(next)} IN ${f(daysToGrow(STAGE_START[next] - fish.growth, pace), 1)} DAYS, FROM THE PACE OF ${measured === null ? 'THE CURRENT RATE' : 'THE LAST 24 HOURS'}, SLOWING AS IT GROWS.` : pace <= 0.01 ? 'NOT GROWING.' : undefined,
    });
    const brake = sections.get('growth')?.lines.find((l) => l.label === 'BIGGEST BRAKE');
    if (brake) lines.push({ label: 'HELD BACK BY', value: brake.value, note: brake.note });
  } else if (fish) {
    lines.push({ label: fish.name ? up(fish.name) : 'YOUR FISH', value: 'DIED', level: 'bad' });
  } else if (s.egg) {
    lines.push({ label: 'EGG', value: pct(s.egg.progress), note: 'HATCHES AFTER FIVE MINUTES IN CLEAN WATER.' });
  }
  // What needs attention, worst first, across every section.
  const problems: RLine[] = [];
  for (const want of ['bad', 'watch'] as Level[])
    for (const id of ['growth', 'care', 'health', 'water', 'behaviour', 'forecast'] as SectionId[]) {
      const sec = sections.get(id);
      for (const l of sec?.lines ?? [])
        if (l.level === want && !problems.some((p) => p.label.endsWith(l.label.trim())))
          problems.push({ label: `${sec!.title}: ${l.label.trim()}`, value: l.value, level: l.level, note: l.note });
    }
  if (problems.length) {
    lines.push({ label: 'NEEDS ATTENTION', value: String(problems.length) });
    lines.push(...problems.slice(0, 6));
  } else lines.push({ label: 'NEEDS ATTENTION', value: 'NOTHING', note: fish?.alive ? 'EVERY SECTION READS FINE.' : undefined });
  const since = input.session?.since;
  if (since && fish?.alive) {
    // A fish that hatched since then cannot be compared with the one the last report described.
    const sameFish = since.generation === undefined || since.generation === s.generation;
    const bits = [
      !sameFish ? 'A NEW FISH HAS HATCHED SINCE THEN' : null,
      sameFish && since.growth !== null ? `GROWTH ${signed(fish.growth - since.growth, 1)}` : null,
      sameFish && since.health !== null ? `HEALTH ${signed(fish.health - since.health)}` : null,
      sameFish && since.bond !== null ? `BOND ${signed(fish.bond - since.bond)}` : null,
      `${Math.max(0, input.flags.length - since.flags)} NEW FLAGS`,
    ].filter(Boolean);
    lines.push({
      label: `SINCE REPORT R${since.n}`,
      value: `${span(input.realNow - since.realMs)} AGO`,
      note: `${span(s.simTime - since.simTime)} OF TANK TIME: ${bits.join(', ')}.`,
    });
  }
  lines.push(...conditionLines(input));
  lines.push({ label: 'FLAGS', value: String(input.flags.length) });
  return { id: 'summary', title: 'SUMMARY', lines };
};

// ------------------------------------------------------------ assembly

export const buildReport = (input: ReportInput): DevReport => {
  const s = input.world;
  const map = new Map<SectionId, RSection>();
  map.set('growth', growthSection(s));
  map.set('care', careSection(s, input));
  map.set('health', healthSection(s));
  map.set('water', waterSection(s));
  map.set('behaviour', behaviourSection(input));
  map.set('abilities', abilitiesSection(s));
  map.set('teaching', teachingSection(s));
  map.set('forecast', forecastSection(input));
  map.set('events', eventsSection(s));
  map.set('flags', flagsSection(input));
  map.set('summary', summarySection(input, map));
  const fish = s.fish;
  const session = input.session;
  const built = Date.parse(BUILD.time);
  const header = [
    `SAPITANK DEVELOPER REPORT${session?.reportNo ? ` R${session.reportNo}` : ''}`,
    `BUILD ${input.build}${Number.isFinite(built) ? ` OF ${realStamp(built)}` : ''} | WRITTEN ${realStamp(input.realNow)} | TIME SPEED X${input.speed} | STORAGE ${session?.storage === 'memory' ? 'MEMORY ONLY' : session?.storage === 'server' ? 'SERVER' : 'LOCAL'}`,
    `${Math.round(input.fps)} FPS${session?.frames ? ` | ${f(session.frames.slowPerMin, 0)} SLOW FRAMES A MINUTE, WORST ${f(session.frames.worstMs, 0)} MS` : ''}${session?.speeds?.length ? ` | SPEEDS ${session.speeds.map((x) => `X${x.speed} ${pct(x.share)}`).join(', ')}` : ''}`,
    ...(session?.device ? [`DEVICE ${session.device}`] : []),
    `TANK ${tankTier(s).name} ${tankTier(s).volume}L | SEED ${s.seed} | TANK CLOCK ${clockAt(s, s.simTime)} | GENERATION ${s.generation}`,
    fish
      ? `FISH ${fish.name ? up(fish.name) : 'UNNAMED'} | ${up(fish.stage)} | ${Math.round(lengthFor(fish.growth))}PX | DAY ${f((s.simTime - fish.bornAt) / 86_400_000, 1)} | ${fish.alive ? 'ALIVE' : 'DEAD'}`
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
      repeat_chance: Math.round(b.repeatChance * 100) / 100,
      trigrams: b.trigrams,
      cycle: b.cycle ? { pattern: b.cycle.pattern, times: b.cycle.times } : null,
      night_share: Math.round(b.nightShare * 100) / 100,
      flips_per_min: Math.round(b.flipsPerMin * 10) / 10,
      back_share: Math.round(b.backShare * 100) / 100,
      inside_share: Math.round(b.insideShare * 100) / 100,
      hole_visits: b.holeVisits,
      live_share: Math.round(b.liveShare * 100) / 100,
      transitions: b.topTransitions.map((t) => [t.from, t.to, t.count]),
      heat_rows: Array.from({ length: b.rows }, (_, r) => b.heat.slice(r * b.cols, r * b.cols + b.cols).map((v) => Math.round(v * 100) / 100)),
      body_lengths_per_min: Math.round(b.bodyLengthsPerMin * 10) / 10,
      bursts_per_min: Math.round(b.burstsPerMin * 10) / 10,
      still: Math.round(b.stillShare * 100) / 100,
      night_rest: b.nightRestShare === null ? null : Math.round(b.nightRestShare * 100) / 100,
      seen: b.seen,
      food_notice_s: b.noticeMedian === null ? null : Math.round(b.noticeMedian * 10) / 10,
      food_bite_s: b.biteMedian === null ? null : Math.round(b.biteMedian * 10) / 10,
      bumps_per_min: Math.round(b.bumpsPerMin * 10) / 10,
      stalls: b.stalls,
      events: b.events,
    };
  }
  return { header, sections: SECTION_ORDER.map((id) => map.get(id)!), audit };
};

// ------------------------------------------------------------ text export

const SPARK = ' .:-=+*#';

/** A one-line text chart of a series, scaled from zero so small wobbles do not look like swings. */
export const textSpark = (values: (number | null)[], width = 36, danger?: number): string => {
  const present = values.filter((v): v is number => v !== null && v !== undefined);
  if (present.length < 2) return '(NOT ENOUGH HISTORY)';
  const step = Math.max(1, values.length / width);
  const cols: (number | null)[] = [];
  for (let i = 0; i < values.length; i += step) {
    const chunk = values.slice(Math.floor(i), Math.floor(i + step)).filter((v): v is number => v !== null && v !== undefined);
    cols.push(chunk.length ? chunk.reduce((a, b) => a + b, 0) / chunk.length : null);
  }
  const lo = Math.min(0, ...present);
  let hi = Math.max(...present);
  if (danger !== undefined) hi = Math.max(hi, danger * 1.15);
  if (hi - lo < 1e-9) hi = lo + 1;
  return cols
    .map((v) => (v === null ? ' ' : SPARK[Math.min(SPARK.length - 1, Math.round(((v - lo) / Math.max(1e-9, hi - lo)) * (SPARK.length - 1)))]))
    .join('');
};

const markOf = (l: RLine): string => (l.level === 'bad' ? '!! ' : l.level === 'watch' ? '!  ' : '   ');

const lineText = (l: RLine): string => `${markOf(l)}${l.label.trimEnd()}${l.value ? `: ${l.value}` : ''}${l.note ? ` -- ${l.note}` : ''}`;

export const flagLines = (flags: readonly Flag[]): string[] => {
  const out: string[] = [];
  for (const fl of flags) {
    const sn = fl.snap;
    out.push(`#${fl.id}${fl.tag ? ' ' + fl.tag : ''} real ${realStamp(fl.realTime)} | ${sn.behaviour} after ${sn.recent.join('>') || '-'} | note: ${fl.note || '(none)'}`);
    out.push(
      `   at x ${sn.fx} y ${sn.fy} | speed ${sn.speedBl} BL/s | tired ${sn.drives.tired} curious ${sn.drives.curious} afraid ${sn.drives.afraid} | stage ${sn.stage ?? '-'} ${sn.lengthPx ?? '-'}px | health ${sn.health ?? '-'} stress ${sn.stress ?? '-'} hunger ${sn.hunger ?? '-'} bond ${sn.bond ?? '-'}`,
    );
    out.push(`   water NH3 ${sn.water.ammonia} NO2 ${sn.water.nitrite} NO3 ${sn.water.nitrate} algae ${sn.water.algae} | night ${sn.night} | pellets ${sn.pellets} | game ${sn.game ? 'yes' : 'no'} | speed x${sn.speed}`);
    if (sn.depth !== undefined)
      out.push(`   depth ${sn.depth} (0 front, 1 back, over 1 in a hole)${sn.den ? ` | hole visit: ${sn.den}` : ''}${sn.turning ? ' | mid-turn' : ''}${sn.face !== undefined && sn.face < 1 ? ` | view ${sn.face}` : ''}`);
    if (sn.decision) out.push(`   decision: ${sn.decision}`);
    if (sn.alerts?.length) out.push(`   the report then said: ${sn.alerts.join('; ')}`);
    if (sn.trail?.length) out.push(`   last 20s: ${sn.trail.join(' > ')}`);
  }
  return out;
};

/** The whole report, for a careful reading or for replaying a problem. */
export const reportToText = (report: DevReport, flags: readonly Flag[], world?: WorldState): string => {
  const out: string[] = [...report.header, ''];
  for (const sec of report.sections) {
    out.push(`== ${sec.title} ==`);
    for (const l of sec.lines) out.push(lineText(l));
    for (const c of sec.charts ?? []) {
      const present = c.values.filter((v): v is number => v !== null && v !== undefined);
      if (present.length < 2) continue;
      const last = present[present.length - 1];
      out.push(`   ${c.label} ${c.span} [${textSpark(c.values, 36, c.danger)}] MIN ${f(Math.min(...present))} MAX ${f(Math.max(...present))} NOW ${f(last)}${c.danger !== undefined ? ` HARM ${c.danger}` : ''}`);
    }
    if (sec.timeline?.rows.length) {
      out.push(`   ${sec.timeline.caption}:`);
      const width = Math.max(...sec.timeline.rows.map((r) => r.label.length));
      for (const row of sec.timeline.rows) out.push(`   ${row.label.padEnd(width)} |${row.cells.map((c) => (c ? '#' : '.')).join('')}|`);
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
    out.push(...flagLines(flags));
    out.push('');
  }
  if (world?.daybook.length) {
    out.push('== DAYBOOK (ONE ROW A DAY) ==');
    out.push('day | stage | growth +gained | health min | stress max | NH3 max | NO2 max | NO3 max | enrich | food drop/eat/rot/vac | changes | together min (sped) | pearls');
    for (const r of world.daybook.slice(-30))
      out.push(
        `${r.day} | ${r.stage ?? '-'} | ${r.growth ?? '-'}${r.growthGained === null ? '' : ' +' + r.growthGained} | ${r.healthMin ?? '-'} | ${r.stressMax ?? '-'} | ${r.ammoniaMax} | ${r.nitriteMax} | ${r.nitrateMax} | ${r.enrichMean ?? '-'} | ${r.foodDropped}/${r.foodEaten}/${r.foodRotted}/${r.foodVacuumed ?? 0} | ${r.waterChanges} | ${Math.round(r.presenceMin)} (${Math.round(r.accelMin)}) | ${r.pearls ?? 0}`,
      );
    out.push('');
  }
  if (world?.deaths.length) {
    out.push('== DEATHS ==');
    for (const d of world.deaths) out.push(JSON.stringify(d));
    out.push('');
  }
  if (report.audit) {
    out.push('== BEHAVIOUR LOG FOR THE MIND (JSON) ==');
    out.push(JSON.stringify(report.audit));
  }
  return out.join('\n');
};

/** A short report that pastes as one chat message on a phone: the header, the summary, the problems and the flags. */
export const reportToShortText = (report: DevReport, flags: readonly Flag[], limit = 2400): string => {
  const out: string[] = [...report.header];
  const summary = report.sections.find((x) => x.id === 'summary');
  if (summary) for (const l of summary.lines) out.push(lineText(l));
  const problems: string[] = [];
  for (const want of ['bad', 'watch'] as Level[])
    for (const sec of report.sections) {
      if (sec.id === 'summary') continue;
      for (const l of sec.lines) if (l.level === want) problems.push(`${sec.title}: ${lineText(l).trim()}`);
    }
  if (problems.length) {
    out.push('PROBLEMS:');
    out.push(...problems.slice(0, 8).map((p) => `- ${p}`));
  }
  const b = report.sections.find((x) => x.id === 'behaviour');
  const food = b?.lines.find((l) => l.label === 'FOOD');
  const variety = b?.lines.find((l) => l.label === 'VARIETY');
  const repeated = b?.lines.find((l) => l.label === 'REPEATED SEQUENCES');
  if (variety || repeated) out.push(`BEHAVIOUR: variety ${variety?.value ?? '-'}, repeats ${repeated?.value ?? '-'}${food?.note ? `; ${food.note}` : ''}`);
  const flips = b?.lines.find((l) => l.label === 'TURNS THROUGH THE DEPTH/MIN');
  const back = b?.lines.find((l) => l.label === 'AT THE BACK');
  const cave = b?.lines.find((l) => l.label === 'IN THE CAVE');
  out.push(`DEPTH: turns ${flips?.value ?? '-'}/min, at the back ${back?.value ?? '-'}, in the cave ${cave?.value ?? '-'}`);
  if (flags.length) {
    out.push(`FLAGS (${flags.length}):`);
    for (const fl of flags.slice(-8))
      out.push(`#${fl.id}${fl.tag ? ' ' + fl.tag : ''} ${fl.snap.behaviour}${fl.snap.depth !== undefined ? ` z${fl.snap.depth}` : ''}${fl.snap.den ? ` ${fl.snap.den}` : ''}${fl.note ? `: ${fl.note}` : ''}`);
  }
  let text = out.join('\n');
  if (text.length > limit) text = text.slice(0, limit - 50) + '\n(CUT SHORT; COPY THE FULL REPORT FOR THE REST)';
  return text;
};
