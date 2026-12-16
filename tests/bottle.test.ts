import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { advance, createWorld, recordLeap } from '../src/world/world';
import { migrate } from '../src/world/save';
import {
  BOTTLE_FX,
  MARKS,
  MARK_NAMES,
  OWNER_MAX,
  WARNINGS,
  bottleOf,
  bottleState,
  canWrite,
  cleanReply,
  fishMessage,
  fishReads,
  fishWrites,
  limitsFor,
  maskBottle,
  moveBottle,
  outboxReady,
  ownerClose,
  ownerWrite,
  recordJudgement,
  setOutbox,
  shouldWarn,
} from '../src/world/bottle';
import { channelSum } from '../src/world/biology';
import type { WorldState } from '../src/world/types';
import { Hud } from '../src/ui/hud';

const START = Date.UTC(2026, 0, 1, 10);
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** A tank with a hatched, named fish. */
const tank = (seed = 7): WorldState => {
  const s = createWorld(seed, START, 0);
  s.egg!.progress = 1;
  advance(s, 60, { ownerPresent: true });
  s.fish!.name = 'Nori';
  return s;
};

describe('the message bottle', () => {
  it('lies in every new tank from the start, empty, and cannot be sold or taken out', () => {
    const s = createWorld(3, START, 0);
    expect(s.bottle).toBeDefined();
    expect(bottleState(s)).toBe('empty');
    expect(s.bottle!.fx).toBe(BOTTLE_FX);
    // It is not a decoration: arranging and the shop see only rocks, caves, plants and wished things.
    expect(s.decor.some((d) => (d.kind as string) === 'bottle')).toBe(false);
  });

  it('holds one message at a time, and refuses a second while full', () => {
    const s = tank();
    expect(ownerWrite(s, 'Hello little fish').ok).toBe(true);
    expect(bottleState(s)).toBe('owner');
    expect(ownerWrite(s, 'Another one')).toEqual({ ok: false, why: 'full' });
    expect(bottleOf(s).message!.text).toBe('Hello little fish');
    // The fish cannot put its own in while the bottle is full either.
    setOutbox(s, { text: 'HI' }, 0);
    expect(outboxReady(s)).toBe(false);
    expect(fishWrites(s)).toBe(false);
    expect(bottleOf(s).message!.from).toBe('owner');
  });

  it('keeps the owner’s words as typed, up to the limit, and refuses an empty message', () => {
    const s = tank();
    expect(ownerWrite(s, '   ').ok).toBe(false);
    const long = 'a'.repeat(OWNER_MAX + 40);
    expect(ownerWrite(s, long).ok).toBe(true);
    expect(bottleOf(s).message!.text).toHaveLength(OWNER_MAX);
    const t = tank(8);
    ownerWrite(t, '  Hi, Nori! ça va? \u{1F41F}  ');
    expect(bottleOf(t).message!.text).toBe('  Hi, Nori! ça va? \u{1F41F}  ');
  });

  it('loses the owner’s message from the world the moment the fish reads it', () => {
    const s = tank();
    ownerWrite(s, 'MARKER-READ-7731 sweet fish');
    const read = fishReads(s);
    expect(read?.text).toBe('MARKER-READ-7731 sweet fish');
    expect(bottleState(s)).toBe('empty');
    expect(JSON.stringify(s)).not.toContain('MARKER-READ-7731');
    expect(fishReads(s)).toBeNull();
    expect(bottleOf(s).counts.fishRead).toBe(1);
  });

  it('lets the fish write only into an empty bottle, after a while of its own, and puts it in by itself while the owner is away', () => {
    const s = tank();
    expect(setOutbox(s, { text: 'WARM WATER' }, 60_000)).toBe(true);
    // Something already waiting is not overwritten.
    expect(setOutbox(s, { text: 'OTHER' }, 0)).toBe(false);
    // The owner cannot write while the fish has something to put in.
    expect(ownerWrite(s, 'hi')).toEqual({ ok: false, why: 'writing' });
    expect(outboxReady(s)).toBe(false);
    advance(s, 30, { ownerPresent: true });
    expect(outboxReady(s)).toBe(false);
    advance(s, 40, { ownerPresent: true });
    // The owner is watching: the fish swims to the bottle to put it in; the world does not.
    expect(outboxReady(s)).toBe(true);
    expect(bottleState(s)).toBe('empty');
    const seq = s.eventSeq;
    advance(s, 5, { ownerPresent: false });
    expect(bottleState(s)).toBe('fish');
    expect(fishMessage(s)?.text).toBe('WARM WATER');
    expect(bottleOf(s).told).toBe(false);
    // The event says it was put in, never what it says.
    const said = s.events.filter((e) => e.seq > seq).map((e) => e.text);
    expect(said).toEqual(['NORI PUT A MESSAGE IN THE BOTTLE.']);
  });

  it('loses the fish’s message when the owner closes it, and warns only the first three times', () => {
    const s = tank();
    for (let i = 0; i < 5; i++) {
      setOutbox(s, { text: `NOTE ${i}` }, 0);
      expect(fishWrites(s)).toBe(true);
      expect(fishMessage(s)?.text).toBe(`NOTE ${i}`);
      const warn = shouldWarn(s);
      expect(warn).toBe(i < WARNINGS);
      expect(ownerClose(s, warn)).toBe(true);
      expect(bottleState(s)).toBe('empty');
      expect(JSON.stringify(s)).not.toContain(`NOTE ${i}`);
    }
    expect(bottleOf(s).warned).toBe(WARNINGS);
    expect(bottleOf(s).counts.ownerRead).toBe(5);
    // The count of warnings survives a save and a load.
    expect(shouldWarn(migrate(copy(s)))).toBe(false);
  });

  it('moves across the front gravel in arrange mode, within reach of the glass and clear of the air stone', () => {
    const s = tank();
    moveBottle(s, 0.3);
    expect(s.bottle!.fx).toBe(0.3);
    moveBottle(s, 0);
    expect(s.bottle!.fx).toBeGreaterThan(0.05);
    moveBottle(s, 1);
    expect(s.bottle!.fx).toBeLessThan(0.85);
  });

  it('counts a sincere kind message as kind words, a joke as play, and an unkind one as a little stress', () => {
    const s = tank();
    const kind0 = channelSum(s.ledger, 'kind');
    const play0 = channelSum(s.ledger, 'play');
    recordJudgement(s, 'kind', false);
    expect(channelSum(s.ledger, 'kind')).toBe(kind0 + 1);
    recordJudgement(s, 'neutral', true);
    expect(channelSum(s.ledger, 'play')).toBe(play0 + 1);
    const stress = s.fish!.acuteStress;
    recordJudgement(s, 'unkind', false);
    expect(s.fish!.acuteStress).toBeGreaterThan(stress);
    expect(channelSum(s.ledger, 'kind')).toBe(kind0 + 1);
    expect(bottleOf(s).counts).toMatchObject({ kind: 1, jokes: 1, unkind: 1 });
  });
});

describe('what each mind stage can write', () => {
  it('lets SILENT write nothing, MARKS only marks, and words from WORDS on', () => {
    expect(canWrite(0)).toBe(false);
    expect(canWrite(1)).toBe(true);
    expect(limitsFor(1).writes).toBe('marks');
    expect(cleanReply('HELLO', 0)).toBeNull();
    expect(cleanReply('HELLO', 1)).toBeNull();
    expect(cleanReply('hello there', 2)).toBe('HELLO THERE');
  });

  it('ends a note that ran over at its last whole sentence, and leaves a fragment and a note that fits as they are', () => {
    const over = 'The water was warm today. I swam round the castle twice. ' + 'Then a snail came along the glass and it did not move for a very long time at all, and I watched it and watched it until the light went down and the room went quiet and dark around me';
    const t = cleanReply(over, 3)!;
    // The last sentence end would keep less than half of what fits, so the note trails off instead.
    expect(t.endsWith('...')).toBe(true);
    expect(t.length).toBeLessThanOrEqual(limitsFor(3).chars);
    expect(t.startsWith('THE WATER WAS WARM TODAY. I SWAM ROUND THE CASTLE TWICE. THEN A SNAIL')).toBe(true);
    const late = cleanReply('The water was warm today and the light was soft and kind. I swam round the castle twice and back again. Then a snail came along the glass and it did not move for a very long time at all, and I watched it', 3)!;
    expect(late).toBe('THE WATER WAS WARM TODAY AND THE LIGHT WAS SOFT AND KIND. I SWAM ROUND THE CASTLE TWICE AND BACK AGAIN.');
    // One long sentence with no end inside the limit is cut at a word, as before.
    const one = cleanReply('and the snail went on and on along the glass '.repeat(8), 3)!;
    expect(one.length).toBeGreaterThan(limitsFor(3).chars * 0.6);
    expect(one.endsWith('...')).toBe(true);
    // A fragment is never cut back to a sentence.
    expect(cleanReply('warm water. bright light here', 2)).toBe('WARM WATER. BRIGHT LIGHT');
    expect(cleanReply('I am here. You are there', 3)).toBe('I AM HERE. YOU ARE THERE');
  });

  it('keeps to the stage’s length, trimming at a word boundary', () => {
    const words = cleanReply('the water is warm and the light is kind today', 2)!;
    expect(words.split(' ').length).toBeLessThanOrEqual(limitsFor(2).words);
    expect(words.length).toBeLessThanOrEqual(limitsFor(2).chars);
    expect('THE WATER IS WARM AND THE LIGHT IS KIND TODAY'.startsWith(words)).toBe(true);
    const long = 'I swam to the glass and waited for you. '.repeat(20);
    for (const stage of [3, 4]) {
      const t = cleanReply(long, stage)!;
      expect(t.length).toBeLessThanOrEqual(limitsFor(stage).chars);
      expect(t.length).toBeGreaterThan(limitsFor(stage).chars * 0.6);
      // It ends on a whole word.
      expect(long.toUpperCase().replace(/\s+/g, ' ')).toContain(t);
      expect(/\s/.test(long.toUpperCase().charAt(t.length)) || long.toUpperCase().charAt(t.length) === '.').toBe(true);
    }
  });

  it('writes only what the pixel font can draw, and never a link', () => {
    expect(cleanReply('Café “bubbles” — yes', 3)).toBe('CAFE "BUBBLES" - YES');
    expect(cleanReply('I love you \u{1F41F}', 3)).toBeNull();
    expect(cleanReply('こんにちは', 3)).toBeNull();
    for (const link of ['see https://example.com', 'go to www.fish.org', 'visit fishy.com now', 'mail me@tank.io', 'x.co/abc'])
      expect(cleanReply(link, 4)).toBeNull();
    // Ordinary sentences with full stops are not links.
    expect(cleanReply('Hello. Nice day. Yes.', 3)).toBe('HELLO. NICE DAY. YES.');
  });

  it('keeps line breaks only in a letter', () => {
    expect(cleanReply('DEAR YOU,\nTHE WATER\n\n\n\nIS WARM.', 4)).toBe('DEAR YOU,\nTHE WATER\n\nIS WARM.');
    expect(cleanReply('DEAR YOU,\nTHE WATER', 3)).toBe('DEAR YOU, THE WATER');
  });

  it('draws every mark on a nine by nine grid', () => {
    for (const name of MARK_NAMES) {
      expect(MARKS[name]).toHaveLength(9);
      for (const row of MARKS[name]) expect(row).toMatch(/^[#.]{9}$/);
    }
  });
});

describe('the unprompted note', () => {
  it('is prompted by something the fish lived through: its first leap, something new, foul water, a long absence', () => {
    const s = tank();
    expect(bottleOf(s).urge).toBeNull();
    recordLeap(s);
    advance(s, 1, { ownerPresent: true });
    expect(bottleOf(s).urge?.why).toBe('leap');
    // A second leap is nothing new.
    bottleOf(s).urge = null;
    recordLeap(s);
    advance(s, 1, { ownerPresent: true });
    expect(bottleOf(s).urge).toBeNull();
    s.ledger.lastDecorAt = s.simTime;
    advance(s, 1, { ownerPresent: true });
    expect(bottleOf(s).urge?.why).toBe('decor');
    advance(s, 2 * 86400, { ownerPresent: false });
    advance(s, 1, { ownerPresent: true });
    expect(bottleOf(s).urge?.why).toBe('absence');
    // An urge lapses after some hours.
    advance(s, 7 * 3600, { ownerPresent: true });
    expect(bottleOf(s).urge).toBeNull();
  });
});

describe('old saves', () => {
  const FIX = JSON.parse(readFileSync(new URL('./fixtures/saves-f4fddf8.json', import.meta.url), 'utf8')) as Record<string, WorldState>;

  it('load with an empty bottle at its usual spot, once, without a spurious urge to write', () => {
    for (const name of ['fresh', 'juvenile']) {
      const old = copy(FIX[name]);
      expect(old.bottle).toBeUndefined();
      const m = migrate(copy(old));
      expect(m.bottle).toBeDefined();
      expect(bottleState(m)).toBe('empty');
      expect(m.bottle!.fx).toBe(BOTTLE_FX);
      expect(m.bottle!.outbox).toBeNull();
      expect(m.bottle!.warned).toBe(0);
      expect(m.bottle!.urge).toBeNull();
      expect(migrate(copy(m))).toEqual(m);
      advance(m, 60, { ownerPresent: false });
      expect(m.bottle!.urge).toBeNull();
    }
  });

  it('put right a bottle that was saved broken', () => {
    const s = tank();
    const broken = copy(s) as unknown as Record<string, unknown>;
    broken.bottle = { fx: 'left', message: { from: 'stranger', text: 5 }, outbox: { readyAt: 'soon' }, warned: -3 };
    const m = migrate(broken as unknown as WorldState);
    expect(m.bottle!.fx).toBe(BOTTLE_FX);
    expect(m.bottle!.message).toBeNull();
    expect(m.bottle!.outbox).toBeNull();
    expect(m.bottle!.warned).toBe(0);
    expect(m.bottle!.counts.ownerWrote).toBe(0);
  });
});

describe('the developer save file', () => {
  it('shows how long a waiting message is, never its words', () => {
    const s = tank();
    ownerWrite(s, 'MARKER-SAVEFILE-5150 hello');
    const text = JSON.stringify(s, (k, v: unknown) => (k === 'bottle' ? maskBottle(v) : v));
    expect(text).not.toContain('MARKER-SAVEFILE-5150');
    expect(text).toContain('[26 CHARACTERS]');
  });
});

describe('moving the bottle in arrange mode', () => {
  it('gives the pointer a job until the bottle is put down, and any change of mode puts it down', () => {
    const hud = new Hud(() => {});
    expect(hud.covers(60, 50)).toBe(false);
    hud.movingBottle = true;
    expect(hud.covers(60, 50)).toBe(true);
    hud.clearModes();
    expect(hud.movingBottle).toBe(false);
  });
});
