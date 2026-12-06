/**
 * What every smart kind provides. A smart thing takes something from the
 * owner's world: a radio a station, a TV stills from videos, a picture frame a
 * picture. Each kind is one adapter, self-contained: how it behaves before it
 * has a source (this is how it asks, since the fish never talks), how it reads
 * a link into a typed source, how it checks the source works, how it starts and
 * stops, what its TUNE sheet says, what it keeps in the save, what it needs
 * from a site's Content-Security-Policy, and what it does where the network is
 * closed, as in claude.ai's published page.
 */
import type { Raster } from '../render/raster';
import type { Palette } from '../render/palette';
import type { SmartId } from './ids';

/** What the owner typed, read into a typed source, or why it was refused (in the sheet's words). */
export type Parsed<S> = { ok: true; source: S } | { ok: false; why: string };

/** A rectangle in tank pixels. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What a smart thing knows each frame. */
export interface FrameInfo {
  /** Real seconds since the last frame, and a steady clock. */
  dt: number;
  t: number;
  /** The page is in view. */
  visible: boolean;
  /** Sound is on and heard. */
  soundLive: boolean;
  /** Across the tank, 0 to 1, and the layer: 0 front, 1 back. */
  fx: number;
  z: number;
  /** Where the thing's screen or picture lies, in tank pixels; null when it has none. */
  rect: Rect | null;
  /** How big one tank pixel is in CSS pixels, to place what is drawn behind the canvas. */
  cssPerPixel: number;
  palette: Palette;
  /** How dark the tank is now, 0 day to 1 night, so a picture dims as the tank does. */
  dim: number;
  /** The HUD covers the whole screen or picture, so nothing behind the canvas need show. */
  covered: boolean;
}

/** A thing in the tank, running. */
export interface SmartRuntime<S> {
  /** The source changed, or the owner switched it on or off. */
  set(source: S | null, on: boolean): void;
  frame(f: FrameInfo): void;
  /** Draws into the tank, after the thing's layer is drawn: snow, a picture, or a hole that shows what lies behind the canvas. */
  draw?(r: Raster, f: FrameInfo): void;
  /** Real seconds of music played since the last call, counted only while the page is in view. */
  listened?(): number;
  /** What the thing is doing, for checks: e.g. 'static', 'playing', 'snow', 'raster', 'hole', 'off'. */
  readonly state: string;
  stop(): void;
}

export interface SmartSheet<S> {
  title: (name: string) => string;
  placeholder: string;
  hint: string;
  /** Looks for sources by name; every hit offered has already been checked to work. */
  search?: (words: string, signal: AbortSignal) => Promise<{ label: string; source: S }[]>;
  /** Sources always offered, made in code, which work anywhere. */
  builtin?: { label: string; source: S }[];
  /** What the sheet says when a source does not work. */
  failed: string;
}

export interface SmartAdapter<S = unknown> {
  id: SmartId;
  /** What it is called in the sheet, such as RADIO. */
  label: string;
  /** Reads what the owner typed into a typed source. Code parses the link; no link passes through as it was typed. */
  parse(text: string): Parsed<S>;
  /** Reads a source back from the save, checking it again; null drops it. */
  restore(raw: unknown): S | null;
  /** A short name for a source, for the sheet. */
  describe(source: S): string;
  /** Whether the source works here. */
  test(source: S, signal?: AbortSignal): Promise<boolean>;
  sheet: SmartSheet<S>;
  /** What a site's Content-Security-Policy must allow for this kind, and nothing broader. */
  csp: Partial<Record<'connect-src' | 'media-src' | 'img-src' | 'frame-src', string[]>>;
  /** What the sheet says where the network is closed, as in claude.ai's published page. */
  closed: string;
  create(): SmartRuntime<S>;
}
