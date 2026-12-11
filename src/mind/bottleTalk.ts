/**
 * What happens around the message bottle once the fish has nosed it. Reading,
 * it takes the owner's message out of the world, and the words live only in a
 * local variable here while its mind is asked; the mind judges them and the
 * fish may write back. What it writes waits a minute or so before it swims
 * back with it. Now and then something it lived through moves it to write
 * first, at most once a day. Without a mind it still reads, and once its stage
 * reaches MARKS it may leave a mark that code chooses.
 *
 * Nothing here keeps the owner's words: they go into the question, which is
 * asked without a cache, and are dropped when the answer comes. Only the fish's
 * reply, which code has cleaned, goes back into the world, to wait in the
 * bottle for the owner.
 */
import { emit, dayIndexOf, isLightOn, mindStageOf } from '../world/world';
import { wishFacts } from '../world/wishes';
import { bottleOf, canWrite, codeMark, fishReads, fishWrites, recordJudgement, setOutbox } from '../world/bottle';
import type { UrgeKind } from '../world/bottle';
import type { WorldState } from '../world/types';
import { buildBottlePrompt, lastWroteWords, readBottleAnswer } from './bottle';
import type { BottleFacts } from './bottle';
import type { Gear, MindLink, MindReply } from './link';

/** How long the fish takes, by the tank clock, before it swims back with what it wrote: a minute or so. */
export const WRITE_DELAY_MS: readonly [number, number] = [45_000, 100_000];
/** After something moves it, the fish lets a little while pass before it decides whether to write. */
export const URGE_SETTLE_MS = 90_000;

const DAY_MS = 86_400_000;

const nameOf = (s: WorldState): string => (s.fish?.name ? s.fish.name.toUpperCase() : 'YOUR FISH');

/** What the mind may know about the fish: what anyone watching could tell, in words, with no number and no name. */
export const bottleFacts = (s: WorldState): BottleFacts => {
  const f = wishFacts(s);
  const fish = s.fish!;
  const L = s.ledger;
  const today: string[] = [];
  const leaps = L.leapsToday ?? 0;
  if (leaps > 0) today.push(fish.habits.leaps <= leaps ? 'it leapt out of the water for the first time' : 'it leapt out of the water');
  if (L.gamesToday > 0) today.push('it played a game with its owner');
  if (L.lastDecorAt !== undefined && s.simTime - L.lastDecorAt < DAY_MS) today.push('something new went into its tank');
  if (s.wishLog.some((e) => e.accepted && s.simTime - e.t < DAY_MS)) today.push('it took something new its owner offered');
  if ((L.startlesToday ?? 0) >= 2) today.push('knocks on the glass startled it');
  if (s.warnings.ammonia || s.warnings.nitrite) today.push('its water turned foul');
  const now = [...f.now];
  if (!isLightOn(s)) now.push('drowsy, for the light is out');
  return { stage: f.stage, temperament: f.temperament, now, today };
};

export class BottleTalk {
  /** The question out to the mind about the bottle, if any. */
  private asking: { world: WorldState; bornAt: number; epoch: number } | null = null;
  private epoch = 0;

  constructor(
    private readonly link: MindLink,
    private readonly now: () => number = () => Date.now(),
    private readonly random: () => number = Math.random,
  ) {}

  /** Whether the fish's mind is thinking over something from the bottle. */
  get thinking(): boolean {
    return this.asking !== null;
  }

  /** Whether the fish may go and read now: its mind is free, so its answer can come straight after. */
  get free(): boolean {
    return !this.asking && !this.link.pending;
  }

  /** Whether the mind can be asked now. */
  private mindReady(): boolean {
    return this.link.gate === 'open' && !this.link.restingAt(this.now()) && !this.link.pending;
  }

  /** Stops the question in flight; its answer is dropped. */
  cancel(): void {
    this.epoch += 1;
    if (this.asking) this.link.cancel();
    this.asking = null;
  }

  /**
   * The fish nosed the bottle: it reads the owner's message, which leaves the world, or puts in
   * what it wrote. Resolves once the mind has answered, for checks; the page need not wait.
   */
  async fishAt(s: WorldState, act: 'read' | 'write'): Promise<void> {
    if (act === 'write') {
      if (fishWrites(s)) {
        // The owner is here and sees the paper appear.
        bottleOf(s).told = true;
        emit(s, 'info', `${nameOf(s)} PUT A MESSAGE IN THE BOTTLE.`);
      }
      return;
    }
    const read = fishReads(s);
    if (!read) return;
    emit(s, 'info', `${nameOf(s)} READ YOUR MESSAGE.`);
    await this.answer(s, read.text, read.lastAt);
  }

  /**
   * Once in a while, something the fish lived through moves it to write without being written to:
   * at most once a day, only into an empty bottle, and only once its stage lets it write. The urge
   * waits while the mind rests or is busy, and lapses after some hours.
   */
  tick(s: WorldState): void {
    const fish = s.fish;
    const b = bottleOf(s);
    const u = b.urge;
    if (!fish?.alive || !u || s.simTime - u.t < URGE_SETTLE_MS) return;
    if (!canWrite(mindStageOf(fish))) {
      b.urge = null;
      return;
    }
    if (b.message || b.outbox || this.asking || b.unpromptedDay === dayIndexOf(s)) return;
    if (this.link.gate === 'waiting' || (this.link.gate === 'open' && !this.mindReady())) return;
    b.urge = null;
    b.unpromptedDay = dayIndexOf(s);
    void this.answer(s, null, b.ownerLastAt, u.why);
  }

  /** Asks the mind what the fish makes of the message (or what it wants to write unprompted), and acts on the answer. */
  private async answer(s: WorldState, message: string | null, lastAt: number | null, why?: UrgeKind): Promise<void> {
    const fish = s.fish;
    if (!fish?.alive) return;
    const stage = mindStageOf(fish);
    const prompted = message !== null;
    if (!this.mindReady()) {
      this.byCode(s, stage, why ?? null, prompted);
      return;
    }
    const token = { world: s, bornAt: fish.bornAt, epoch: this.epoch };
    this.asking = token;
    let reply: MindReply;
    try {
      const prompt = buildBottlePrompt({ fish: bottleFacts(s), stage, message, lastWrote: lastWroteWords(lastAt, s.simTime), why });
      reply = await this.link.askPrompt(prompt, this.now(), false, { gear: bottleGear(stage), usable: (raw) => readBottleAnswer(raw, stage, prompted).ok });
    } finally {
      if (this.asking === token) this.asking = null;
    }
    // A question about a fish that has died, or a tank that was replaced, is dropped.
    if (token.epoch !== this.epoch || !s.fish?.alive || s.fish.bornAt !== token.bornAt) return;
    const b = bottleOf(s);
    switch (reply.kind) {
      case 'judged':
        break;
      case 'off':
      case 'resting':
      case 'busy':
      case 'failed':
        // The mind could not be reached this time: the fish answers as it would without one.
        this.byCode(s, stage, why ?? null, prompted);
        return;
      case 'declined':
      case 'unclear':
        b.counts.unclear += 1;
        return;
      case 'cancelled':
        return;
    }
    const ans = readBottleAnswer(reply.raw, stage, prompted);
    if (!ans.ok) {
      b.counts.unclear += 1;
      return;
    }
    if (prompted && ans.kind) recordJudgement(s, ans.kind, ans.joke);
    if (!canWrite(stage)) return;
    if (!ans.reply) {
      if (ans.refused) b.counts.unclear += 1;
      else b.counts.withheld += 1;
      return;
    }
    setOutbox(s, ans.reply, this.delay(), !prompted);
  }

  /** Without a mind, a fish that has reached MARKS may leave a mark, chosen by code from how it is. */
  private byCode(s: WorldState, stage: number, why: UrgeKind | null, prompted: boolean): void {
    if (!canWrite(stage) || !s.fish?.alive) return;
    const chance = prompted ? 0.35 + 0.4 * s.fish.bond : 0.5;
    if (this.random() >= chance) {
      bottleOf(s).counts.withheld += 1;
      return;
    }
    setOutbox(s, { mark: codeMark(s, why) }, this.delay(), !prompted);
  }

  private delay(): number {
    const [lo, hi] = WRITE_DELAY_MS;
    return lo + this.random() * (hi - lo);
  }

  /** Once, when the owner opens the tank to an unread message from the fish: the words to tell them. */
  arrivalNotice(s: WorldState): string | null {
    const b = bottleOf(s);
    if (b.message?.from !== 'fish' || b.told) return null;
    b.told = true;
    return 'THERE IS A MESSAGE IN THE BOTTLE.';
  }
}

/** The mind stage from which the fish writes letters. */
const LETTERS_STAGE = 4;

/** A reply in marks, words or sentences is a quick question; a letter goes to the everyday model. */
export const bottleGear = (stage: number): Gear => (stage >= LETTERS_STAGE ? 'default' : 'quick');
