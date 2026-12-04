import { clamp01 } from '../util/math';
import { CHANNEL_KEYS, CHANNELS, COMFORT_WEIGHT, ENRICHMENT_CAP, STAGE_START, TANK_TIERS } from './constants';
import type { Stage } from './constants';
import type { FishState, Ledger, WorldState } from './types';

/** Body length in pixels for a given number of growth points. */
export const lengthFor = (growth: number): number => {
  const g = Math.max(0, growth);
  if (g < STAGE_START.juvenile) return 10 + (8 * g) / STAGE_START.juvenile;
  if (g < STAGE_START.adult) return 18 + (27 * (g - STAGE_START.juvenile)) / (STAGE_START.adult - STAGE_START.juvenile);
  if (g < STAGE_START.behemoth) return 45 + (75 * (g - STAGE_START.adult)) / (STAGE_START.behemoth - STAGE_START.adult);
  return 120 + 3.5 * (g - STAGE_START.behemoth);
};

export const stageFor = (growth: number): Stage => {
  if (growth >= STAGE_START.behemoth) return 'behemoth';
  if (growth >= STAGE_START.adult) return 'adult';
  if (growth >= STAGE_START.juvenile) return 'juvenile';
  return 'fry';
};

export const massFor = (growth: number): number => (lengthFor(growth) / 20) ** 2;
/** Food the fish needs per day, in food units. */
export const needDaily = (growth: number): number => massFor(growth);
export const mealSize = (growth: number): number => needDaily(growth) / 2;
/** Comfortable stomach capacity. */
export const capacity = (growth: number): number => mealSize(growth) * 1.3;
/** A greedy fish keeps eating past comfort, which risks swim bladder trouble. */
export const eatingLimit = (fish: FishState): number => capacity(fish.growth) * (1 + 0.5 * fish.traits.greed);

export const tankTier = (s: WorldState) => TANK_TIERS[Math.min(s.tankTier, TANK_TIERS.length - 1)];

/** How far the fish has outgrown its tank: 0 means it fits. */
export const crampFor = (growth: number, tierShort: number): number => Math.max(0, lengthFor(growth) / (tierShort * 1.05) - 1);

/** Regularity of feeding times in [0, 1], from the decaying histogram of feeding hours. */
export const feedingRegularity = (ledger: Ledger): number => {
  const h = ledger.feedHours;
  const total = h.reduce((a, b) => a + b, 0);
  if (total < 1) return 1;
  const windows = h.map((_, i) => h[(i + 23) % 24] + h[i] + h[(i + 1) % 24]);
  let best = 0;
  for (let i = 1; i < 24; i++) if (windows[i] > windows[best]) best = i;
  let second = -1;
  for (let i = 0; i < 24; i++) {
    const gap = Math.min(Math.abs(i - best), 24 - Math.abs(i - best));
    if (gap < 3) continue;
    if (second < 0 || windows[i] > windows[second]) second = i;
  }
  const covered = windows[best] + (second >= 0 ? windows[second] : 0);
  return clamp01(covered / total);
};

export interface NutritionParts {
  /** Share of the recent need that was digested, in [0, 1]. */
  share: number;
  /** How concentrated feeding times are, in [0, 1]. */
  regularity: number;
  /** Multiplier from regularity, in [0.8, 1]. */
  regularityFactor: number;
  nutrition: number;
}

export const nutritionParts = (fish: FishState, ledger: Ledger): NutritionParts => {
  const share = clamp01(fish.digestedRolling / (Math.max(fish.needRolling, 1e-6) * 0.9));
  const regularity = feedingRegularity(ledger);
  const regularityFactor = 0.8 + 0.2 * clamp01((regularity - 0.35) / 0.55);
  return { share, regularity, regularityFactor, nutrition: share * regularityFactor };
};

/** Nutrition in [0, 1]: the share of the day's need that was digested, times a regularity factor. */
export const nutritionOf = (fish: FishState, ledger: Ledger): number => nutritionParts(fish, ledger).nutrition;

export const hungerOf = (fish: FishState, ledger: Ledger): number => {
  const fill = clamp01(fish.stomach / capacity(fish.growth));
  return clamp01(0.7 * (1 - fill) + 0.3 * (1 - nutritionOf(fish, ledger)));
};

export const channelSum = (ledger: Ledger, ch: keyof Ledger['buckets']): number =>
  ledger.buckets[ch].reduce((a, b) => a + b, 0);

export const channelSaturation = (ledger: Ledger, ch: keyof Ledger['buckets']): number =>
  1 - Math.exp(-channelSum(ledger, ch) / CHANNELS[ch].k);

export interface EnrichmentBreakdown {
  total: number;
  parts: { label: string; value: number; weight: number }[];
}

export const enrichmentOf = (s: WorldState, comfort: number): EnrichmentBreakdown => {
  const parts = CHANNEL_KEYS.map((ch) => ({
    label: CHANNELS[ch].label,
    weight: CHANNELS[ch].weight,
    value: CHANNELS[ch].weight * channelSaturation(s.ledger, ch),
  }));
  parts.push({ label: 'COMFORT', weight: COMFORT_WEIGHT, value: COMFORT_WEIGHT * clamp01(comfort) });
  const raw = parts.reduce((a, p) => a + p.value, 0);
  const total = s.debug.enrichmentOverride ?? Math.min(ENRICHMENT_CAP, raw);
  return { total, parts };
};

/** Mind points gathered per day from talk, teaching and play. */
export const mindRateOf = (ledger: Ledger): number =>
  1.5 *
  (0.3 * channelSaturation(ledger, 'presence') +
    0.25 * channelSaturation(ledger, 'teach') +
    0.2 * channelSaturation(ledger, 'kind') +
    0.25 * channelSaturation(ledger, 'play'));
