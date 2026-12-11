/**
 * The link to Claude for wishes. In claude.ai's artifact viewer the page asks
 * Claude through the viewer's own account (the `sample` capability); the
 * viewer is asked to allow it on the first question. Where Claude cannot be
 * used in this view, asking is switched off and nothing answers in Claude's
 * place, except a stand-in on a developer's own computer. The link asks only
 * when the owner asks, one question at a time.
 *
 * Every question goes in a gear. A quick question (a bottle reply in marks or
 * words, an offer of food or a toy, a described game) goes to the smallest
 * model; a default one (a letter, a decoration or a new thing to draw) to the
 * everyday model; a complex one to the largest. When a quick answer cannot be
 * used, the same question is asked once more a gear up, and never again.
 */
import { buildWishPrompt } from './wish';
import type { WishAsk } from './wish';
import { buildTeachPrompt } from './teach';
import type { TeachAsk } from './teach';

export interface SampleFn {
  json: (input: string, opts?: { modelTier?: string; signal?: AbortSignal; cache?: boolean | { gcTime?: number } }) => Promise<unknown>;
}

/** How hard a question is, and so which model answers it. */
export type Gear = 'quick' | 'default' | 'complex';

/** The gear a quick question climbs to when its answer cannot be used. */
const GEAR_UP: Record<Gear, Gear | null> = { quick: 'default', default: null, complex: null };

/** How a question is asked: its gear, and a check that tells an answer the game can use from one it cannot. */
export interface AskHow {
  gear?: Gear;
  usable?: (raw: unknown) => boolean;
}

export interface ClaudeRuntime {
  use: (name: string) => Promise<unknown>;
}

/** Answers after which Claude cannot be used in this view, so asking switches off for good. */
const OFF_CODES = new Set(['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed']);
/** A judgement is kept for a day: asked the same within a day, the same answer comes back without a new call. */
const KEEP_MS = 86_400_000;

export type MindGate = 'waiting' | 'open' | 'off';

export type MindReply =
  | { kind: 'judged'; raw: unknown }
  | { kind: 'off' }
  | { kind: 'busy' }
  | { kind: 'resting'; until: number; usage: boolean }
  | { kind: 'cancelled' }
  | { kind: 'declined' }
  | { kind: 'unclear' }
  | { kind: 'failed'; code: string };

export class MindLink {
  gate: MindGate = 'waiting';
  /** Who judges: Claude, or the stand-in on a developer's computer. */
  source: 'claude' | 'offline' = 'claude';
  /** No questions until then, after Claude said it had been asked too much. */
  restUntil = 0;
  /** Whether that rest is the viewer's own usage limit, which lasts until it resets, rather than a short pause. */
  private restUsage = false;
  readonly ready: Promise<void>;
  private sample: SampleFn | null = null;
  private ctl: AbortController | null = null;
  private epoch = 0;

  constructor(runtime: ClaudeRuntime | undefined, stub: SampleFn | null = null) {
    const fallBack = (): void => {
      this.sample = stub;
      this.source = 'offline';
      this.gate = stub ? 'open' : 'off';
    };
    if (!runtime || typeof runtime.use !== 'function') {
      fallBack();
      this.ready = Promise.resolve();
      return;
    }
    // The capability resolves later, or to null where this view can never use it.
    this.ready = Promise.resolve()
      .then(() => runtime.use('sample'))
      .then(
        (fn) => {
          const f = fn as SampleFn | null;
          if (f && typeof f.json === 'function') {
            this.sample = f;
            this.source = 'claude';
            this.gate = 'open';
          } else fallBack();
        },
        () => fallBack(),
      );
  }

  /** Whether a question is out and not yet answered. */
  get pending(): boolean {
    return this.ctl !== null;
  }

  /**
   * Carries over a rest from before the page was reloaded, so a reload asks
   * nothing until Claude can answer again. A rest more than an hour ahead is
   * not believed.
   */
  restFrom(until: number, usage: boolean, nowMs: number): void {
    if (Number.isFinite(until) && until > nowMs && until - nowMs <= 3_600_000) {
      this.restUntil = until;
      this.restUsage = usage;
    }
  }

  /** Whether asking rests now, and whether for the viewer's usage limit; the page says so before the owner types. */
  restingAt(nowMs: number): { usage: boolean } | null {
    return nowMs < this.restUntil ? { usage: this.restUsage } : null;
  }

  /**
   * Asks Claude to judge an offer. The reply says what came back: a judgement
   * for the world to clean and decide on, or why there is none.
   */
  async ask(a: WishAsk, nowMs: number, how: AskHow = {}): Promise<MindReply> {
    return this.askPrompt(buildWishPrompt(a), nowMs, { gcTime: KEEP_MS }, { gear: how.gear ?? wishGear(a.page), usable: how.usable });
  }

  /**
   * Asks Claude to turn a game the owner described into parts and to decide, as the fish, whether
   * it wants to learn it. The same one-question-at-a-time rules hold as for wishes.
   */
  async askTeach(a: TeachAsk, nowMs: number, how: AskHow = {}): Promise<MindReply> {
    return this.askPrompt(buildTeachPrompt(a), nowMs, { gcTime: KEEP_MS }, { gear: how.gear ?? 'quick', usable: how.usable });
  }

  /**
   * Asks Claude a question already written, through the same gate, rest and single line as a
   * wish. Without `cache` the answer is not kept, so a question that quotes the owner's words
   * (the message bottle's) leaves nothing of them behind once it is answered.
   */
  async askPrompt(prompt: string, nowMs: number, cache: { gcTime: number } | false = false, how: AskHow = {}): Promise<MindReply> {
    const epoch = this.epoch;
    await this.ready;
    if (epoch !== this.epoch) return { kind: 'cancelled' };
    if (this.gate !== 'open' || !this.sample) return { kind: 'off' };
    if (nowMs < this.restUntil) return { kind: 'resting', until: this.restUntil, usage: this.restUsage };
    if (this.ctl) return { kind: 'busy' };
    const ctl = new AbortController();
    this.ctl = ctl;
    const gear = how.gear ?? 'default';
    try {
      const first = await this.once(prompt, gear, ctl, cache, nowMs);
      const up = GEAR_UP[gear];
      const unusable = first.kind === 'unclear' || (first.kind === 'judged' && how.usable !== undefined && !how.usable(first.raw));
      if (!up || !unusable || ctl.signal.aborted || this.gate !== 'open') return first;
      // One more try a gear up. If that one cannot be reached either, the first answer stands.
      const second = await this.once(prompt, up, ctl, cache, nowMs);
      return second.kind === 'judged' || second.kind === 'declined' || second.kind === 'cancelled' ? second : first;
    } finally {
      if (this.ctl === ctl) this.ctl = null;
    }
  }

  /** One call to Claude in one gear, and what its answer or error means for the game. */
  private async once(prompt: string, gear: Gear, ctl: AbortController, cache: { gcTime: number } | false, nowMs: number): Promise<MindReply> {
    const sample = this.sample;
    if (!sample) return { kind: 'off' };
    try {
      const raw = await sample.json(prompt, { modelTier: gear, signal: ctl.signal, cache });
      return { kind: 'judged', raw };
    } catch (err) {
      const e = (err ?? {}) as { code?: unknown; reason?: unknown };
      const code = typeof e.code === 'string' ? e.code : 'upstream_error';
      if (OFF_CODES.has(code)) {
        this.gate = 'off';
        this.sample = null;
        return { kind: 'off' };
      }
      if (code === 'rate_limited') {
        const usage = e.reason === 'usage_limit';
        this.restUntil = nowMs + (usage ? 3_600_000 : 60_000);
        this.restUsage = usage;
        return { kind: 'resting', until: this.restUntil, usage };
      }
      if (code === 'cancelled') return { kind: 'cancelled' };
      // Claude declined the offer: asked unchanged, it would decline again, so the fish turns away.
      if (code === 'refused') return { kind: 'declined' };
      if (code === 'invalid_json' || code === 'empty_completion') return { kind: 'unclear' };
      return { kind: 'failed', code };
    }
  }

  /** Stops the question in flight, if any; its answer is dropped. */
  cancel(): void {
    this.epoch += 1;
    this.ctl?.abort();
    this.ctl = null;
  }

  /** A line for the developer's panel when asking is off in this view; otherwise nothing is said. */
  get label(): string {
    return this.gate === 'off' ? 'ASKING IS OFF IN THIS VIEW.' : '';
  }
}

/**
 * The gear of an offer, from the page it was made on: food and toys are quick to judge, whereas a
 * decoration or a new thing asks for a drawing and is put to the everyday model.
 */
export const wishGear = (page: WishAsk['page']): Gear => (page === 'food' || page === 'game' ? 'quick' : 'default');
