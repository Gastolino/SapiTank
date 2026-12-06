/**
 * The tank's sound, as the rest of the game sees it. It starts the audio
 * graph on the owner's first tap or click (browsers allow sound only after
 * one, and iOS Safari only inside the touch handler), suspends it while the
 * page is hidden or the owner turned sound off, and plays cues within a
 * bounded pool of voices.
 *
 * Games call `sound.play(name, { x, z, strength })` for their own sounds: `x`
 * is a column of the tank in pixels (or `fx`, a fraction across it), `z` the
 * layer (0 front, 1 back) and `strength` 0 to 1. Unknown names, and any call
 * while sound is off, do nothing.
 */
import { CUE_INFO, Director, VoicePool } from './director';
import type { Beds, Bus, Cue, CueName, Observation } from './director';
import { AudioEngine } from './engine';
import type { Channel, Voice } from './engine';
import { LEVEL_STEPS, SOUND_KEY, SOUND_MIX_KEY, deviceStore, levelWord, readMix, readSoundSetting, writeMix, writeSoundSetting } from './settings';
import type { LevelWord, SoundMix } from './settings';

export interface PlayOptions {
  /** A column of the tank, in tank pixels. */
  x?: number;
  /** Or a fraction across the tank, 0 the left glass to 1 the right. */
  fx?: number;
  /** 0 the front layer, 1 the back. */
  z?: number;
  /** 0 to 1. */
  strength?: number;
  /** The synthesis's own numbers, such as a bell's pitch. */
  params?: Record<string, number>;
  /** Outside the tank: the dry bus, as a game's own jingle. */
  dry?: boolean;
}

type Ctx = AudioContext;

export class SoundSystem {
  private ctx: Ctx | null = null;
  private eng: AudioEngine | null = null;
  private store = deviceStore();
  private on = readSoundSetting(this.store);
  private mixNow: SoundMix = readMix(this.store);
  private visible = true;
  readonly director: Director;
  readonly pool = new VoicePool();
  private voices = new Map<number, Voice>();
  private listeners = new Set<() => void>();
  private attached = false;
  /** The water's columns, in tank pixels, for turning a column into a place across the tank. */
  private span = { left: 0, right: 1 };

  constructor(rand: () => number = Math.random) {
    this.director = new Director(rand);
  }

  /** Whether the owner has sound on (it starts at the first tap or click). */
  get enabled(): boolean {
    return this.on;
  }

  /** The owner's levels: the whole tank and each group. */
  get mix(): SoundMix {
    return { ...this.mixNow };
  }

  /** The KIT row's word for the overall level: OFF, LOW, MEDIUM or HIGH. */
  get level(): LevelWord {
    return levelWord(this.on, this.mixNow.master);
  }

  /** Sets some of the levels, remembers them on this device, and applies them at once. */
  setMix(change: Partial<SoundMix>): void {
    this.mixNow = { ...this.mixNow, ...change };
    writeMix(this.store, this.mixNow);
    this.eng?.setMix(this.mixNow);
  }

  /** The KIT row's tap: OFF, then LOW, MEDIUM and HIGH, then OFF again. */
  cycleLevel(): void {
    const w = this.level;
    if (w === 'OFF') {
      this.setMix({ master: LEVEL_STEPS[0].master });
      this.setEnabled(true);
      return;
    }
    const i = LEVEL_STEPS.findIndex((s) => s.word === w);
    if (i === LEVEL_STEPS.length - 1) this.setEnabled(false);
    else this.setMix({ master: LEVEL_STEPS[i + 1].master });
  }

  /** Whether sound is heard now: on, started, and the page in view. */
  get live(): boolean {
    return this.on && this.visible && !!this.ctx && this.ctx.state === 'running';
  }

  /** The audio graph while sound is heard, for continuous sources such as a radio; null otherwise. */
  get engine(): AudioEngine | null {
    return this.live ? this.eng : null;
  }

  /** Listens for the owner's first gesture and for the page being hidden. */
  attach(win: Window = window, doc: Document = document): void {
    if (this.attached) return;
    this.attached = true;
    const unlock = () => this.unlock();
    for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'])
      win.addEventListener(type, unlock, { capture: true, passive: true });
    // The ME page sets the levels on this device too; a tank open in another tab follows them.
    win.addEventListener('storage', (e) => {
      if (e.key === SOUND_MIX_KEY) {
        this.mixNow = readMix(this.store);
        this.eng?.setMix(this.mixNow);
      } else if (e.key === SOUND_KEY && readSoundSetting(this.store) !== this.on) this.setEnabled(!this.on);
    });
    this.visible = doc.visibilityState !== 'hidden';
    doc.addEventListener('visibilitychange', () => {
      this.visible = doc.visibilityState !== 'hidden';
      if (!this.ctx) return;
      if (!this.visible) void this.ctx.suspend().catch(() => {});
      else if (this.on) void this.ctx.resume().catch(() => {});
      this.voices.clear();
      this.pool.clear();
      this.changed();
    });
  }

  /** Creates or resumes the audio graph; called inside the owner's gesture, as browsers require. */
  unlock(): void {
    if (!this.on || !this.visible) return;
    if (!this.ctx) {
      const C = (globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ??
        (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!C) return;
      try {
        this.ctx = new C({ latencyHint: 'interactive' });
        this.eng = new AudioEngine(this.ctx);
        this.eng.setMix(this.mixNow);
        this.eng.startBeds();
        this.ctx.onstatechange = () => this.changed();
      } catch {
        this.ctx = null;
        this.eng = null;
        return;
      }
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().then(() => this.changed(), () => {});
    this.changed();
  }

  /** Turns sound on or off, and remembers it on this device. */
  setEnabled(on: boolean): void {
    this.on = on;
    writeSoundSetting(this.store, on);
    if (!on) {
      if (this.ctx) void this.ctx.suspend().catch(() => {});
      this.voices.clear();
      this.pool.clear();
      this.changed();
    } else this.unlock();
  }

  /** Called when sound starts or stops being heard, so a radio can stop its stream. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    for (const fn of this.listeners) fn();
  }

  /** The water's columns, so a column in tank pixels can be placed across the tank. */
  setSpan(left: number, right: number): void {
    this.span = { left, right: Math.max(left + 1, right) };
  }

  /** Plays a named sound; see the comment at the top of this file. */
  play(name: string, o: PlayOptions = {}): boolean {
    if (!(name in CUE_INFO)) return false;
    const n = name as CueName;
    const fx = o.fx ?? (o.x !== undefined ? (o.x - this.span.left) / (this.span.right - this.span.left) : 0.5);
    const bus: Bus = o.dry ? 'dry' : (o.z ?? 0) > 0.5 ? 'back' : 'front';
    // Games' sounds have a limit of their own, so a game can ring a bell as fast as it needs to, within the voice cap.
    const c = this.director.cue(n, this.clock(), fx, bus, o.strength ?? 0.8, o.params ?? {}, 0, `api:${n}`);
    return c ? this.playCue(c) : false;
  }

  private clock(): number {
    return (globalThis.performance?.now() ?? Date.now()) / 1000;
  }

  /** Plays one cue now, if sound is heard and a voice is free. */
  playCue(c: Cue): boolean {
    const eng = this.engine;
    if (!eng) return false;
    const now = eng.ctx.currentTime;
    const slot = this.pool.admit(now, c.dur + c.delay, c.priority);
    if (!slot.ok) return false;
    if (slot.steal !== null) {
      this.voices.get(slot.steal)?.stop();
      this.voices.delete(slot.steal);
    }
    const v = eng.play(c.name, c.bus, c.fx, c.gain, c.params, now + 0.01 + c.delay);
    this.voices.set(slot.id, v);
    if (this.voices.size > 64) for (const [id, x] of this.voices) if (x.end < now) this.voices.delete(id);
    return true;
  }

  /** One frame of the tank: the director's cues are played and the beds eased. */
  frame(o: Observation): { cues: Cue[]; beds: Beds } {
    const res = this.director.frame(o);
    const eng = this.engine;
    if (eng) {
      for (const c of res.cues) this.playCue(c);
      eng.setBeds(res.beds);
    }
    return res;
  }

  /** A continuous source at a place in the tank, such as a radio; null while sound is not heard. */
  channel(fx: number, z: number): Channel | null {
    return this.engine?.channel(fx, z) ?? null;
  }
}

/** The tank's one sound system. */
export const sound = new SoundSystem();
