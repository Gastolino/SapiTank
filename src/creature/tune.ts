/**
 * The numbers that shape how the fish swims, in one place. The game reads them as they are; the
 * movement bench (bench.html) lets a developer change them while the fish swims and copy what they
 * settle on. Each default is the value the code had before it was named here, so the game's fish
 * moves exactly as it did.
 */
export interface TuneSpec {
  key: keyof typeof TUNE_DEFAULTS;
  group: string;
  label: string;
  min: number;
  max: number;
  step: number;
}

export const TUNE_DEFAULTS = {
  // Speed and bursts
  cruiseBase: 5,
  cruiseScale: 0.45,
  coastDecay: 1.1,
  burstMin: 0.22,
  burstSpread: 0.3,
  burstBoost: 1.2,
  burstBoostSpread: 0.35,
  burstAccel: 5,
  coastMin: 0.5,
  coastSpread: 0.35,
  hoverEase: 2,
  // Turning
  turnBase: 2.4,
  turnLenRef: 45,
  turnSlowBonus: 1.3,
  turnSlowLenRef: 30,
  turnNowBase: 0.3,
  turnPathFrac: 0.3,
  haltFrac: 0.25,
  pitchLimit: 0.8,
  steepLimit: 1.2,
  slantTrigger: 0.6,
  slantRatio: 0.8,
  finLift: 0.3,
  headDownTilt: 0.6,
  wallPush: 2.2,
  wallBase: 4,
  wallLen: 0.12,
  wallSpeed: 0.25,
  // Spine
  maxBend: 0.32,
  relaxBase: 0.6,
  relaxSlow: 2.4,
  straightenRate: 3,
  foldStart: Math.PI / 2,
  foldRate: 4,
  levelRate: 0.6,
  // Turning through the depth
  stepMeanBase: 0.055,
  stepMeanLen: 0.0011,
  stepMax: 0.12,
  // Tail beat and fins
  beatBurstBase: 2.2,
  beatUrgency: 2,
  beatCruiseBase: 0.8,
  beatCruiseSpeed: 0.6,
  ampBase: 0.16,
  ampSpeed: 0.3,
  ampTurn: 0.3,
  paddleSlow: 3.2,
  paddleFast: 1.2,
  // Drawing the tail's wave
  waveAmpBase: 1.2,
  waveAmpLen: 0.045,
  waveCount: 1,
};

export type Tune = { -readonly [K in keyof typeof TUNE_DEFAULTS]: number };

/** The values in use: the game never changes them; the bench does. */
export const TUNE: Tune = { ...TUNE_DEFAULTS };

const g = (group: string, rows: [keyof typeof TUNE_DEFAULTS, string, number, number, number][]): TuneSpec[] =>
  rows.map(([key, label, min, max, step]) => ({ key, group, label, min, max, step }));

/** What the bench shows for each number: its group, what it does, and the range its slider covers. */
export const TUNE_SPECS: TuneSpec[] = [
  ...g('Speed and bursts', [
    ['cruiseBase', 'Cruising speed, base (px/s)', 0, 20, 0.1],
    ['cruiseScale', 'Cruising speed, per length', 0, 1.5, 0.01],
    ['coastDecay', 'Coasting slows by (per s)', 0, 4, 0.05],
    ['burstMin', 'Burst length, shortest (s)', 0.02, 1, 0.01],
    ['burstSpread', 'Burst length, spread (s)', 0, 1, 0.01],
    ['burstBoost', 'Burst speed over wanted', 0.5, 3, 0.01],
    ['burstBoostSpread', 'Burst speed, spread', 0, 1.5, 0.01],
    ['burstAccel', 'Burst pick-up (per s)', 0.5, 15, 0.1],
    ['coastMin', 'Next burst when speed falls to', 0.1, 1, 0.01],
    ['coastSpread', 'Next burst, spread', 0, 1, 0.01],
    ['hoverEase', 'Hovering eases speed (per s)', 0.2, 8, 0.1],
  ]),
  ...g('Turning', [
    ['turnBase', 'Turn rate, base (rad/s)', 0.2, 6, 0.05],
    ['turnLenRef', 'Turn rate falls with length over (px)', 5, 200, 1],
    ['turnSlowBonus', 'Extra turn rate when slow (rad/s)', 0, 4, 0.05],
    ['turnSlowLenRef', 'Slow turn falls with length over (px)', 5, 200, 1],
    ['turnNowBase', 'Head turn at a standstill (rad/s)', 0, 2, 0.01],
    ['turnPathFrac', 'Tightest curve, share of length', 0.05, 1.5, 0.01],
    ['haltFrac', 'Counts as halted below, share of cruise', 0.02, 1, 0.01],
    ['pitchLimit', 'Steepest it points (rad)', 0.1, 1.5, 0.01],
    ['steepLimit', 'Steepest when asked (rad)', 0.1, 1.5, 0.01],
    ['slantTrigger', 'Slants when across is under, of up-down', 0, 2, 0.01],
    ['slantRatio', 'Slant: across per up-down', 0, 2, 0.01],
    ['finLift', 'Fin lift, share of cruise', 0, 1.5, 0.01],
    ['headDownTilt', 'Head-down tilt', 0, 1.5, 0.01],
    ['wallPush', 'Wall avoidance strength', 0, 6, 0.05],
    ['wallBase', 'Wall look-ahead, base (px)', 0, 20, 0.5],
    ['wallLen', 'Wall look-ahead, per length', 0, 0.5, 0.01],
    ['wallSpeed', 'Wall look-ahead, per speed', 0, 1, 0.01],
  ]),
  ...g('Spine', [
    ['maxBend', 'Most bend at one joint (rad)', 0.05, 1, 0.01],
    ['relaxBase', 'Spine relaxes while swimming (per s)', 0, 5, 0.05],
    ['relaxSlow', 'Extra relaxing when slow (per s)', 0, 8, 0.05],
    ['straightenRate', 'Straightens when halted (per s)', 0, 10, 0.1],
    ['foldStart', 'Unfolds past this bend (rad)', 0.2, 3.1, 0.01],
    ['foldRate', 'Unfolding speed', 0, 15, 0.1],
    ['levelRate', 'Levels out at rest (rad/s)', 0, 3, 0.05],
  ]),
  ...g('Turning through the depth', [
    ['stepMeanBase', 'Each view of a turn, base (s)', 0.01, 0.3, 0.005],
    ['stepMeanLen', 'Each view, per length (s)', 0, 0.01, 0.0001],
    ['stepMax', 'Each view, longest (s)', 0.02, 0.5, 0.005],
  ]),
  ...g('Tail beat and fins', [
    ['beatBurstBase', 'Beats a second in a burst', 0.2, 8, 0.05],
    ['beatUrgency', 'Extra beats when urgent', 0, 6, 0.05],
    ['beatCruiseBase', 'Beats a second, cruising', 0.1, 4, 0.05],
    ['beatCruiseSpeed', 'Extra beats with speed', 0, 3, 0.05],
    ['ampBase', 'Beat width, base', 0, 1, 0.01],
    ['ampSpeed', 'Beat width, with speed', 0, 1, 0.01],
    ['ampTurn', 'Beat width, in a turn', 0, 1, 0.01],
    ['paddleSlow', 'Fin strokes a second, slow', 0, 8, 0.1],
    ['paddleFast', 'Fin strokes a second, fast', 0, 8, 0.1],
  ]),
  ...g('Drawing the wave', [
    ['waveAmpBase', 'Wave width, base (px)', 0, 5, 0.05],
    ['waveAmpLen', 'Wave width, per length', 0, 0.2, 0.005],
    ['waveCount', 'Waves along the body, times', 0.2, 3, 0.05],
  ]),
];
