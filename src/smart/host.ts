/**
 * Runs the smart things standing in the tank: starts one runtime for each,
 * tells it each frame where it is and whether the page and sound are live,
 * lets it draw into the tank after its layer, counts a radio's minutes toward
 * the music channel, and opens the TUNE sheet when the owner taps one.
 */
import { CLEAR } from '../render/raster';
import type { Raster } from '../render/raster';
import type { Palette } from '../render/palette';
import { sound } from '../audio/sound';
import { toXAt } from '../tank/geom';
import type { TankGeom } from '../tank/geom';
import { openingNeed, wishShape } from '../tank/shapes';
import type { Sheet } from '../ui/sheet';
import type { WishItem, WorldState } from '../world/types';
import { recordListening, smartOf, switchSmart, tuneSmart } from '../world/smart';
import { screenCells } from './picture';
import { adapterOf } from './registry';
import type { FrameInfo, Rect, SmartAdapter, SmartRuntime } from './types';

export interface HostFrame {
  world: WorldState;
  geom: TankGeom;
  dt: number;
  visible: boolean;
  palette: Palette;
  /** How dark the tank is, 0 day to 1 night. */
  night: number;
  /** One tank pixel's size in CSS pixels. */
  cssPerPixel: number;
  /** The HUD as drawn last frame, and its scale against the tank's, to tell when it covers a screen. */
  ui: { raster: Raster; uiScale: number; tankScale: number } | null;
}

interface Running {
  kind: string;
  wishId: number;
  runtime: SmartRuntime<unknown>;
  info: FrameInfo;
  /** The whole thing as drawn, in tank pixels. */
  box: Rect;
}

/** Where a thing's screen or picture lies in the tank, in tank pixels. */
export const screenRect = (g: TankGeom, s: WorldState, decorId: number): Rect | null => {
  const d = s.decor.find((x) => x.id === decorId);
  const item = d && s.wishes.find((w) => w.id === d.wishId);
  if (!d || !item) return null;
  const sh = wishShape(g, d, item, openingNeed(s.fish));
  // The screen in the rows as they stand: a drawing's own clear screen at its size, or the sprite's.
  const c = screenCells(sh.rows, item.drawing ? undefined : item.frame2);
  return c ? { x: sh.x0 + c.x * sh.px, y: sh.y0 + c.y * sh.px, w: c.w * sh.px, h: c.h * sh.px } : null;
};

/** Whether every pixel of a rectangle of the tank is covered by the HUD drawn over it. */
export const coveredByHud = (ui: Raster, rect: Rect, uiScale: number, tankScale: number): boolean => {
  const k = tankScale / uiScale;
  const x0 = Math.floor(rect.x * k);
  const y0 = Math.floor(rect.y * k);
  const x1 = Math.ceil((rect.x + rect.w) * k);
  const y1 = Math.ceil((rect.y + rect.h) * k);
  if (x1 <= x0 || y1 <= y0) return false;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (ui.get(x, y) === CLEAR) return false;
  return true;
};

/** Whether the page runs where the network is closed to it, as in claude.ai's published page, or a search has found it so. */
let networkClosed = false;
const closedHere = (): boolean => {
  if (networkClosed) return true;
  try {
    const origins = [...((location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins ?? [])].join(' ');
    return /claude\.ai|claudeusercontent\.com/.test(`${origins} ${document.referrer}`);
  } catch {
    return false;
  }
};

export class SmartHost {
  private running = new Map<number, Running>();
  private world: WorldState | null = null;
  private asking: AbortController | null = null;

  constructor(
    private readonly sheet: Sheet,
    private readonly toast: (text: string) => void,
  ) {
    // Sound turned off or the page hidden: a radio stops its stream at once, even before the next frame.
    sound.onChange(() => {
      if (sound.live) return;
      for (const r of this.running.values()) r.runtime.frame({ ...r.info, soundLive: false, visible: document.visibilityState === 'visible' });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') for (const r of this.running.values()) r.runtime.frame({ ...r.info, visible: false, soundLive: false });
    });
  }

  /** The runtimes, for checks: by decoration id, each with its kind and what it is doing. */
  get things(): { id: number; kind: string; state: string; runtime: SmartRuntime<unknown>; box: Rect; rect: Rect | null; cssPerPixel: number }[] {
    return [...this.running.entries()].map(([id, r]) => ({ id, kind: r.kind, state: r.runtime.state, runtime: r.runtime, box: r.box, rect: r.info?.rect ?? null, cssPerPixel: r.info?.cssPerPixel ?? 1 }));
  }

  frame(h: HostFrame): void {
    const s = h.world;
    if (s !== this.world) {
      // Another tank: everything from the last one stops.
      this.world = s;
      for (const r of this.running.values()) r.runtime.stop();
      this.running.clear();
    }
    const t = (globalThis.performance?.now() ?? Date.now()) / 1000;
    const live = new Set<number>();
    const span = Math.max(1, h.geom.right - h.geom.left);
    for (const d of s.decor) {
      if (d.kind !== 'wish' || d.wishId === undefined) continue;
      const it = smartOf(s, d.wishId);
      const adapter = it ? adapterOf(it.smart.kind) : null;
      if (!it || !adapter) continue;
      live.add(d.id);
      let r = this.running.get(d.id);
      if (!r || r.kind !== adapter.id || r.wishId !== d.wishId) {
        r?.runtime.stop();
        r = { kind: adapter.id, wishId: d.wishId, runtime: adapter.create(), info: null as unknown as FrameInfo, box: { x: 0, y: 0, w: 0, h: 0 } };
        this.running.set(d.id, r);
      }
      const sh = wishShape(h.geom, d, it.item, openingNeed(s.fish));
      r.box = { x: sh.x0, y: sh.y0, w: sh.w * sh.px, h: sh.h * sh.px };
      const layer = d.z > 0.5 ? 1 : 0;
      const rect = adapter.id === 'radio' ? null : screenRect(h.geom, s, d.id);
      r.info = {
        dt: h.dt,
        t,
        visible: h.visible,
        soundLive: sound.live,
        fx: (toXAt(h.geom, d.fx, layer) - h.geom.left) / span,
        z: layer,
        rect,
        cssPerPixel: h.cssPerPixel,
        palette: h.palette,
        dim: h.night,
        covered: !!rect && !!h.ui && coveredByHud(h.ui.raster, rect, h.ui.uiScale, h.ui.tankScale),
      };
      r.runtime.set(adapter.restore(it.smart.source), !it.smart.off);
      r.runtime.frame(r.info);
      const heard = r.runtime.listened?.() ?? 0;
      if (heard > 0 && h.visible) recordListening(s, heard);
    }
    for (const [id, r] of this.running)
      if (!live.has(id)) {
        r.runtime.stop();
        this.running.delete(id);
      }
  }

  /** Lets each smart thing in a layer draw into the tank, after the layer itself is drawn. */
  draw(r: Raster, layer: 0 | 1): void {
    for (const x of this.running.values()) if (x.info && x.info.z === layer) x.runtime.draw?.(r, x.info);
  }

  /** The owner tapped the tank at (x, y), in tank pixels; a smart thing there, front layer first, opens its sheet. Returns whether it did. */
  tapAt(s: WorldState, x: number, y: number): boolean {
    const hits = [...this.running.entries()]
      .filter(([, r]) => r.info && x >= r.box.x - 1 && x < r.box.x + r.box.w + 1 && y >= r.box.y - 1 && y < r.box.y + r.box.h + 1)
      .sort((a, b) => a[1].info.z - b[1].info.z);
    return hits.length > 0 && this.tap(s, hits[0][0]);
  }

  /** The owner tapped a decoration; a smart thing opens its sheet. Returns whether it was one. */
  tap(s: WorldState, decorId: number): boolean {
    const d = s.decor.find((x) => x.id === decorId);
    if (!d || d.kind !== 'wish' || d.wishId === undefined || this.sheet.isOpen) return false;
    const it = smartOf(s, d.wishId);
    const adapter = it ? adapterOf(it.smart.kind) : null;
    if (!it || !adapter) return false;
    const source = adapter.restore(it.smart.source);
    if (source) this.control(s, it.item, adapter, source, !it.smart.off);
    else this.tune(s, it.item, adapter);
    return true;
  }

  /** A tuned thing: switch it off or on, or retune it. */
  private control(s: WorldState, item: WishItem, a: SmartAdapter, source: unknown, on: boolean): void {
    this.sheet.open({
      title: `${item.name}: ${a.describe(source)}${on ? '' : ' (OFF)'}`,
      primary: {
        label: on ? 'Turn off' : 'Turn on',
        onClick: (_v, sh) => {
          switchSmart(s, item.id, !on);
          sh.close();
          this.toast(`THE ${item.name} IS ${on ? 'OFF' : 'ON'}.`);
        },
      },
      extra: [{ label: 'Retune', onClick: () => this.tune(s, item, a) }],
      secondary: { label: 'Close', onClick: (sh) => sh.close() },
      hint: a.id === 'radio' && !sound.enabled ? 'SOUND IS OFF IN THE KIT, SO THE RADIO IS SILENT.' : '',
    });
  }

  /** The TUNE sheet: a link, a search where the kind has one, and sources made in code. */
  private tune(s: WorldState, item: WishItem, a: SmartAdapter, hits: { label: string; source: unknown }[] = [], text = '', hint = a.sheet.hint): void {
    this.asking?.abort();
    const ask = new AbortController();
    this.asking = ask;
    const current = () => this.asking === ask && this.sheet.isOpen;
    const accept = (source: unknown, sh: Sheet) => {
      tuneSmart(s, item.id, source);
      sh.close();
      this.toast(`THE ${item.name} IS TUNED: ${a.describe(source)}.`);
    };
    const search = async (words: string, sh: Sheet) => {
      if (!a.sheet.search) return;
      if (words.trim().length < 2) return sh.hint('TYPE SOME WORDS TO SEARCH FOR.');
      sh.hint('SEARCHING, AND TRYING EACH STATION...');
      try {
        const found = await a.sheet.search(words, ask.signal);
        if (!current()) return;
        this.tune(s, item, a, found, words, found.length ? 'TAP ONE TO TUNE IT. EACH OF THESE TUNED JUST NOW.' : 'NOTHING BY THAT NAME WOULD TUNE.');
      } catch {
        if (!current()) return;
        networkClosed = true;
        sh.hint(a.closed);
      }
    };
    // An untuned thing can be switched off too, so a radio's static can be stilled without a station.
    const on = !smartOf(s, item.id)?.smart.off;
    const power = {
      label: on ? 'Turn off' : 'Turn on',
      onClick: (_v: string, sh: Sheet) => {
        switchSmart(s, item.id, !on);
        sh.close();
        this.toast(`THE ${item.name} IS ${on ? 'OFF' : 'ON'}.`);
      },
    };
    this.sheet.open({
      title: a.sheet.title(item.name),
      input: { placeholder: a.sheet.placeholder, value: text },
      primary: {
        label: 'Tune',
        onClick: async (value, sh) => {
          const p = a.parse(value);
          if (!p.ok) {
            // Words that are not a link are a search, where the kind can search.
            if (a.sheet.search && !/^[a-z]+:\/\//i.test(value.trim())) return search(value, sh);
            return sh.hint(p.why);
          }
          sh.hint('TRYING IT...');
          const ok = await a.test(p.source, ask.signal);
          if (!current()) return;
          if (ok) accept(p.source, sh);
          else sh.hint(closedHere() ? a.closed : a.sheet.failed);
        },
      },
      extra: [
        ...(a.sheet.search ? [{ label: 'Search', onClick: (v: string, sh: Sheet) => search(v, sh) }] : []),
        ...(a.sheet.builtin ?? []).map((b) => ({ label: b.label, onClick: (_v: string, sh: Sheet) => accept(b.source, sh) })),
        ...hits.map((h) => ({ label: h.label, onClick: (_v: string, sh: Sheet) => accept(h.source, sh) })),
        ...(a.restore(smartOf(s, item.id)?.smart.source) === null ? [power] : []),
      ],
      extraLabel: hits.length ? 'Tap one to tune it:' : a.sheet.builtin?.length ? 'Or:' : '',
      secondary: { label: 'Cancel', onClick: (sh) => sh.close() },
      hint,
      onClose: () => {
        if (this.asking === ask) ask.abort();
      },
    });
  }

  /** Stops everything, as when the page goes. */
  stop(): void {
    for (const r of this.running.values()) r.runtime.stop();
    this.running.clear();
  }
}
