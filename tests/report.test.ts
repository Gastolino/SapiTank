import { describe, expect, it } from 'vitest';
import { advance, createWorld, dropFood, growthOf, killFish, nameFish } from '../src/world/world';
import { buildReport, behaviourVerdicts, reportToText, SECTION_ORDER, textSpark } from '../src/dev/report';
import type { DevReport, ReportInput } from '../src/dev/report';
import { Telemetry } from '../src/creature/telemetry';
import type { BehaviourStats } from '../src/creature/telemetry';
import type { FishBody } from '../src/creature/body';
import type { Flag } from '../src/dev/flags';
import type { WorldState } from '../src/world/types';

const START = Date.UTC(2026, 0, 1, 6, 0, 0);

const input = (world: WorldState, extra: Partial<ReportInput> = {}): ReportInput => ({
  world,
  brain: null,
  body: null,
  telemetry: null,
  flags: [],
  build: 'test',
  realNow: START,
  speed: 1,
  fps: 60,
  windowSec: 600,
  ...extra,
});

const section = (r: DevReport, id: string) => r.sections.find((x) => x.id === id)!;
const line = (r: DevReport, id: string, label: string) => section(r, id).lines.find((l) => l.label.trim() === label);

const caredFor = (days: number, seed = 21): WorldState => {
  const s = createWorld(seed, START, 0);
  s.debug.autoCare = { feed: true, waterChangeEveryDays: 7 };
  advance(s, days * 86400, { ownerPresent: false });
  return s;
};

describe('developer report', () => {
  it('builds every section, in order, for an egg, a living fish and a dead one', () => {
    const egg = createWorld(1, START, 0);
    const alive = caredFor(5);
    const dead = caredFor(5, 22);
    killFish(dead);
    for (const s of [egg, alive, dead]) {
      const r = buildReport(input(s));
      expect(r.sections.map((x) => x.id)).toEqual(SECTION_ORDER);
      expect(() => reportToText(r, [])).not.toThrow();
    }
  });

  it('reports the same growth rate the simulation uses', () => {
    const s = caredFor(6);
    const r = buildReport(input(s));
    const rate = growthOf(s, s.fish!).ratePerDay;
    const shown = line(r, 'growth', 'RATE NOW')!.value!;
    expect(shown).toBe(`+${rate.toFixed(2)}/DAY`);
  });

  it('names the biggest brake on growth', () => {
    const s = caredFor(6);
    const r = buildReport(input(s));
    // With feeding and clean water, and no time together, enrichment holds growth back most.
    expect(line(r, 'growth', 'BIGGEST BRAKE')!.value).toBe('ENRICHMENT');
  });

  it('shows a settled filter with several times the headroom it needs', () => {
    const s = caredFor(20);
    const r = buildReport(input(s));
    const v = parseFloat(line(r, 'water', 'FILTER HEADROOM')!.value!);
    expect(v).toBeGreaterThan(2.5);
    expect(v).toBeLessThan(5);
  });

  it('keeps a well-kept tank free of warnings in the summary', () => {
    const s = caredFor(12);
    nameFish(s, 'Nori');
    const r = buildReport(input(s));
    const summary = section(r, 'summary');
    expect(summary.lines.some((l) => l.level === 'bad')).toBe(false);
    expect(summary.lines[0].label).toBe('NORI');
  });

  it('flags food that rotted uneaten', () => {
    const s = caredFor(8);
    s.debug.autoCare = null;
    for (let i = 0; i < 12; i++) dropFood(s, 0.5);
    advance(s, 3 * 3600, { ownerPresent: false });
    const r = buildReport(input(s));
    const rotted = section(r, 'care').lines.find((l) => l.label.startsWith('ROTTED'))!;
    expect(rotted.level).toBe('bad');
  });

  it('exports text with every section, the flags and a parseable behaviour log', () => {
    const s = caredFor(3);
    const t = new Telemetry();
    t.reset(0);
    let time = 0;
    for (let i = 0; i < 60 * 200; i++) {
      time += 1 / 60;
      const id = Math.floor(time / 7) % 3 === 0 ? 'cruise' : Math.floor(time / 7) % 3 === 1 ? 'rest' : 'investigate';
      t.frame(1 / 60, time, id, { x: 30 + 20 * Math.sin(time / 5), y: 40, speed: 8, burst: 0, length: 20 } as unknown as FishBody, { left: 0, right: 100, top: 0, bottom: 80 }, false);
    }
    const flags: Flag[] = [
      {
        id: 1,
        realTime: START,
        simTime: s.simTime,
        note: 'it circled the rock',
        snap: {
          behaviour: 'cruise',
          recent: ['rest', 'investigate'],
          scores: [{ id: 'cruise', score: 0.4 }],
          drives: { tired: 0.2, curious: 0.5, afraid: 0 },
          fx: 0.4,
          fy: 0.5,
          speedBl: 0.6,
          stage: 'fry',
          lengthPx: 14,
          growth: 2,
          health: 1,
          stress: 0.1,
          hunger: 0.3,
          bond: 0.2,
          water: { ammonia: 0.02, nitrite: 0.01, nitrate: 4, algae: 0.01 },
          night: 0,
          pellets: 0,
          game: false,
          speed: 1,
        },
      },
    ];
    // The brain and body are only read for the live lines; a minimal stand-in serves.
    const brain = { current: 'cruise', lastScores: [], decisions: [], fatigue: 0.2, curiosity: 0.5, fear: 0 } as unknown as ReportInput['brain'];
    const body = {} as FishBody;
    const r = buildReport(input(s, { telemetry: t, flags, brain, body }));
    const text = reportToText(r, flags);
    for (const sec of r.sections) expect(text).toContain(`== ${sec.title} ==`);
    expect(text).toContain('== FLAG DETAILS ==');
    expect(text).toContain('it circled the rock');
    const json = text.split('== BEHAVIOUR LOG FOR THE MIND (JSON) ==\n')[1];
    const audit = JSON.parse(json);
    expect(audit.window_s).toBeGreaterThan(190);
    expect(Object.keys(audit.shares).sort()).toEqual(['cruise', 'investigate', 'rest']);
    expect(audit.heat_rows.length).toBe(4);
  });
});

describe('report helpers', () => {
  it('draws a flat series as a full line instead of an empty one', () => {
    expect(textSpark([1, 1, 1, 1], 4)).toBe('####');
    expect(textSpark([null], 4)).toBe('(NOT ENOUGH HISTORY)');
  });

  it('scales a reading against its harm level', () => {
    // Ammonia far below its harm level should stay low on the chart.
    const line = textSpark([0.01, 0.02, 0.03], 3, 0.25);
    expect(line).not.toContain('#');
  });

  const stats = (over: Partial<BehaviourStats>): BehaviourStats => ({
    seconds: 600,
    shares: [{ id: 'rest', share: 0.9, seconds: 540 }],
    switches: 4,
    switchesPerMin: 0.4,
    meanBout: 120,
    longestBout: null,
    variety: 0.1,
    distinct: 2,
    topTransitions: [],
    repeatRate: 0,
    trigrams: 0,
    cols: 6,
    rows: 4,
    heat: new Array(24).fill(0),
    spread: 0.1,
    bodyLengthsPerMin: 1,
    burstsPerMin: 1,
    meanSpeed: 1,
    stillShare: 0.8,
    nightRestShare: 0.9,
    nightShare: 0,
    clipped: false,
    flipsPerMin: 1,
    backShare: 0.3,
    insideShare: 0,
    holeVisits: 0,
    longestStay: 0,
    events: { startled: 0, curious: 0, ignored: 0, ate: 0, refused: 0, surfaced: 0, popped: 0, burst: 0, nudged: 0, rode: 0, built: 0, leapt: 0 },
    seen: ['rest', 'cruise'],
    foodEpisodes: 0,
    noticeMedian: null,
    biteMedian: null,
    foodIgnored: 0,
    bumpsPerMin: 0,
    stalls: 0,
    repeatChance: 0,
    cycle: null,
    ownerLed: 0,
    cutShort: null,
    posture: { level: 1, tilted: 0, up: 0, down: 0, samples: 10 },
    circlesPerMin: 0,
    liveShare: 1,
    ...over,
  });

  it('does not call a resting fish at night repetitive', () => {
    const v = behaviourVerdicts(stats({}), true);
    expect(v.every((x) => x.level === 'ok')).toBe(true);
  });

  it('calls the same fish by day under-varied and still', () => {
    const v = behaviourVerdicts(stats({}), false);
    expect(v.some((x) => x.level !== 'ok')).toBe(true);
  });

  it('judges night by how much of the window was dark, not by the hour of the report', () => {
    expect(behaviourVerdicts(stats({ nightShare: 0.9 })).every((x) => x.level === 'ok')).toBe(true);
    expect(behaviourVerdicts(stats({ nightShare: 0.1 })).some((x) => x.level !== 'ok')).toBe(true);
  });

  it('does not call sequences a loop when chance alone repeats them', () => {
    const lively = { variety: 0.5, spread: 0.6, stillShare: 0.1, switchesPerMin: 2, shares: [{ id: 'cruise' as const, share: 0.5, seconds: 300 }] };
    expect(behaviourVerdicts(stats({ ...lively, trigrams: 20, repeatRate: 0.7, repeatChance: 0.6 }), false).some((x) => x.level === 'bad')).toBe(false);
    expect(behaviourVerdicts(stats({ ...lively, trigrams: 20, repeatRate: 0.9, repeatChance: 0.3 }), false).some((x) => x.level === 'bad')).toBe(true);
  });

  it('calls four back-to-back repeats of a short cycle a loop', () => {
    const lively = { variety: 0.5, spread: 0.6, stillShare: 0.1, switchesPerMin: 2, shares: [{ id: 'cruise' as const, share: 0.5, seconds: 300 }] };
    const v = behaviourVerdicts(stats({ ...lively, cycle: { pattern: ['cruise', 'rest'], times: 4 } }), false);
    expect(v.some((x) => x.level === 'bad' && x.text.includes('IN A ROW'))).toBe(true);
  });

  it('flags a still fish that points its nose up', () => {
    const lively = { variety: 0.5, spread: 0.6, stillShare: 0.1, switchesPerMin: 2, shares: [{ id: 'cruise' as const, share: 0.5, seconds: 300 }] };
    const v = behaviourVerdicts(stats({ ...lively, posture: { level: 0.4, tilted: 0.1, up: 0.5, down: 0, samples: 40 } }), false);
    expect(v.some((x) => x.text.includes('NOSE UP'))).toBe(true);
  });

  it('detects a loop of repeated sequences', () => {
    const v = behaviourVerdicts(stats({ trigrams: 20, repeatRate: 0.8, variety: 0.5, spread: 0.6, stillShare: 0.1, switchesPerMin: 2, shares: [{ id: 'cruise', share: 0.5, seconds: 300 }] }), false);
    expect(v.some((x) => x.level === 'bad')).toBe(true);
  });
});
