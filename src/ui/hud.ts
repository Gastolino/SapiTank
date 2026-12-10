/**
 * The owner's controls, drawn in the same two colours as the tank. The HUD is
 * immediate-mode: each frame it draws itself and records where its buttons
 * are, and a press is matched against the buttons of the last frame.
 */
import type { LevelWord } from '../audio/settings';
import { clamp01 } from '../util/math';
import { CHAR_H, drawIcon, drawText, drawTextScaled, iconSize, textWidth, wrap } from '../render/font';
import { INK, PAPER } from '../render/raster';
import type { Pixel, Raster } from '../render/raster';
import { MIND_STAGES, SHOP_ITEMS, TANK_TIERS } from '../world/constants';
import type { ShopId } from '../world/constants';
import { capacity, enrichmentOf, feedingRegularity, hungerOf, lengthFor, nutritionOf, tankTier } from '../world/biology';
import type { Decor, GameEnd, GameParts, TeachRole, ToyKind, WishItem, WishKind, WorldState } from '../world/types';
import { END_WORDS, ENDS, FRESH_LESSONS, ROLES, ROLE_WORDS, TAUGHT_LIMIT, TOYS, TOY_WORDS, TREATS_PER_LESSON, playable, stageSentence, stageWords } from '../world/teach';
import { comfortOf, effectiveStress, hourOfDay, itemLabel, mindStageOf, nextTankPrice, plantCover } from '../world/world';
import type { Brain } from '../creature/brain';
import type { FishBody } from '../creature/body';
import { GAMES } from '../games/registry';
import type { GameResult, MiniGame } from '../games/types';
import { dither } from '../render/raster';
import { drawRows, rowsSize } from '../render/sprite';
import { fitLook } from '../art/look';
import { coralAtBack } from '../world/coral';
import type { Look } from '../art/look';
import type { DevReport, RChart, RLine, RSection } from '../dev/report';

export type HudCommand =
  | { kind: 'feed-mode' }
  | { kind: 'water' }
  | { kind: 'vacuum' }
  | { kind: 'wipe' }
  | { kind: 'trim-mode' }
  | { kind: 'start-game'; id: string; skin?: number }
  | { kind: 'ask-wish'; page: WishKind | null }
  | { kind: 'stop-asking' }
  | { kind: 'forget-wish'; id: number }
  | { kind: 'buy'; id: ShopId }
  | { kind: 'speed'; value: number }
  | { kind: 'dev'; action: DevAction }
  | { kind: 'account' }
  | { kind: 'sound' }
  | { kind: 'teach-lesson'; id: number }
  | { kind: 'teach-play'; id: number }
  | { kind: 'reward' }
  | { kind: 'end-lesson' }
  | { kind: 'name-game'; parts: GameParts }
  | { kind: 'describe-game' }
  | { kind: 'stop-describing' }
  | { kind: 'forget-game'; id: number }
  | { kind: 'edit'; action: EditAction }
  | { kind: 'release'; id: number };

/** What the placing controls ask: resize, turn, put it down, give up, or take it out of the tank. */
export type EditAction = 'bigger' | 'smaller' | 'turn-left' | 'turn-right' | 'place' | 'cancel' | 'take-out';

/**
 * A decoration being placed or arranged: a copy the owner moves, resizes and turns before it is
 * put down. A new one comes from the shop, a wish or the store; an existing one stays where it was
 * until the owner puts it down, hidden while its copy is shown.
 */
export interface DecorEdit {
  origin: 'shop' | 'wish' | 'stored' | 'existing';
  draft: Decor;
  storedIndex?: number;
  /** It hangs on the back glass rather than standing on a floor. */
  hung: boolean;
  /** The smallest size it may take: a thing with an opening the fish goes into keeps its own size. */
  sizeMin: number;
  name: string;
  /** A turn being dragged along the arrow: where the press began, in UI pixels, and the angle then. */
  turning: { ux: number; angle: number } | null;
  /** Where the copy was grabbed, from its foot, in tank pixels, so a drag does not make it jump. */
  grab: { dx: number; dy: number } | null;
  /** A coral grows to its own size and stands upright: it can only be moved. */
  fixed: boolean;
}

export type DevAction =
  | 'hatch'
  | 'grow'
  | 'kill'
  | 'autocare'
  | 'enrich'
  | 'reset'
  | 'dirty'
  | 'flag'
  | 'export'
  | 'clear-flags'
  | 'reset-telemetry'
  | 'quick-flag'
  | 'forecast'
  | 'export-save'
  | 'wishes-early';

export type PanelId = 'none' | 'feed' | 'clean' | 'play' | 'shop' | 'kit' | 'wish' | 'dev' | 'report' | 'result' | 'away' | 'teach' | 'make' | 'parts';

/** The game being made from the parts menus: the page it is on and what has been picked. */
export interface Draft {
  step: number;
  toy?: ToyKind;
  /** A wished game thing whose look the toy takes; null for its own look. */
  look?: number | null;
  role?: TeachRole;
  end?: GameEnd;
}

interface Hit {
  x: number;
  y: number;
  w: number;
  h: number;
  fn: () => void;
  /** A name for checks to find the control by. */
  label?: string;
}

interface Row {
  text: string;
  value?: string;
  onClick?: () => void;
  disabled?: boolean;
  bar?: number;
  gap?: boolean;
  /** A band of square cells, such as the "?" page's question marks. */
  grid?: Cell[];
  /** Starts a new page here. */
  pageBreak?: boolean;
  /** A name for checks to find the action by, where its text is not unique. */
  label?: string;
  /** The page that starts here is a "?" page. */
  wishPage?: boolean;
}

/** A cell of a "?" grid: a question mark until it holds a wished thing. */
interface Cell {
  /** A wished thing, drawn as its drawing or its sprite. */
  look?: Look;
  /** Dotted, with a faint "?": the fish cannot wish yet. */
  locked: boolean;
  /** The mark of something the fish wants by itself. */
  mark?: WishKind;
  /** The fish is thinking over an offer from this page. */
  thinking?: boolean;
  /** Crossed out: tapping it forgets the thing. */
  cross?: boolean;
  label?: string;
  onClick?: () => void;
}

export interface HudContext {
  world: WorldState;
  brain: Brain | null;
  body: FishBody | null;
  speed: number;
  fps: number;
  game: MiniGame | null;
  safeTop: number;
  safeBottom: number;
  /** Builds the developer report; called only while the report panel is open. */
  report: () => DevReport;
  flagCount: number;
  /** Whether the FLAG button shows beside DEV. */
  quickFlag: boolean;
  /** Whether the developer tools show: always in the standalone tank, and only for testers on the site. */
  dev: boolean;
  /** Whether the ME button to the owner's account page shows: on the site only. */
  account: boolean;
  /** The overall sound level, for the KIT panel's SOUND row; the row shows only where the page gives it. */
  sound?: LevelWord;
  /**
   * Who answers wishes; whether asking shows at all in this view (`live`: only
   * where Claude can answer, so elsewhere the "?" pages hold only what the fish
   * already has); whether the owner can ask now and why not; the page of an
   * offer the fish is thinking over; what it wants by itself; and whether the
   * "?" pages are full.
   */
  mind: {
    label: string;
    live: boolean;
    /** The page is still finding out whether Claude can answer: the "?" keeps its place, blank, so nothing moves when it lights. */
    waiting: boolean;
    canAsk: boolean;
    why: string;
    pending: { page: WishKind | null } | null;
    want: WishKind | null;
    /** Claude cannot answer until a rest ends: the want's mark stays where it is, dormant, and the "?" button does not blink. */
    resting: boolean;
    full: boolean;
  };
  /**
   * Teaching: whether the fish is thinking over a game described in words, the treats left in the
   * lesson under way (null outside one), the line of guidance shown at the top during a lesson or
   * the start of a taught game, and whether a game can be described in words here (only where the
   * fish's mind can answer, as for wishes).
   */
  teach: { pending: boolean; treatsLeft: number | null; hint: string | null; canDescribe: boolean };
}

/** Something drawn in the report panel, with its height known before drawing. */
interface Block {
  h: number;
  draw: (x: number, y: number, w: number) => void;
}

const SPEEDS = [1, 60, 600, 3600, 21600];

const fmtNum = (v: number, digits = 2): string => (v >= 100 ? v.toFixed(0) : v.toFixed(digits));

const level = (v: number, watch: number, danger: number): string => (v >= danger ? 'DANGER' : v >= watch ? 'WATCH' : 'SAFE');

export const formatDuration = (seconds: number): string => {
  const m = Math.floor(seconds / 60);
  const h = Math.floor(m / 60);
  const d = Math.floor(h / 24);
  if (d > 0) return `${d}D ${h % 24}H`;
  if (h > 0) return `${h}H ${m % 60}M`;
  return `${Math.max(1, m)}M`;
};

export class Hud {
  panel: PanelId = 'none';
  feedMode = false;
  feedModeUntil = 0;
  trimMode = false;
  placing: ShopId | null = null;
  /** A stored thing waiting to be placed, by its index in the store. */
  placingStored: number | null = null;
  /** Taking things out of the tank: the next tap on a rock, the cave or a plant lifts it out. */
  arranging = false;
  /** In arrange mode the owner picked up the message bottle: the next tap on the gravel puts it down there. */
  movingBottle = false;
  /** The wished food being dropped, or null for flakes. */
  feedLook: number | null = null;
  /** A wished decoration or thing waiting to be placed. */
  placingWish: number | null = null;
  /** A decoration being placed or arranged with the placing controls, or null. */
  edit: DecorEdit | null = null;
  /** The food dropped last, which FEED starts with: a wished food, or null for flakes. */
  lastFood: number | null = null;
  /** The bottom of the placing banner in the last frame, where toasts start below it; null with no banner. */
  private bannerBottom: number | null = null;
  /** The top of the open panel in this frame, above which toasts over it fit; null until a panel is drawn. */
  private panelTop: number | null = null;
  /** Taps on wished things in the "?" tab forget them. */
  forgetting = false;
  /** The next panel opened shows its "?" page. */
  private openAtWish = false;
  /** The panel open now, and whether asking showed when it opened: a panel opened before asking showed keeps its pages until reopened. */
  private livePanel: PanelId = 'none';
  private openedLive = false;
  /**
   * Whether the "?" has had a place in the toolbar, and in the food strip, on
   * this page: once it has, the place is kept, blank when the "?" goes, so no
   * other button moves when asking turns off or the last wished thing is forgotten.
   */
  private wishSlot = false;
  private wishChip = false;
  /** The body of the compact developer report, where a toast that fits nowhere else goes; null otherwise. */
  private panelBody: { top: number; bottom: number } | null = null;
  toasts: { text: string; until: number }[] = [];
  /** What a finished game or lesson showed, the pearls it earned (none for a lesson), and the panel its OK opens. */
  result: (GameResult & { pearls: number | null; after?: PanelId }) | null = null;
  /** The game being made from the parts menus. */
  draft: Draft = { step: 0 };
  /** Taps on the TEACH page forget games. */
  forgettingGames = false;
  away: { seconds: number; events: string[] } | null = null;
  private hits: Hit[] = [];
  private time = 0;
  private pressed: Hit | null = null;
  private pressedUntil = 0;
  private page = 0;
  private pagePanel: PanelId = 'none';
  /** Index of the report section on show. */
  reportSection = 0;
  private reportPage = 0;
  private reportCache: DevReport | null = null;
  private reportBuiltAt = -1;

  constructor(private onCommand: (c: HudCommand) => void) {}

  toast(text: string, seconds = 4.5): void {
    this.toasts.push({ text, until: this.time + seconds });
    if (this.toasts.length > 4) this.toasts.shift();
  }

  get busy(): boolean {
    return this.panel !== 'none';
  }

  /** Shows page n of the open panel, wrapping round; for checks. */
  setPage(n: number): void {
    this.pagePanel = this.panel;
    this.page = Math.max(0, n);
  }

  clearModes(): void {
    this.feedMode = false;
    this.trimMode = false;
    this.placing = null;
    this.placingStored = null;
    this.arranging = false;
    this.movingBottle = false;
    this.feedLook = null;
    this.placingWish = null;
    this.forgetting = false;
    this.edit = null;
  }

  /** Starts dropping food: flakes, or a food the fish wished for. */
  private startFeeding(look: number | null): void {
    this.clearModes();
    this.panel = 'none';
    this.feedMode = true;
    this.feedModeUntil = this.time + 8;
    this.feedLook = look;
    this.lastFood = look;
    this.onCommand({ kind: 'feed-mode' });
  }

  /** The centre of the control with this label in the last frame, in UI pixels. */
  hitAt(label: string): { x: number; y: number } | null {
    const h = this.hits.find((x) => x.label === label);
    return h ? { x: h.x + h.w / 2, y: h.y + h.h / 2 } : null;
  }

  /**
   * Whether a point, in UI pixels, is the HUD's: on or right beside a control, or anywhere while
   * a panel is open or a mode gives the pointer a job (feeding, placing, trimming, arranging).
   * A cursor there is the owner using the HUD, not something in the water for the fish to chase.
   */
  covers(x: number, y: number): boolean {
    if (this.panel !== 'none' || this.feedMode || this.trimMode || this.arranging || this.movingBottle || this.forgetting) return true;
    if (this.placing || this.placingStored !== null || this.placingWish !== null || this.edit) return true;
    return this.hits.some((h) => x >= h.x - 3 && y >= h.y - 3 && x < h.x + h.w + 3 && y < h.y + h.h + 3);
  }

  /** The labels of the controls in the last frame, for checks. */
  labels(): string[] {
    return this.hits.flatMap((h) => (h.label ? [h.label] : []));
  }

  /**
   * Uses a wished thing from its "?" page: drop the food, play the game, or
   * place the thing. A thing exists once: one in the tank stays there, and one
   * waiting in the shop is placed again for free.
   */
  private useWish(w: WishItem, s: WorldState): void {
    if (w.kind === 'food') return this.startFeeding(w.id);
    if (w.kind === 'game') return this.command({ kind: 'start-game', id: 'bubble-tap', skin: w.id });
    // A companion is let into the tank, not placed: it goes where it likes.
    if (w.companion) {
      this.clearModes();
      this.panel = 'none';
      return this.command({ kind: 'release', id: w.id });
    }
    if (s.decor.some((d) => d.wishId === w.id)) return this.toast(`THE ${w.name} IS IN THE TANK. TAKE IT OUT TO MOVE IT.`);
    const stored = s.stored.findIndex((i) => i.wishId === w.id);
    this.clearModes();
    this.panel = 'none';
    if (stored >= 0) {
      this.placingStored = stored;
      this.toast(`THE ${w.name} WAITS IN THE SHOP: PLACING IT IS FREE.`);
      return;
    }
    this.placingWish = w.id;
    this.toast(`${w.name}: ${w.price} PEARLS.`);
  }

  /**
   * The "?" cells of one kind: the mark of what the fish wants by itself, the
   * offer it is thinking over, the wished things (last used first), then
   * question marks to ask with. Where asking does not show, only the wished
   * things are left. A dormant question mark answers nothing when tapped: the
   * reason is printed under it.
   */
  private wishCells(c: HudContext, kind: WishKind): Cell[] {
    const m = c.mind;
    const cells: Cell[] = [];
    const ask = () => this.onCommand({ kind: 'ask-wish', page: kind });
    // During a rest the mark stays, dotted, and a tap on it says when Claude can answer again.
    if (m.want === kind && m.canAsk && !m.pending && !m.full) cells.push({ mark: kind, locked: m.resting, onClick: ask, label: `want:${kind}` });
    if (m.pending && (m.pending.page ?? 'thing') === kind) cells.push({ thinking: true, locked: false });
    const items = c.world.wishes.filter((w) => w.kind === kind).sort((a, b) => (b.lastUsed ?? b.t) - (a.lastUsed ?? a.t));
    for (const w of items) cells.push({ look: w, locked: false, onClick: () => this.useWish(w, c.world), label: `wish:${w.name}` });
    if (!m.live) return cells;
    const total = Math.max(5, cells.length + 2);
    const open = m.canAsk && !m.full;
    while (cells.length < total) cells.push({ locked: !open, onClick: open ? ask : () => undefined, label: `ask:${kind}` });
    return cells;
  }

  /**
   * The last page of FEED, SHOP and PLAY: question marks where wished things
   * appear. Where asking does not show, the page appears only for things the
   * fish already has.
   */
  private wishPage(rows: Row[], c: HudContext, kind: WishKind): void {
    const head: Record<WishKind, string> = { food: 'FOOD THE FISH WISHES FOR', decor: 'THINGS THE FISH WISHES FOR', game: 'GAMES THE FISH WISHES FOR', thing: 'ANYTHING ELSE' };
    const m = c.mind;
    if (!m.live && !c.world.wishes.some((w) => w.kind === kind)) return;
    rows.push({ text: '', pageBreak: true, wishPage: true });
    rows.push({ text: head[kind] });
    rows.push({ text: '', grid: this.wishCells(c, kind) });
    if (!m.live) return;
    const line = m.pending
      ? 'THE FISH IS THINKING IT OVER.'
      : m.want === kind && m.canAsk && !m.full
        ? 'THE FISH WANTS SOMETHING LIKE THIS. TAP ITS MARK TO OFFER IT ONE.'
        : m.full
          ? 'THE "?" PAGES ARE FULL. FORGET SOMETHING IN THE ? TAB FIRST.'
          : m.canAsk
            ? 'TAP A ? TO ASK THE FISH IF IT WOULD LIKE SOMETHING.'
            : m.why;
    rows.push({ text: line, gap: true });
  }

  /** Returns whether the press landed on the HUD. */
  /** Where the last press landed, in UI pixels. */
  private pressX = 0;

  pointerDown(x: number, y: number): boolean {
    this.pressX = x;
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const h = this.hits[i];
      if (x >= h.x && y >= h.y && x < h.x + h.w && y < h.y + h.h) {
        this.pressed = h;
        this.pressedUntil = this.time + 0.15;
        h.fn();
        return true;
      }
    }
    if (this.panel !== 'none') {
      // A press outside an open panel closes it.
      this.panel = 'none';
      return true;
    }
    return false;
  }

  private hit(x: number, y: number, w: number, h: number, fn: () => void, label?: string): void {
    this.hits.push({ x, y, w, h, fn, label });
  }

  private isPressed(x: number, y: number): boolean {
    return !!this.pressed && this.time < this.pressedUntil && this.pressed.x === x && this.pressed.y === y;
  }

  draw(r: Raster, c: HudContext, dt: number): void {
    this.time += dt;
    this.hits = [];
    this.bannerBottom = null;
    this.panelTop = null;
    this.panelBody = null;
    r.clear();
    if (this.feedMode && this.time > this.feedModeUntil) this.feedMode = false;
    // The "?" tab closes when it has nothing left to show and its button has gone: asking went off, and nothing is wished.
    if (this.panel === 'wish' && !c.mind.live && !c.world.wishes.length) {
      this.panel = 'none';
      this.forgetting = false;
    }
    if (this.panel !== this.livePanel) {
      this.livePanel = this.panel;
      this.openedLive = c.mind.live;
    }
    // A "?" tab opened before asking showed lights once what it kept has nothing left to act on, or the fish wants something.
    if (this.panel === 'wish' && !this.openedLive && c.mind.live && (!c.world.wishes.length || c.mind.want)) this.openedLive = true;
    this.drawTop(r, c);
    if (c.game?.lesson) this.drawLessonBar(r, c.game, c);
    else if (c.game) this.drawGameBar(r, c.game, c);
    else this.drawToolbar(r, c);
    if (this.edit) this.drawEditor(r, c, this.edit);
    else this.drawBanner(r, c);
    if (c.teach.hint && c.game) this.drawHint(r, c, c.teach.hint);
    // Over an open panel, toasts are drawn last and inverted, so a panel never hides them.
    if (this.panel !== 'none') {
      // A panel opened before asking showed does not grow a "?" page under the owner's finger when it lights.
      this.drawPanel(r, c.mind.live && !this.openedLive ? { ...c, mind: { ...c.mind, live: false, canAsk: false, want: null } } : c);
      this.drawToasts(r, c, true);
    } else this.drawToasts(r, c, false);
  }

  // ------------------------------------------------------------ top bar

  private drawTop(r: Raster, c: HudContext): void {
    const s = c.world;
    const y = c.safeTop + 3;
    let title: string;
    if (s.fish) {
      const name = s.fish.name ? s.fish.name.toUpperCase() : 'YOUR FISH';
      title = s.fish.alive ? `${name} - ${s.fish.stage.toUpperCase()}` : `${name} - AT REST`;
    } else if (s.egg) title = `EGG - ${Math.floor(s.egg.progress * 100)}%`;
    else title = 'EMPTY TANK';
    this.label(r, title, 3, y);
    drawIcon(r, 'pearl', 3, y + 8);
    this.label(r, String(s.pearls), 9, y + 8);
    let leftEnd = 9 + textWidth(String(s.pearls));
    if (s.generation > 1) {
      this.label(r, `GEN ${s.generation}`, leftEnd + 6, y + 8);
      leftEnd += 6 + textWidth(`GEN ${s.generation}`);
    }

    // The tank shows no clock: the day and night of the water, and the fish's own day count, say the time.
    const devW = c.dev ? textWidth('DEV') + 4 : 0;
    const devX = r.w - devW - 3;
    if (c.dev)
      this.button(r, devX, y - 2, devW, 9, () => this.toggle('dev'), this.panel === 'dev', (bx, by, inv) =>
        drawText(r, 'DEV', bx + 2, by + 2, inv ? PAPER : INK),
      );
    if (c.account) {
      const aw = textWidth('ME') + 4;
      const ax = devX - (c.dev ? 5 : 0) - aw;
      this.button(r, ax, y - 2, aw, 9, () => this.onCommand({ kind: 'account' }), false, (bx, by, inv) => drawText(r, 'ME', bx + 2, by + 2, inv ? PAPER : INK));
    }
    // Second row, right to left: the quick flag button, the time speed, the fish's age.
    let x2 = r.w - 3;
    if (c.dev && c.quickFlag) {
      const fw = textWidth('FLAG') + 4;
      x2 -= fw;
      this.button(r, x2, y + 8, fw, 9, () => this.onCommand({ kind: 'dev', action: 'flag' }), false, (bx, by, inv) =>
        drawText(r, 'FLAG', bx + 2, by + 2, inv ? PAPER : INK),
      );
      x2 -= 4;
    }
    if (c.speed !== 1) {
      const sp = `X${c.speed}`;
      x2 -= textWidth(sp);
      this.label(r, sp, x2, y + 10);
      x2 -= 5;
    }
    if (s.fish?.alive) {
      const days = Math.floor((s.simTime - s.fish.bornAt) / 86_400_000);
      // On a narrow screen the age shortens, and then gives way, rather than run into the pearls.
      const age = [`DAY ${days + 1}`, `D${days + 1}`].find((a) => x2 - textWidth(a) >= leftEnd + 5);
      if (age) this.label(r, age, x2 - textWidth(age), y + 10);
    }
  }

  /** Text with a paper outline so it reads over the tank. */
  private label(r: Raster, text: string, x: number, y: number): void {
    for (const [dx, dy] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ])
      drawText(r, text, x + dx, y + dy, PAPER);
    drawText(r, text, x, y, INK);
  }

  // ------------------------------------------------------------ toolbar

  private drawToolbar(r: Raster, c: HudContext): void {
    const items: { icon: string; label: string; active: boolean; fn: () => void; iconOnly?: boolean; blank?: boolean }[] = [
      {
        icon: 'feed',
        label: 'FEED',
        active: this.panel === 'feed' || this.feedMode,
        // One tap feeds: flakes, or the wished food dropped last; a tap while feeding stops.
        fn: () => (this.feedMode ? this.clearModes() : this.panel === 'feed' ? (this.panel = 'none') : this.startFeeding(this.lastFoodIn(c))),
      },
      { icon: 'clean', label: 'CLEAN', active: this.panel === 'clean' || this.trimMode, fn: () => this.toggle('clean') },
      { icon: 'play', label: 'PLAY', active: this.panel === 'play', fn: () => this.toggle('play') },
      {
        icon: 'shop',
        label: 'SHOP',
        active: this.panel === 'shop' || !!this.placing || this.placingStored !== null || this.arranging || this.placingWish !== null || !!this.edit,
        fn: () => this.toggle('shop'),
      },
      { icon: 'kit', label: 'KIT', active: this.panel === 'kit', fn: () => this.toggle('kit') },
    ];
    // The "?" tab shows where Claude can answer, and elsewhere only while the fish has wished things to keep or forget.
    // While the page finds out, and after the "?" has gone, its place is kept blank, so the other buttons stay put.
    const wishTab = c.mind.live || c.world.wishes.length > 0;
    if (wishTab || c.mind.waiting) this.wishSlot = true;
    if (wishTab) items.push({ icon: 'wish', label: '?', active: this.panel === 'wish', fn: () => this.toggle('wish'), iconOnly: true });
    else if (this.wishSlot) items.push({ icon: 'wish', label: '?', active: false, fn: () => undefined, iconOnly: true, blank: true });
    const bh = 22;
    const gap = 2;
    const roomy = items.length * 22 + (items.length - 1) * gap + 4 <= r.w;
    // On a narrow screen each button is as wide as its label needs, so every label keeps a margin.
    const widths = items.map((it) => (roomy ? 22 : it.iconOnly ? 15 : Math.max(15, textWidth(it.label) + 4)));
    const total = widths.reduce((a, b) => a + b, 0) + (items.length - 1) * gap;
    let x = Math.floor((r.w - total) / 2);
    const y = r.h - c.safeBottom - bh - 3;
    items.forEach((it, i) => {
      const bw = widths[i];
      if (it.blank) {
        x += bw + gap;
        return;
      }
      this.button(
        r,
        x,
        y,
        bw,
        bh,
        it.fn,
        it.active,
        (bx, by, inv) => {
          const sz = iconSize(it.icon);
          const fg = inv ? PAPER : INK;
          if (it.iconOnly) drawIcon(r, it.icon, bx + Math.floor((bw - sz.w) / 2), by + Math.floor((bh - sz.h) / 2), fg);
          else {
            drawIcon(r, it.icon, bx + Math.floor((bw - sz.w) / 2), by + 3, fg);
            drawText(r, it.label, bx + Math.floor((bw - textWidth(it.label)) / 2), by + 14, fg);
          }
          // A dot on "?": steady while the fish thinks an offer over, blinking while it wants something and Claude can answer.
          if (it.iconOnly && (c.mind.pending || (c.mind.want && !c.mind.resting && Math.floor(this.time * 2) % 2 === 0))) r.fillRect(bx + bw - 5, by + 2, 3, 3, fg);
        },
        false,
        it.label,
      );
      x += bw + gap;
    });
    this.feedTop = null;
    if (this.feedMode) {
      this.feedTop = y - 2;
      this.drawFoodStrip(r, c, y);
    }
  }

  /** The wished food dropped last, while the fish still has it. */
  private lastFoodIn(c: HudContext): number | null {
    return this.lastFood !== null && c.world.wishes.some((w) => w.id === this.lastFood && w.kind === 'food') ? this.lastFood : null;
  }

  /**
   * While feeding, a strip of foods above the toolbar: flakes, the wished
   * foods last used first, and "?" for the feed page and its question marks.
   */
  /** The top of what feeding shows above the toolbar in this frame (the food strip, or the toolbar itself), where its message goes; null when not feeding. */
  private feedTop: number | null = null;

  private drawFoodStrip(r: Raster, c: HudContext, toolbarY: number): void {
    const foods = c.world.wishes
      .filter((w) => w.kind === 'food')
      .sort((a, b) => (b.lastUsed ?? b.t) - (a.lastUsed ?? a.t))
      .slice(0, 5);
    const chips: { look: number | null; thing?: Look; label: string; page?: boolean; blank?: boolean }[] = [
      { look: null, label: 'chip:flakes' },
      ...foods.map((w) => ({ look: w.id, thing: w, label: `chip:${w.name}` })),
    ];
    // The "?" chip opens the FEED "?" page, which shows where asking does or the fish has wished foods;
    // like the toolbar's "?", its place is kept once it has had one.
    const feedPage = c.mind.live || foods.length > 0;
    if (feedPage || c.mind.waiting) this.wishChip = true;
    if (feedPage) chips.push({ look: null, label: 'chip:?', page: true });
    else if (this.wishChip) chips.push({ look: null, label: 'chip:?', page: true, blank: true });
    const S = 13;
    const G = 2;
    const stripW = chips.length * S + (chips.length - 1) * G;
    let x = Math.floor((r.w - stripW) / 2);
    const y = toolbarY - S - 3;
    this.feedTop = y - 2;
    // The strip and the gaps around its chips take presses, so a tap that misses a chip drops no food.
    this.hit(x - 2, y - 2, stripW + 4, toolbarY - (y - 2), () => undefined);
    for (const chip of chips) {
      if (chip.blank) {
        x += S + G;
        continue;
      }
      const fn = chip.page
        ? () => {
            this.clearModes();
            this.openAtWish = true;
            this.panel = 'feed';
          }
        : () => {
            this.feedLook = chip.look;
            this.lastFood = chip.look;
            this.feedModeUntil = this.time + 8;
          };
      this.button(
        r,
        x,
        y,
        S,
        S,
        fn,
        !chip.page && this.feedLook === chip.look,
        (bx, by, inv) => {
          const fg = inv ? PAPER : INK;
          if (chip.page) drawText(r, '?', bx + Math.floor((S - textWidth('?')) / 2), by + 4, fg);
          else if (chip.thing) this.drawMini(r, chip.thing, bx, by, S, fg, inv ? INK : PAPER);
          else
            for (const [dx, dy] of [
              [4, 4],
              [8, 4],
              [6, 6],
              [4, 8],
              [9, 8],
            ])
              r.seti(bx + dx, by + dy, fg);
        },
        false,
        chip.label,
      );
      x += S + G;
    }
  }

  /**
   * The scoreboard during a game: a dark box where the toolbar sits, so the
   * score reads clearly over the gravel. A ring of marquee lights runs round
   * its border, and in the last five seconds the lights flash together.
   */
  private drawGameBar(r: Raster, g: MiniGame, c: HudContext): void {
    const left = Math.ceil(g.timeLeft);
    // Each part keeps room for its widest likely number, so the box keeps its size as the scores climb.
    // A taught game names its own parts (GOALS, HOOPS, TOGETHER); a target of points shows as 2/5 where it fits.
    const fit = (full: boolean) =>
      (g.board?.() ?? [
        { label: 'TIME', value: String(left), digits: 2 },
        { label: 'YOU', value: String(g.score), digits: Math.max(2, String(g.score).length) },
        { label: 'FISH', value: String(g.fishScore), digits: Math.max(2, String(g.fishScore).length) },
      ]).map((p) => {
        const value = full ? p.value : p.value.replace(/\/\d+$/, '');
        return { label: p.label, value, digits: full ? Math.max(p.digits ?? 2, value.length) : Math.max(2, value.length) };
      });
    const GAP = 11;
    const PAD = 8;
    const measure = (ps: { label: string; digits: number }[]) => ps.map((p) => textWidth(`${p.label} ${'0'.repeat(p.digits)}`));
    let parts = fit(true);
    let slots = measure(parts);
    if (slots.reduce((a, b) => a + b, 0) + GAP * (parts.length - 1) + PAD * 2 > r.w - 4) {
      parts = fit(false);
      slots = measure(parts);
    }
    const inner = slots.reduce((a, b) => a + b, 0) + GAP * (parts.length - 1);
    const w = Math.min(r.w - 4, inner + PAD * 2);
    const h = 22;
    const x0 = Math.floor((r.w - w) / 2);
    const y0 = r.h - c.safeBottom - h - 3;
    this.drawScoreFrame(r, x0, y0, w, h, left <= 5 && left > 0);

    const ty = y0 + Math.floor((h - 5) / 2);
    let x = x0 + Math.floor((w - inner) / 2);
    parts.forEach((p, i) => {
      const text = `${p.label} ${p.value}`;
      drawText(r, text, x + Math.floor((slots[i] - textWidth(text)) / 2), ty, INK);
      x += slots[i];
      if (i < parts.length - 1) {
        // A dotted divider between the parts of the score.
        const dx = x + Math.floor(GAP / 2);
        for (let yy = ty - 1; yy <= ty + 5; yy += 2) r.seti(dx, yy, INK);
        x += GAP;
      }
    });
  }

  /** The dark box of the score and of the lesson bar: a margin, a frame with cut corners, and the marquee lights. */
  private drawScoreFrame(r: Raster, x0: number, y0: number, w: number, h: number, hurry: boolean): void {
    // A dark margin keeps the frame apart from the gravel round it.
    r.fillRect(x0 - 1, y0 - 1, w + 2, h + 2, PAPER);
    // The frame, with its corners cut so it reads as a rounded box.
    r.rect(x0, y0, w, h, INK);
    for (const [cx, cy, dx, dy] of [
      [x0, y0, 1, 1],
      [x0 + w - 1, y0, -1, 1],
      [x0, y0 + h - 1, 1, -1],
      [x0 + w - 1, y0 + h - 1, -1, -1],
    ]) {
      r.seti(cx, cy, PAPER);
      r.seti(cx + dx, cy + dy, INK);
    }
    this.drawMarquee(r, x0 + 2, y0 + 2, w - 4, h - 4, hurry);
  }

  /**
   * The lesson bar, where the toolbar sits, in the score box's style: the time left, a large
   * REWARD button with a pip for each treat left, and END. REWARD takes presses over the whole
   * height of the bar, so it is easy to hit on a phone.
   */
  private drawLessonBar(r: Raster, g: MiniGame, c: HudContext): void {
    const left = Math.ceil(g.timeLeft);
    const h = 22;
    const w = Math.min(r.w - 4, 150);
    const x0 = Math.floor((r.w - w) / 2);
    const y0 = r.h - c.safeBottom - h - 3;
    this.drawScoreFrame(r, x0, y0, w, h, left <= 5 && left > 0);
    // The time, stacked: TIME over its number.
    const tx = x0 + 6;
    drawText(r, 'TIME', tx, y0 + 5, INK);
    const num = String(left);
    drawText(r, num, tx + Math.floor((textWidth('TIME') - textWidth(num)) / 2), y0 + 12, INK);
    // END on the right.
    const ew = textWidth('END') + 6;
    const ex = x0 + w - ew - 5;
    this.button(r, ex, y0 + 4, ew, h - 8, () => this.onCommand({ kind: 'end-lesson' }), false, (bx, by, inv) => drawText(r, 'END', bx + 3, by + Math.floor((h - 8 - 5) / 2), inv ? PAPER : INK), false, 'END');
    // REWARD between them: dark, and light while pressed.
    const rx = tx + textWidth('TIME') + 5;
    const rw = ex - 4 - rx;
    const ry = y0 + 3;
    const rh = h - 6;
    const treats = c.teach.treatsLeft ?? 0;
    const pressed = this.isPressed(rx, y0);
    const bg = pressed ? PAPER : INK;
    const fg = pressed ? INK : PAPER;
    r.fillRect(rx, ry, rw, rh, bg);
    r.rect(rx, ry, rw, rh, INK);
    const label = treats > 0 ? 'REWARD' : 'NO TREATS';
    drawText(r, label, rx + Math.floor((rw - textWidth(label)) / 2), ry + 3, fg);
    // A pip for each treat: filled while it is left.
    const pip = 4;
    const pips = TREATS_PER_LESSON * pip - 2;
    const px = rx + Math.floor((rw - pips) / 2);
    for (let i = 0; i < TREATS_PER_LESSON; i++) {
      if (i < treats) r.fillRect(px + i * pip, ry + 11, 2, 2, fg);
      else r.seti(px + i * pip, ry + 12, fg);
    }
    this.hit(rx, y0, rw, h, () => this.onCommand({ kind: 'reward' }), 'REWARD');
  }

  /** A line of guidance at the top while a lesson or a taught game runs, in the banner's style. */
  private drawHint(r: Raster, c: HudContext, text: string): void {
    let y = this.bannerBottom ?? c.safeTop + 22;
    for (const line of wrap(text, r.w - 16)) {
      const x = Math.floor((r.w - textWidth(line)) / 2);
      r.fillRect(x - 2, y - 2, textWidth(line) + 4, CHAR_H + 3, INK);
      drawText(r, line, x, y, PAPER);
      y += CHAR_H + 3;
    }
    this.bannerBottom = y + 2;
  }

  /** Bulbs every other pixel round a rectangle, two lit in three, chasing clockwise, or all flashing at once when `hurry`, with a bubble in each corner. */
  private drawMarquee(r: Raster, x: number, y: number, w: number, h: number, hurry: boolean): void {
    const ring: [number, number][] = [];
    for (let i = 0; i < w - 1; i += 2) ring.push([x + i, y]);
    for (let j = 0; j < h - 1; j += 2) ring.push([x + w - 1, y + j]);
    for (let i = w - 1; i > 0; i -= 2) ring.push([x + i, y + h - 1]);
    for (let j = h - 1; j > 0; j -= 2) ring.push([x, y + j]);
    const step = Math.floor(this.time * 8);
    const flashOn = Math.floor(this.time * 4) % 2 === 0;
    ring.forEach(([px, py], k) => {
      const lit = hurry ? flashOn : (((k - step) % 3) + 3) % 3 !== 0;
      if (lit) r.seti(px, py, INK);
    });
    // A small bubble sits in each corner of the ring.
    for (const [cx, cy] of [
      [x + 1, y + 1],
      [x + w - 2, y + 1],
      [x + 1, y + h - 2],
      [x + w - 2, y + h - 2],
    ]) {
      r.fillRect(cx - 1, cy - 1, 3, 3, PAPER);
      for (const [dx, dy] of [
        [0, -1],
        [-1, 0],
        [1, 0],
        [0, 1],
      ])
        r.seti(cx + dx, cy + dy, INK);
    }
  }

  private button(
    r: Raster,
    x: number,
    y: number,
    w: number,
    h: number,
    fn: () => void,
    active: boolean,
    content: (x: number, y: number, inverted: boolean) => void,
    disabled = false,
    label?: string,
  ): void {
    const inv = active || this.isPressed(x, y);
    r.fillRect(x, y, w, h, inv ? INK : PAPER);
    r.rect(x, y, w, h, INK);
    content(x, y, inv);
    if (disabled) for (let yy = y + 1; yy < y + h - 1; yy++) for (let xx = x + 1; xx < x + w - 1; xx++) if ((xx + yy) % 2 === 0) r.seti(xx, yy, inv ? INK : PAPER);
    if (!disabled) this.hit(x, y, w, h, fn, label);
  }

  private toggle(p: PanelId): void {
    this.clearModes();
    this.panel = this.panel === p ? 'none' : p;
  }

  /**
   * A wished thing small, centred in a square: a drawing rasterised to fit, a
   * sprite at twice its size when it fits, shrunk when it is too big. Its
   * light shows in `fg` and its dark in `bg`, which swap on a pressed button.
   */
  private drawMini(r: Raster, look: Look, x: number, y: number, size: number, fg: Pixel, bg: Pixel, frame = 0): void {
    const { rows, px } = fitLook(look, size - 3, 2, false, frame);
    const { w, h } = rowsSize(rows);
    drawRows(r, rows, x + Math.floor((size - w * px) / 2), y + Math.floor((size - h * px) / 2), px, fg, bg);
  }

  /**
   * The placing controls: what is being placed and how to move it at the top, with - and + to
   * resize it, PLACE and a close button; at the bottom, above the toolbar, a small curved arrow
   * that turns it, a step a press on either end and freely while the press drags along it.
   */
  private drawEditor(r: Raster, c: HudContext, e: DecorEdit): void {
    const cmd = (action: EditAction) => () => this.onCommand({ kind: 'edit', action });
    let y = c.safeTop + 22;
    const head = e.origin === 'existing' ? `${e.name}: DRAG IT TO MOVE IT` : `${e.name}: DRAG IT WHERE IT SHOULD GO`;
    for (const line of wrap(head, r.w - 16)) {
      const x = Math.floor((r.w - textWidth(line)) / 2);
      r.fillRect(x - 2, y - 2, textWidth(line) + 4, CHAR_H + 3, INK);
      drawText(r, line, x, y, PAPER);
      y += CHAR_H + 3;
    }
    y += 2;
    const bh = 13;
    const word = (text: string) => (bx: number, by: number, inv: boolean) => drawText(r, text, bx + 3, by + 3, inv ? PAPER : INK);
    const pm = (plus: boolean) => (bx: number, by: number, inv: boolean) => {
      const v = inv ? PAPER : INK;
      r.fillRect(bx + 3, by + 6, 7, 1, v);
      if (plus) r.fillRect(bx + 6, by + 3, 1, 7, v);
    };
    const size = e.draft.size ?? 1;
    const parts: { w: number; draw: (x: number) => void }[] = [
      { w: 13, draw: (x) => this.button(r, x, y, 13, bh, cmd('smaller'), false, pm(false), e.fixed || size <= e.sizeMin + 1e-6, 'SMALLER') },
      { w: 13, draw: (x) => this.button(r, x, y, 13, bh, cmd('bigger'), false, pm(true), e.fixed || size >= 2.5 - 1e-6, 'BIGGER') },
    ];
    if (e.origin === 'existing') parts.push({ w: textWidth('TAKE OUT') + 6, draw: (x) => this.button(r, x, y, textWidth('TAKE OUT') + 6, bh, cmd('take-out'), false, word('TAKE OUT'), false, 'TAKE OUT') });
    parts.push({ w: textWidth('PLACE') + 6, draw: (x) => this.button(r, x, y, textWidth('PLACE') + 6, bh, cmd('place'), false, word('PLACE'), false, 'PLACE') });
    parts.push({ w: 13, draw: (x) => this.button(r, x, y, 13, bh, cmd('cancel'), false, (bx, by, inv) => drawIcon(r, 'close', bx + 4, by + 4, inv ? PAPER : INK), false, 'CANCEL') });
    const gap = 3;
    let x = Math.floor((r.w - (parts.reduce((a, p) => a + p.w, 0) + gap * (parts.length - 1))) / 2);
    for (const p of parts) {
      p.draw(x);
      x += p.w + gap;
    }
    this.bannerBottom = y + bh + 4;
    if (e.fixed) return;
    // The turning arrow, small, just above the toolbar: an arc with a head at each end.
    const aw = 25;
    const ah = 9;
    const ax = Math.floor((r.w - aw) / 2);
    const ay = r.h - c.safeBottom - 22 - 3 - ah - 4;
    r.fillRect(ax - 1, ay - 1, aw + 2, ah + 2, PAPER);
    const v = INK;
    for (let i = 3; i <= aw - 4; i++) {
      const t = (i - aw / 2) / (aw / 2 - 3);
      r.seti(ax + i, ay + 2 + Math.round(t * t * 4), v);
    }
    // A head at each end of the arc, a small v pointing down along it.
    for (const ex of [ax + 3, ax + aw - 4]) for (let k = -2; k <= 2; k++) r.seti(ex + k, ay + 6 - Math.abs(k), v);
    const turn = (dir: -1 | 1) => () => {
      this.onCommand({ kind: 'edit', action: dir < 0 ? 'turn-left' : 'turn-right' });
      if (this.edit) this.edit.turning = { ux: this.pressX, angle: this.edit.draft.angle ?? 0 };
    };
    this.hit(ax - 4, ay - 4, Math.ceil(aw / 2) + 4, ah + 8, turn(-1), 'TURN LEFT');
    this.hit(ax + Math.ceil(aw / 2), ay - 4, Math.floor(aw / 2) + 4, ah + 8, turn(1), 'TURN RIGHT');
  }

  private drawBanner(r: Raster, c: HudContext): void {
    let text = '';
    const s = c.world;
    const wished = (id: number | null | undefined) => (id === null || id === undefined ? undefined : s.wishes.find((w) => w.id === id));
    // Where a thing will go: a thing hangs on the back glass; a cave or a home stands at the back, wherever it is tapped.
    const GRAVEL = 'TAP THE FRONT GRAVEL, OR THE FLOOR BEHIND IT FOR THE BACK';
    const GLASS = 'TAP THE BACK GLASS WHERE IT SHOULD HANG';
    const BACK = 'TAP WHERE IT SHOULD STAND AT THE BACK';
    const whereFor = (kind: string, item: WishItem | undefined): string =>
      item?.kind === 'thing' ? GLASS : kind === 'cave' || item?.sprite.some((row) => row.includes('o')) || coralAtBack(item) ? BACK : GRAVEL;
    if (this.feedMode) text = this.feedLook !== null ? `TAP THE WATER TO DROP ${wished(this.feedLook)?.name ?? 'FOOD'}` : 'TAP THE WATER TO DROP FOOD';
    else if (this.placingWish !== null) text = whereFor('wish', wished(this.placingWish));
    else if (this.trimMode) text = 'TAP A PLANT TO TRIM IT';
    else if (this.placingStored !== null) {
      const item = s.stored[this.placingStored];
      text = item ? whereFor(item.kind, item.kind === 'wish' ? wished(item.wishId) : undefined) : GRAVEL;
    } else if (this.placing) text = GRAVEL;
    else if (this.movingBottle) text = 'TAP THE GRAVEL WHERE THE BOTTLE SHOULD LIE';
    else if (this.arranging) text = 'TAP A ROCK, THE CAVE OR A WISHED THING TO MOVE, RESIZE OR TURN IT, A PLANT TO TAKE IT OUT, OR THE BOTTLE TO MOVE IT';
    if (!text) return;
    const lines = wrap(text, r.w - 16);
    if (this.feedMode && this.feedTop !== null) {
      // Feeding, the message sits just above the foods to choose from, out of the water the food falls through.
      let fy = this.feedTop - 3 - lines.length * (CHAR_H + 3);
      for (const line of lines) {
        const x = Math.floor((r.w - textWidth(line)) / 2);
        r.fillRect(x - 2, fy - 2, textWidth(line) + 4, CHAR_H + 3, INK);
        drawText(r, line, x, fy, PAPER);
        fy += CHAR_H + 3;
      }
      return;
    }
    let y = c.safeTop + 22;
    for (const line of lines) {
      const x = Math.floor((r.w - textWidth(line)) / 2);
      r.fillRect(x - 2, y - 2, textWidth(line) + 4, CHAR_H + 3, INK);
      drawText(r, line, x, y, PAPER);
      y += CHAR_H + 3;
    }
    const cx = r.w - 14;
    this.button(r, cx, y + 2, 11, 9, () => this.clearModes(), false, (bx, by, inv) => drawIcon(r, 'close', bx + 3, by + 2, inv ? PAPER : INK));
    // Toasts start under the banner and its close button, however many lines the banner wraps to.
    this.bannerBottom = y + 14;
  }

  private drawToasts(r: Raster, c: HudContext, overPanel: boolean): void {
    this.toasts = this.toasts.filter((t) => t.until > this.time);
    if (overPanel) {
      // Over a panel, toasts sit in the top bar, newest first, above the panel's title and CLOSE; an older one
      // shows there only where it fits, and the rest wait until the panel closes, so nothing the owner uses is hidden.
      const top = this.panelTop ?? c.safeTop + 21;
      const step = CHAR_H + 3;
      // A toast drawn over controls takes the press meant for what it hides: a tap on it puts it away.
      const block = (toast: { text: string; until: number }, lines: string[], from: number): number => {
        let y = from;
        const w = Math.max(...lines.map((l) => textWidth(l))) + 4;
        for (const line of lines) {
          const x = Math.floor((r.w - textWidth(line)) / 2);
          r.fillRect(x - 2, y - 2, textWidth(line) + 4, step, INK);
          drawText(r, line, x, y, PAPER);
          y += step;
        }
        this.hit(Math.floor((r.w - w) / 2), from - 2, w, y - from, () => (this.toasts = this.toasts.filter((t) => t !== toast)));
        return y + 1;
      };
      let y = c.safeTop + 3;
      for (let i = this.toasts.length - 1; i >= 0; i--) {
        const toast = this.toasts[i];
        const lines = wrap(toast.text, r.w - 12);
        if (y + lines.length * step - 2 > top) {
          // The newest toast, too long for the room above a tall panel, sits over the toolbar instead, so the
          // panel's title and CLOSE stay in view; over the compact report, which covers the toolbar, it sits in
          // the middle of the report's body, clear of its head and MORE. Older ones wait until the panel closes.
          if (i === this.toasts.length - 1) {
            const body = this.panelBody;
            const at = body ? Math.max(body.top + 2, Math.floor((body.top + body.bottom - lines.length * step) / 2)) : r.h - c.safeBottom - 1 - lines.length * step;
            block(toast, lines, at);
          }
          break;
        }
        y = block(toast, lines, y);
      }
      return;
    }
    let y = this.bannerBottom ?? c.safeTop + 24;
    for (const t of this.toasts) {
      for (const line of wrap(t.text, r.w - 12)) {
        this.label(r, line, Math.floor((r.w - textWidth(line)) / 2), y);
        y += CHAR_H + 2;
      }
      y += 2;
    }
  }

  // ------------------------------------------------------------ panels

  private drawPanel(r: Raster, c: HudContext): void {
    const s = c.world;
    let title = '';
    let rows: Row[] = [];
    switch (this.panel) {
      case 'feed':
        title = 'FEED';
        rows.push({ text: 'DROP FLAKES', onClick: () => this.startFeeding(null) });
        for (const w of s.wishes.filter((x) => x.kind === 'food')) rows.push({ text: `DROP ${w.name}`, onClick: () => this.startFeeding(w.id) });
        rows.push({ text: 'THEN TAP THE WATER WHERE THE FOOD SHOULD FALL. TWO MEALS A DAY KEEP THE FISH FED.', gap: true });
        this.wishPage(rows, c, 'food');
        break;
      case 'wish': {
        title = '?';
        const m = c.mind;
        if (!s.wishes.length) this.forgetting = false;
        const toggleForget = () => {
          this.forgetting = !this.forgetting;
          this.page = 0;
        };
        // While forgetting, the crossed-out things come first, so a thing forgotten moves nothing above them.
        if (this.forgetting && s.wishes.length) {
          rows.push({ text: 'DONE FORGETTING', onClick: toggleForget });
          rows.push({ text: 'TAP A THING TO FORGET IT. ONE IN THE TANK HAS TO COME OUT FIRST.', gap: true });
          rows.push({
            text: '',
            grid: s.wishes.map((w) => ({ look: w, locked: false, cross: true, label: `forget:${w.name}`, onClick: () => this.onCommand({ kind: 'forget-wish', id: w.id }) })),
          });
        }
        if (m.live) {
          if (m.pending) rows.push({ text: 'STOP ASKING', onClick: () => this.onCommand({ kind: 'stop-asking' }) });
          else if (m.canAsk && !m.full)
            rows.push({ text: m.want ? 'OFFER THE FISH WHAT IT WANTS' : 'ASK THE FISH FOR SOMETHING', onClick: () => this.onCommand({ kind: 'ask-wish', page: null }) });
          else rows.push({ text: m.full ? 'THE "?" PAGES ARE FULL. FORGET SOMETHING TO ASK AGAIN.' : m.why, gap: true });
        }
        const things = this.wishCells(c, 'thing');
        if (things.length) {
          rows.push({ text: '', grid: things });
          rows.push({ text: 'WHAT IS NOT FOOD, DECORATION OR A GAME LANDS HERE: A SCREEN, A SIGN, ONE DAY A PLACE TO SHARE LINKS.', gap: true });
        }
        if (s.wishes.length && !this.forgetting) rows.push({ text: 'FORGET A WISHED THING', onClick: toggleForget });
        const log = s.wishLog.slice(-4).reverse();
        if (log.length) {
          rows.push({ text: 'LATELY' });
          for (const e of log) rows.push({ text: `${e.answer === 'unclear' ? 'UNCLEAR' : e.accepted ? 'YES' : 'NO'}: ${e.asked.toUpperCase()}`, gap: true });
        }
        if (m.label && m.canAsk) rows.push({ text: m.label, gap: true });
        break;
      }
      case 'clean':
        title = 'CLEAN';
        rows = [
          { text: 'CHANGE 30% OF THE WATER', onClick: () => this.command({ kind: 'water' }) },
          { text: 'VACUUM THE GRAVEL', onClick: () => this.command({ kind: 'vacuum' }) },
          { text: 'WIPE THE GLASS', onClick: () => this.command({ kind: 'wipe' }) },
          {
            text: 'TRIM PLANTS',
            onClick: () => {
              this.clearModes();
              this.trimMode = true;
              this.panel = 'none';
              this.onCommand({ kind: 'trim-mode' });
            },
          },
        ];
        break;
      case 'play': {
        title = 'PLAY';
        const alive = !!s.fish?.alive;
        const name = s.fish?.name ? s.fish.name.toUpperCase() : 'YOUR FISH';
        const page = GAMES.filter((g) => g.page);
        for (const g of GAMES.filter((x) => !x.page)) {
          rows.push({
            text: g.title,
            value: g.available ? '' : 'SOON',
            disabled: !g.available || !alive,
            onClick: g.available ? () => this.command({ kind: 'start-game', id: g.id }) : undefined,
          });
          rows.push({ text: g.blurb, gap: true });
        }
        // The games taught to the fish, once it is getting them.
        for (const tg of s.taught.filter(playable)) {
          rows.push({ text: tg.name, disabled: !alive, onClick: () => this.command({ kind: 'teach-play', id: tg.id }), label: `play:${tg.name}` });
          rows.push({ text: `A GAME YOU TAUGHT ${name}. ${stageSentence(name, tg.skill)}`, gap: true });
        }
        for (const g of page) {
          rows.push({ text: g.title, disabled: !g.available || !alive, onClick: g.available ? () => this.openTeach() : undefined });
          rows.push({ text: g.blurb, gap: true });
        }
        if (!alive) rows.push({ text: 'GAMES NEED A LIVING FISH.', gap: true });
        this.wishPage(rows, c, 'game');
        break;
      }
      case 'teach':
        title = 'TEACH A GAME';
        rows = this.teachRows(c);
        break;
      case 'make':
        title = 'MAKE A GAME';
        rows = this.makeRows(c);
        break;
      case 'parts':
        rows = this.partsRows(c);
        title = this.partsTitle(c);
        break;
      case 'shop':
        title = `SHOP - ${s.pearls} PEARLS`;
        rows.push({
          text: 'TAKE SOMETHING OUT',
          onClick: () => {
            this.clearModes();
            this.arranging = true;
            this.panel = 'none';
          },
        });
        s.stored.forEach((item, index) =>
          rows.push({
            text: `PLACE ${itemLabel(s, item)}`,
            value: 'FREE',
            onClick: () => {
              this.clearModes();
              this.placingStored = index;
              this.panel = 'none';
            },
          }),
        );
        for (const item of SHOP_ITEMS) {
          if (item.id === 'tank') {
            const price = nextTankPrice(s);
            const next = TANK_TIERS[s.tankTier + 1];
            rows.push({
              text: next ? `${next.name} TANK` : 'LARGEST TANK',
              value: price === null ? '-' : String(price),
              disabled: price === null || s.pearls < price,
              onClick: price === null ? undefined : () => this.command({ kind: 'buy', id: 'tank' }),
            });
            continue;
          }
          rows.push({
            text: item.label,
            value: String(item.price),
            disabled: s.pearls < item.price,
            onClick: () => {
              if (item.place) {
                this.clearModes();
                this.placing = item.id;
                this.panel = 'none';
              } else this.command({ kind: 'buy', id: item.id });
            },
          });
        }
        rows.push({ text: 'EARN PEARLS BY CARING FOR THE TANK AND PLAYING.', gap: true });
        this.wishPage(rows, c, 'decor');
        break;
      case 'kit':
        title = 'WATER TEST';
        rows = this.kitRows(s, c);
        break;
      case 'dev':
        title = 'DEVELOPER';
        rows = this.devRows(c);
        break;
      case 'report':
        this.drawReport(r, c);
        return;
      case 'result':
        title = this.result?.title ?? 'BUBBLE TAP';
        if (this.result) {
          const res = this.result;
          rows = res.lines.map((l) => ({ text: l, gap: res.pearls === null }));
          if (res.pearls !== null) rows.push({ text: `+${res.pearls} PEARLS` });
          rows.push({ text: 'OK', onClick: () => (this.panel = res.after ?? 'none') });
        }
        break;
      case 'away':
        title = 'WHILE YOU WERE AWAY';
        if (this.away) {
          rows.push({ text: `${formatDuration(this.away.seconds)} PASSED IN THE TANK.` });
          for (const e of this.away.events.slice(-7)) rows.push({ text: e, gap: true });
          rows.push({ text: 'OK', onClick: () => (this.panel = 'none') });
        }
        break;
    }
    this.renderPanel(r, c, title, rows);
  }

  private command(cmd: HudCommand): void {
    this.panel = cmd.kind === 'start-game' || cmd.kind === 'teach-lesson' || cmd.kind === 'teach-play' ? 'none' : this.panel;
    this.onCommand(cmd);
  }

  /** Opens the TEACH page, from the PLAY page or after a lesson. */
  openTeach(): void {
    this.clearModes();
    this.forgettingGames = false;
    this.panel = 'teach';
  }

  /**
   * The TEACH page: each game with its stage in words, a LESSON for each and PLAY once the fish is
   * getting it, then MAKE A GAME; FORGET A GAME makes room. It ends with how many lessons suit a day.
   */
  private teachRows(c: HudContext): Row[] {
    const s = c.world;
    const rows: Row[] = [];
    const alive = !!s.fish?.alive;
    const name = s.fish?.name ? s.fish.name.toUpperCase() : 'YOUR FISH';
    if (!s.taught.length) this.forgettingGames = false;
    if (!s.taught.length)
      rows.push({ text: `MAKE A GAME, THEN TEACH IT TO ${name} IN SHORT LESSONS: TAP REWARD WHEN IT DOES THE RIGHT THING OR COMES CLOSE.`, gap: true });
    for (const tg of s.taught) {
      rows.push({ text: `${tg.name}: ${stageWords(tg.skill)}` });
      if (this.forgettingGames) {
        rows.push({ text: 'FORGET IT', onClick: () => this.onCommand({ kind: 'forget-game', id: tg.id }), label: `forget:${tg.name}` });
        continue;
      }
      rows.push({ text: 'LESSON', disabled: !alive, onClick: () => this.command({ kind: 'teach-lesson', id: tg.id }), label: `lesson:${tg.name}` });
      if (playable(tg)) rows.push({ text: 'PLAY', disabled: !alive, onClick: () => this.command({ kind: 'teach-play', id: tg.id }), label: `play:${tg.name}` });
    }
    const toggle = () => {
      this.forgettingGames = !this.forgettingGames;
      this.setPage(0);
    };
    if (this.forgettingGames) rows.push({ text: 'DONE FORGETTING', onClick: toggle });
    else {
      const full = s.taught.length >= TAUGHT_LIMIT;
      rows.push({
        text: 'MAKE A GAME',
        disabled: full || !alive,
        onClick: () => {
          this.panel = 'make';
        },
      });
      if (full) rows.push({ text: `${name} KEEPS ${TAUGHT_LIMIT} GAMES. FORGET ONE TO MAKE ANOTHER.`, gap: true });
      if (s.taught.length) rows.push({ text: 'FORGET A GAME', onClick: toggle });
    }
    if (!alive) rows.push({ text: 'TEACHING NEEDS A LIVING FISH.', gap: true });
    else if (s.taught.length)
      rows.push({
        text: (s.ledger.lessonsToday ?? 0) >= FRESH_LESSONS ? `${name} HAS HAD ITS LESSONS TODAY. ANOTHER WOULD STRESS IT.` : 'A LESSON LASTS A MINUTE AND A HALF. UP TO THREE A DAY TEACH BEST.',
        gap: true,
      });
    return rows;
  }

  /** MAKE A GAME: from the parts menus always, and in words where the fish's mind can answer. */
  private makeRows(c: HudContext): Row[] {
    const s = c.world;
    const rows: Row[] = [];
    const name = s.fish?.name ? s.fish.name.toUpperCase() : 'YOUR FISH';
    rows.push({
      text: 'PICK THE PARTS',
      onClick: () => {
        this.draft = { step: 0 };
        this.setPage(0);
        this.panel = 'parts';
      },
    });
    rows.push({ text: 'CHOOSE A TOY, WHAT YOU DO AND HOW IT ENDS, THEN NAME IT.', gap: true });
    if (c.teach.pending) {
      rows.push({ text: `${name} IS THINKING IT OVER.`, gap: true });
      rows.push({ text: 'STOP ASKING', onClick: () => this.onCommand({ kind: 'stop-describing' }) });
    } else if (c.teach.canDescribe && c.mind.live && c.mind.canAsk) {
      rows.push({ text: 'DESCRIBE IT', onClick: () => this.onCommand({ kind: 'describe-game' }) });
      rows.push({ text: `TELL ${name} THE GAME IN YOUR OWN WORDS. IT DECIDES WHETHER IT WANTS TO LEARN IT.`, gap: true });
    }
    rows.push({ text: 'BACK', onClick: () => (this.panel = 'teach') });
    return rows;
  }

  /** The steps of the parts menus: the look only where the fish has wished for something to play with. */
  private partsSteps(c: HudContext): ('toy' | 'look' | 'role' | 'end')[] {
    return c.world.wishes.some((w) => w.kind === 'game') ? ['toy', 'look', 'role', 'end'] : ['toy', 'role', 'end'];
  }

  private partsTitle(c: HudContext): string {
    const steps = this.partsSteps(c);
    return `MAKE A GAME ${Math.min(this.draft.step, steps.length - 1) + 1}/${steps.length}`;
  }

  /**
   * One page of the parts menus: the toy, its look, what the owner does, how it ends. The last
   * choice asks for a name, in the sheet. BACK steps back. The parts chosen so far head the page.
   */
  private partsRows(c: HudContext): Row[] {
    const s = c.world;
    const rows: Row[] = [];
    const d = this.draft;
    const steps = this.partsSteps(c);
    const at = Math.max(0, Math.min(d.step, steps.length - 1));
    const step = steps[at];
    const name = s.fish?.name ? s.fish.name.toUpperCase() : 'YOUR FISH';
    const looks = s.wishes.filter((w) => w.kind === 'game');
    const next = () => {
      this.setPage(0);
      if (at + 1 < steps.length) d.step = at + 1;
      else if (d.toy && d.role && d.end) {
        const parts: GameParts = { toy: d.toy, role: d.role, end: d.end, ...(d.look !== undefined && d.look !== null ? { look: d.look } : {}) };
        this.onCommand({ kind: 'name-game', parts });
      }
    };
    const back = () => {
      this.setPage(0);
      if (at === 0) this.panel = 'make';
      else d.step = at - 1;
    };
    const so = [
      at > 0 && d.toy ? TOY_WORDS[d.toy].title : null,
      at > steps.indexOf('look') && steps.includes('look') ? (d.look ? `LOOKS LIKE THE ${looks.find((w) => w.id === d.look)?.name ?? 'TOY'}` : null) : null,
      at > steps.indexOf('role') && d.toy && d.role ? ROLE_WORDS[d.toy][d.role]?.title ?? null : null,
    ].filter((x): x is string => !!x);
    if (so.length) rows.push({ text: `${so.join(', ')}.`, gap: true });
    switch (step) {
      case 'toy':
        rows.push({ text: `WHAT ${name} PLAYS WITH` });
        for (const toy of TOYS) {
          rows.push({
            text: TOY_WORDS[toy].title,
            label: `toy:${toy}`,
            onClick: () => {
              if (d.toy !== toy) d.role = undefined;
              d.toy = toy;
              next();
            },
          });
          rows.push({ text: TOY_WORDS[toy].does, gap: true });
        }
        break;
      case 'look':
        rows.push({ text: 'HOW THE TOY LOOKS' });
        rows.push({
          text: 'AS IT IS',
          label: 'look:none',
          onClick: () => {
            d.look = null;
            next();
          },
        });
        rows.push({
          text: '',
          grid: looks.map((w) => ({
            look: w,
            locked: false,
            label: `look:${w.name}`,
            onClick: () => {
              d.look = w.id;
              next();
            },
          })),
        });
        rows.push({ text: 'OR LIKE SOMETHING IT WISHED TO PLAY WITH.', gap: true });
        break;
      case 'role': {
        const toy = d.toy ?? 'ball';
        rows.push({ text: 'WHAT YOU DO' });
        for (const role of ROLES[toy]) {
          const words = ROLE_WORDS[toy][role];
          rows.push({
            text: words?.title ?? role.toUpperCase(),
            label: `role:${role}`,
            onClick: () => {
              d.role = role;
              next();
            },
          });
          if (words) rows.push({ text: words.does, gap: true });
        }
        break;
      }
      case 'end':
        rows.push({ text: 'HOW IT ENDS' });
        for (const end of ENDS)
          rows.push({
            text: END_WORDS[end],
            label: `end:${end}`,
            onClick: () => {
              d.end = end;
              next();
            },
          });
        rows.push({ text: 'THEN YOU NAME IT.', gap: true });
        break;
    }
    rows.push({ text: 'BACK', onClick: back });
    return rows;
  }

  private kitRows(s: WorldState, c: HudContext): Row[] {
    const w = s.water;
    const tier = tankTier(s);
    const h = hourOfDay(s);
    // One row: OFF, LOW, MEDIUM, HIGH, and a tap moves to the next. The ME page sets each kind of sound on its own.
    const sound: Row[] = c.sound === undefined ? [] : [{ text: 'SOUND', value: c.sound, onClick: () => this.onCommand({ kind: 'sound' }) }];
    return [
      { text: 'AMMONIA', value: `${fmtNum(w.ammonia)} ${level(w.ammonia, 0.15, 0.25)}`, bar: clamp01(w.ammonia / 1) },
      { text: 'NITRITE', value: `${fmtNum(w.nitrite)} ${level(w.nitrite, 0.3, 0.5)}`, bar: clamp01(w.nitrite / 1.5) },
      { text: 'NITRATE', value: `${fmtNum(w.nitrate, 0)} ${level(w.nitrate, 30, 50)}`, bar: clamp01(w.nitrate / 100) },
      { text: 'ALGAE', value: `${Math.round(w.algae * 100)}% ${level(w.algae, 0.2, 0.4)}`, bar: clamp01(w.algae) },
      { text: 'DEBRIS', value: `${fmtNum(w.detritus, 1)}`, bar: clamp01(w.detritus / (tier.volume * 0.03)) },
      { text: 'TEMPERATURE', value: `${w.temperature.toFixed(0)}C` },
      { text: 'LIGHT', value: h >= 8 && h < 20 ? 'ON 08-20' : 'OFF 20-08' },
      { text: 'TANK', value: `${tier.name} ${tier.volume}L` },
      { text: 'PLANT COVER', value: `${Math.round(plantCover(s) * 100)}%` },
      ...sound,
    ];
  }

  private devRows(c: HudContext): Row[] {
    const s = c.world;
    const rows: Row[] = [];
    rows.push({ text: 'OPEN THE REPORT', onClick: () => this.openReport() });
    rows.push({ text: 'FLAG THIS MOMENT', value: c.flagCount ? String(c.flagCount) : '', onClick: () => this.onCommand({ kind: 'dev', action: 'flag' }) });
    rows.push({ text: 'EXPORT THE REPORT AS TEXT', onClick: () => this.onCommand({ kind: 'dev', action: 'export' }) });
    rows.push({ text: 'EXPORT THE SAVE FILE', onClick: () => this.onCommand({ kind: 'dev', action: 'export-save' }) });
    rows.push({
      text: `QUICK FLAG BUTTON ${c.quickFlag ? 'ON' : 'OFF'}`,
      onClick: () => this.onCommand({ kind: 'dev', action: 'quick-flag' }),
    });
    rows.push({
      text: `TIME ${SPEEDS.map((v) => (v === c.speed ? `[${v}]` : `${v}`)).join(' ')}`,
      onClick: () => {
        const i = SPEEDS.indexOf(c.speed);
        this.onCommand({ kind: 'speed', value: SPEEDS[(i + 1) % SPEEDS.length] });
      },
    });
    rows.push({ text: 'HATCH THE EGG NOW', onClick: () => this.onCommand({ kind: 'dev', action: 'hatch' }), disabled: !s.egg });
    rows.push({ text: 'ADD 5 GROWTH POINTS', onClick: () => this.onCommand({ kind: 'dev', action: 'grow' }), disabled: !s.fish?.alive });
    rows.push({
      text: `AUTO CARE ${s.debug.autoCare ? 'ON' : 'OFF'}`,
      onClick: () => this.onCommand({ kind: 'dev', action: 'autocare' }),
    });
    rows.push({
      text: `FULL ENRICHMENT ${s.debug.enrichmentOverride !== null ? 'ON' : 'OFF'}`,
      onClick: () => this.onCommand({ kind: 'dev', action: 'enrich' }),
    });
    rows.push({
      text: `WISHES BEFORE THE MIND WAKES ${s.debug.wishesEarly ? 'ON' : 'OFF'}`,
      onClick: () => this.onCommand({ kind: 'dev', action: 'wishes-early' }),
    });
    if (c.mind.label) rows.push({ text: c.mind.label, gap: true });
    rows.push({ text: 'FOUL THE WATER', onClick: () => this.onCommand({ kind: 'dev', action: 'dirty' }) });
    rows.push({ text: 'KILL THE FISH', onClick: () => this.onCommand({ kind: 'dev', action: 'kill' }), disabled: !s.fish?.alive });
    rows.push({ text: 'START A NEW TANK', onClick: () => this.onCommand({ kind: 'dev', action: 'reset' }) });
    const fish = s.fish;
    if (fish) {
      const comfort = comfortOf(s);
      const e = enrichmentOf(s, comfort);
      rows.push({ text: 'LENGTH / GROWTH', value: `${lengthFor(fish.growth).toFixed(0)}PX ${fish.growth.toFixed(1)}` });
      rows.push({ text: 'NUTRITION / HUNGER', value: `${nutritionOf(fish, s.ledger).toFixed(2)} ${hungerOf(fish, s.ledger).toFixed(2)}` });
      rows.push({ text: 'STOMACH', value: `${(fish.stomach / capacity(fish.growth)).toFixed(2)}` });
      rows.push({ text: 'HEALTH / STRESS', value: `${fish.health.toFixed(2)} ${effectiveStress(fish).toFixed(2)}` });
      rows.push({ text: 'BOND', value: fish.bond.toFixed(2) });
      rows.push({ text: 'ENRICH / COMFORT', value: `${e.total.toFixed(2)} ${comfort.toFixed(2)}` });
      rows.push({ text: 'REGULARITY', value: feedingRegularity(s.ledger).toFixed(2) });
      rows.push({ text: 'MIND', value: `${fish.mind.toFixed(1)} ${MIND_STAGES[mindStageOf(fish)]}` });
      const ill = fish.illness;
      rows.push({ text: 'ICH FIN BLADDER', value: `${ill.ich.toFixed(1)} ${ill.finrot.toFixed(1)} ${ill.swimBladder.toFixed(1)}` });
      const t = fish.traits;
      rows.push({ text: `BOLD ${t.boldness.toFixed(1)} ACT ${t.activity.toFixed(1)} CUR ${t.curiosity.toFixed(1)}`, gap: true });
      rows.push({ text: `SOC ${t.sociability.toFixed(1)} PLAY ${t.playfulness.toFixed(1)} GREED ${t.greed.toFixed(1)}`, gap: true });
    }
    if (c.brain) {
      rows.push({ text: 'DOING', value: c.brain.current.toUpperCase() });
      const sc = c.brain.lastScores.slice(0, 3).map((x) => `${x.id.slice(0, 5)} ${x.score.toFixed(2)}`).join(' ');
      rows.push({ text: sc.toUpperCase(), gap: true });
      rows.push({ text: 'TIRED CURIOUS AFRAID', value: `${c.brain.fatigue.toFixed(1)} ${c.brain.curiosity.toFixed(1)} ${c.brain.fear.toFixed(1)}` });
    }
    rows.push({ text: 'FPS', value: c.fps.toFixed(0) });
    return rows;
  }

  private renderPanel(r: Raster, c: HudContext, title: string, rows: Row[]): void {
    if (this.pagePanel !== this.panel) {
      this.pagePanel = this.panel;
      this.page = 0;
    }
    const pw = Math.min(r.w - 6, 150);
    const inner = pw - 8;
    const rowH = CHAR_H + 3;
    const CELL = 17;
    const GAP = 3;
    const perRow = Math.max(1, Math.floor((inner + GAP) / (CELL + GAP)));
    // Each row becomes lines of known height: wrapped text, or a band of grid cells.
    type Line = { row: Row; text: string; first: boolean; h: number; cells?: Cell[]; brk?: boolean };
    const lines: Line[] = [];
    for (const row of rows) {
      if (row.pageBreak) {
        lines.push({ row, text: '', first: true, h: 0, brk: true });
        continue;
      }
      if (row.grid) {
        for (let i = 0; i < row.grid.length; i += perRow) lines.push({ row, text: '', first: i === 0, h: CELL + GAP, cells: row.grid.slice(i, i + perRow) });
        continue;
      }
      const valueW = row.value ? textWidth(row.value) + 4 : 0;
      const indent = (row.onClick ? 6 : 0) + (row.gap ? 4 : 0);
      const wrapped = wrap(row.text, inner - valueW - indent);
      wrapped.forEach((t, i) => lines.push({ row, text: t, first: i === 0, h: rowH }));
    }
    // Pages break where the content asks (the "?" page) and where the screen runs out, which is above the toolbar.
    const maxH = r.h - c.safeTop - c.safeBottom - 47;
    const room = Math.max(rowH * 3, maxH - 20 - rowH);
    // A page never splits a row's wrapped text, and never ends on a heading (a one-line row with no action, value or indent).
    type Group = { lines: Line[]; h: number };
    const groups: Group[] = [];
    for (let i = 0; i < lines.length; ) {
      let j = i + 1;
      if (!lines[i].brk && !lines[i].cells) while (j < lines.length && lines[j].row === lines[i].row && !lines[j].first) j++;
      const g = lines.slice(i, j);
      groups.push({ lines: g, h: g.reduce((a, l) => a + l.h, 0) });
      i = j;
    }
    const heading = (g: Group): boolean => {
      const l = g.lines[0];
      return !l.brk && !l.cells && g.lines.length === 1 && !l.row.onClick && !l.row.gap && !l.row.value && l.row.bar === undefined;
    };
    const pages: Line[][] = [[]];
    let used = 0;
    let wishIndex = -1;
    const newPage = (): void => {
      pages.push([]);
      used = 0;
    };
    groups.forEach((g, gi) => {
      if (g.lines[0].brk) {
        if (pages[pages.length - 1].length) newPage();
        if (g.lines[0].row.wishPage) wishIndex = pages.length - 1;
        used = 0;
        return;
      }
      const next = groups[gi + 1];
      const need = heading(g) && next && !next.lines[0].brk && g.h + next.h <= room ? g.h + next.h : g.h;
      if (used + need > room && pages[pages.length - 1].length) newPage();
      for (const line of g.lines) {
        // Only a group taller than a whole page still breaks, line by line.
        if (used + line.h > room && pages[pages.length - 1].length) newPage();
        pages[pages.length - 1].push(line);
        used += line.h;
      }
    });
    const paged = pages.length > 1;
    if (this.openAtWish) {
      this.openAtWish = false;
      if (wishIndex >= 0) this.page = wishIndex;
    }
    if (this.page >= pages.length) this.page = 0;
    const shown = pages[this.page];
    // A paged panel keeps the height of its tallest page, so MORE stays under the finger.
    const contentH = Math.max(...pages.map((pg) => pg.reduce((a, l) => a + l.h, 0)));
    const height = 16 + contentH + (paged ? rowH : 0) + 4;
    const px = Math.floor((r.w - pw) / 2);
    const py = Math.max(c.safeTop + 21, Math.floor((r.h - c.safeBottom - 30 - height) / 2));
    this.panelTop = py;
    r.fillRect(px - 1, py - 1, pw + 2, height + 2, PAPER);
    r.rect(px, py, pw, height, INK);
    r.rect(px + 2, py + 2, pw - 4, height - 4, INK);
    // Capture presses on the panel's body so they do not close it.
    this.hit(px, py, pw, height, () => undefined);
    drawText(r, title, px + 5, py + 5, INK);
    this.button(
      r,
      px + pw - 13,
      py + 3,
      10,
      9,
      () => {
        this.panel = 'none';
        this.forgetting = false;
      },
      false,
      (bx, by, inv) => drawIcon(r, 'close', bx + 3, by + 2, inv ? PAPER : INK),
      false,
      'CLOSE',
    );
    r.hline(px + 3, px + pw - 4, py + 13, INK);
    let y = py + 17;
    const x = px + 5;
    let pressedRow: Row | null = null;
    shown.forEach((line, li) => {
      const row = line.row;
      if (line.cells) {
        line.cells.forEach((cell, i) => this.drawCell(r, cell, x + i * (CELL + GAP), y - 1, CELL));
        y += line.h;
        return;
      }
      const indent = (row.onClick ? 6 : 0) + (row.gap ? 4 : 0);
      const valueX = row.value ? px + pw - 5 - textWidth(row.value) : px + pw - 5;
      if (row.onClick && !row.disabled) {
        if (line.first) {
          // The whole action takes the press, every line it wraps to.
          let n = 1;
          while (li + n < shown.length && shown[li + n].row === row && !shown[li + n].first) n++;
          const inv = this.isPressed(x - 1, y - 2);
          pressedRow = inv ? row : null;
          if (inv) r.fillRect(x - 1, y - 2, inner, rowH * n, INK);
          drawText(r, '>', x, y, inv ? PAPER : INK);
          if (row.value) drawText(r, row.value, valueX, y, inv ? PAPER : INK);
          this.hit(x - 1, y - 2, inner, rowH * n, row.onClick, row.label ?? row.text);
        }
        drawText(r, line.text, x + indent, y, pressedRow === row ? PAPER : INK);
      } else {
        // A disabled action shows a dash instead of an arrow and cannot be pressed.
        if (row.onClick && line.first) drawText(r, '-', x, y, INK);
        drawText(r, line.text, x + indent, y, INK);
        if (row.value && line.first) drawText(r, row.value, valueX, y, INK);
        if (row.bar !== undefined && line.first) {
          const bx = x + textWidth(line.text) + 4;
          const bw = Math.min(30, valueX - 4 - bx);
          if (bw >= 8) {
            r.rect(bx, y, bw, 5, INK);
            r.fillRect(bx + 1, y + 1, Math.round((bw - 2) * row.bar), 3, INK);
          }
        }
      }
      y += line.h;
    });
    if (paged) {
      const fy = py + height - rowH - 3;
      const label = `MORE ${this.page + 1}/${pages.length}`;
      const inv = this.isPressed(x - 1, fy);
      if (inv) r.fillRect(x - 1, fy, inner, rowH, INK);
      drawText(r, '>', x, fy + 2, inv ? PAPER : INK);
      drawText(r, label, x + 6, fy + 2, inv ? PAPER : INK);
      this.hit(x - 1, fy, inner, rowH, () => (this.page = (this.page + 1) % pages.length), 'MORE');
    }
  }

  /**
   * One cell of a "?" grid: a big question mark, half-toned and dotted while
   * the fish cannot wish yet; the sprite of a wished thing; the mark of
   * something the fish wants; or dots while it thinks an offer over.
   */
  private drawCell(r: Raster, cell: Cell, x: number, y: number, size: number): void {
    const inv = !!cell.onClick && !cell.locked && this.isPressed(x, y);
    const bg = inv ? INK : PAPER;
    const fg = inv ? PAPER : INK;
    r.fillRect(x, y, size, size, bg);
    if (cell.locked) {
      for (let i = 0; i < size; i += 2) {
        r.seti(x + i, y, fg);
        r.seti(x + i, y + size - 1, fg);
        r.seti(x, y + i, fg);
        r.seti(x + size - 1, y + i, fg);
      }
    } else r.rect(x, y, size, size, fg);
    if (cell.look) {
      this.drawMini(r, cell.look, x, y, size, fg, bg, Math.floor(this.time * 1.5) % 2);
      if (cell.cross) {
        r.line(x + 2, y + 2, x + size - 3, y + size - 3, fg);
        r.line(x + size - 3, y + 2, x + 2, y + size - 3, fg);
      }
    } else if (cell.mark) this.drawMark(r, cell.mark, x, y, size, fg, bg);
    else if (cell.thinking) {
      const n = 1 + (Math.floor(this.time * 2.5) % 3);
      for (let i = 0; i < n; i++) r.fillRect(x + 4 + i * 4, y + Math.floor(size / 2), 2, 2, fg);
    } else {
      const gx = x + Math.floor((size - 6) / 2);
      const gy = y + Math.floor((size - 10) / 2);
      drawTextScaled(r, '?', gx, gy, 2, fg);
      // A dormant question mark is half-toned, so it reads as not open yet.
      if (cell.locked) for (let j = 0; j < 10; j++) for (let i = 0; i < 6; i++) if ((gx + i + gy + j) % 2 === 0 && r.get(gx + i, gy + j) === fg) r.seti(gx + i, gy + j, bg);
    }
    if (cell.onClick) this.hit(x, y, size, size, cell.onClick, cell.label);
  }

  /** A mark the game draws for what the fish wants by itself: a bitten pellet, an arch to hide in, a ball, a frame. */
  private drawMark(r: Raster, kind: WishKind, x: number, y: number, size: number, fg: Pixel, bg: Pixel): void {
    const cx = x + Math.floor(size / 2);
    const cy = y + Math.floor(size / 2);
    switch (kind) {
      case 'food':
        r.fillCircle(cx, cy, 4, fg);
        r.fillCircle(cx + 4, cy - 3, 2, bg);
        break;
      case 'decor':
        r.fillCircle(cx, cy - 1, 5, fg);
        r.fillRect(cx - 5, cy - 1, 11, 6, fg);
        r.fillCircle(cx, cy + 1, 2, bg);
        r.fillRect(cx - 2, cy + 1, 5, 4, bg);
        break;
      case 'game':
        r.circle(cx, cy, 4, fg);
        r.line(cx - 4, cy, cx + 4, cy, fg);
        r.fillCircle(cx, cy, 1, fg);
        break;
      case 'thing':
        r.rect(cx - 5, cy - 4, 11, 9, fg);
        r.rect(cx - 3, cy - 2, 7, 5, fg);
        break;
    }
  }

  // ------------------------------------------------------------ developer report

  openReport(section?: number, page = 0): void {
    this.clearModes();
    this.panel = 'report';
    if (section !== undefined) this.reportSection = section;
    this.reportPage = page;
    this.reportBuiltAt = -1;
  }

  /** Moves to the next or previous report section. */
  stepSection(delta: number): void {
    const n = this.reportCache?.sections.length ?? 8;
    this.reportSection = (((this.reportSection + delta) % n) + n) % n;
    this.reportPage = 0;
  }

  private drawReport(r: Raster, c: HudContext): void {
    // Rebuilding the report twice a second keeps it live without costing frames.
    if (!this.reportCache || this.time - this.reportBuiltAt > 0.5 || this.reportBuiltAt < 0) {
      this.reportCache = c.report();
      this.reportBuiltAt = this.time;
    }
    const rep = this.reportCache;
    const n = rep.sections.length;
    this.reportSection = Math.min(n - 1, Math.max(0, this.reportSection));
    const sec = rep.sections[this.reportSection];
    const pw = Math.min(r.w - 6, 176);
    const inner = pw - 10;
    const px = Math.floor((r.w - pw) / 2);
    // A short window (a phone on its side) gets the whole height and a one-row head.
    const compact = r.h - c.safeBottom - 30 - (c.safeTop + 21) < 90;
    const top = compact ? c.safeTop + 2 : c.safeTop + 21;
    this.panelTop = top;
    const bottom = compact ? r.h - c.safeBottom - 2 : r.h - c.safeBottom - 30;
    const maxH = bottom - top;

    const blocks = this.sectionBlocks(r, sec, inner, c);
    // Page the blocks to fit the height left under the head, keeping room for MORE.
    const head = compact ? 16 : 30;
    const footer = 11;
    const room = Math.max(CHAR_H + 3, maxH - head - footer - 6);
    const pages: Block[][] = [[]];
    let used = 0;
    for (const b of blocks) {
      if (used + b.h > room && pages[pages.length - 1].length) {
        pages.push([]);
        used = 0;
      }
      pages[pages.length - 1].push(b);
      used += b.h;
    }
    if (this.reportPage >= pages.length) this.reportPage = 0;
    const shown = pages[this.reportPage];
    const contentH = shown.reduce((a, b) => a + b.h, 0);
    // With several pages the panel keeps its full height, so MORE stays under the finger.
    const height = pages.length > 1 ? maxH : Math.min(maxH, head + contentH + 6);
    const py = top;

    r.fillRect(px - 1, py - 1, pw + 2, height + 2, PAPER);
    r.rect(px, py, pw, height, INK);
    r.rect(px + 2, py + 2, pw - 4, height - 4, INK);
    this.hit(px, py, pw, height, () => undefined);
    const close = () => (this.panel = 'none');
    const label = `${sec.title} ${this.reportSection + 1}/${n}`;
    if (compact) {
      // One row: previous, the section, next, close.
      const rowY = py + 3;
      this.button(r, px + 5, rowY, 11, 10, () => this.stepSection(-1), false, (bx, by, inv) => drawText(r, '<', bx + 4, by + 2, inv ? PAPER : INK));
      this.button(r, px + pw - 29, rowY, 11, 10, () => this.stepSection(1), false, (bx, by, inv) => drawText(r, '>', bx + 4, by + 2, inv ? PAPER : INK));
      this.button(r, px + pw - 15, rowY, 10, 10, close, false, (bx, by, inv) => drawIcon(r, 'close', bx + 3, by + 3, inv ? PAPER : INK));
      drawText(r, label, px + 17 + Math.max(0, Math.floor((pw - 47 - textWidth(label)) / 2)), rowY + 2, INK);
    } else {
      drawText(r, 'REPORT', px + 5, py + 5, INK);
      this.button(r, px + pw - 13, py + 3, 10, 9, close, false, (bx, by, inv) => drawIcon(r, 'close', bx + 3, by + 2, inv ? PAPER : INK));
      r.hline(px + 3, px + pw - 4, py + 13, INK);
      // Section pager: previous, the section name and position, next.
      const pagerY = py + 16;
      this.button(r, px + 5, pagerY, 11, 10, () => this.stepSection(-1), false, (bx, by, inv) => drawText(r, '<', bx + 4, by + 2, inv ? PAPER : INK));
      this.button(r, px + pw - 16, pagerY, 11, 10, () => this.stepSection(1), false, (bx, by, inv) => drawText(r, '>', bx + 4, by + 2, inv ? PAPER : INK));
      drawText(r, label, px + Math.floor((pw - textWidth(label)) / 2), pagerY + 2, INK);
    }

    let y = py + head;
    const x = px + 5;
    const limit = py + height - 3 - (pages.length > 1 ? footer + 1 : 0);
    if (compact) this.panelBody = { top: py + head, bottom: limit };
    for (const b of shown) {
      if (y + b.h > limit) {
        // Only a chart taller than the whole window can fail to fit its own page.
        if (b === shown[0]) drawText(r, 'TOO TALL FOR THIS WINDOW', x, y, INK);
        break;
      }
      b.draw(x, y, inner);
      y += b.h;
    }
    if (pages.length > 1) {
      const fy = py + height - footer - 2;
      const text = `MORE ${this.reportPage + 1}/${pages.length}`;
      const inv = this.isPressed(x - 1, fy);
      if (inv) r.fillRect(x - 1, fy, inner, footer - 1, INK);
      drawText(r, '>', x, fy + 2, inv ? PAPER : INK);
      drawText(r, text, x + 6, fy + 2, inv ? PAPER : INK);
      this.hit(x - 1, fy, inner, footer - 1, () => (this.reportPage = (this.reportPage + 1) % pages.length));
    }
  }

  /** Turns a report section into blocks of known height. */
  private sectionBlocks(r: Raster, sec: RSection, inner: number, c: HudContext): Block[] {
    const blocks: Block[] = [];
    const action = (text: string, value: string, fn: () => void): Block => ({
      h: CHAR_H + 3,
      draw: (x, y, w) => {
        const inv = this.isPressed(x - 1, y - 1);
        if (inv) r.fillRect(x - 1, y - 1, w, CHAR_H + 2, INK);
        drawText(r, '>', x, y, inv ? PAPER : INK);
        drawText(r, text, x + 6, y, inv ? PAPER : INK);
        if (value) drawText(r, value, x + w - textWidth(value), y, inv ? PAPER : INK);
        this.hit(x - 1, y - 1, w, CHAR_H + 2, fn);
      },
    });
    if (sec.id === 'summary' || sec.id === 'flags') {
      blocks.push(action('FLAG THIS MOMENT', c.flagCount ? String(c.flagCount) : '', () => this.onCommand({ kind: 'dev', action: 'flag' })));
      blocks.push(action('EXPORT AS TEXT', '', () => this.onCommand({ kind: 'dev', action: 'export' })));
      if (sec.id === 'flags' && c.flagCount) blocks.push(action('CLEAR ALL FLAGS', '', () => this.onCommand({ kind: 'dev', action: 'clear-flags' })));
      blocks.push({ h: 3, draw: (x, y, w) => r.hline(x, x + w - 1, y + 1, INK) });
    }
    if (sec.id === 'behaviour')
      blocks.push(action('RESTART THE RECORD', '', () => this.onCommand({ kind: 'dev', action: 'reset-telemetry' })));
    for (const line of sec.lines) blocks.push(...this.lineBlocks(r, line, inner));
    if (sec.timeline?.rows.length) blocks.push(this.timelineBlock(r, sec.timeline, inner));
    if (sec.heat) blocks.push(this.heatBlock(r, sec.heat, inner));
    for (const chart of sec.charts ?? []) blocks.push(this.chartBlock(r, chart, inner));
    return blocks;
  }

  /** A note as one block per wrapped line, with a dotted rule beside it, so a page can break inside it. */
  private noteBlocks(r: Raster, note: string, inner: number): Block[] {
    const lines = wrap(note, inner - 6);
    return lines.map((text, i) => ({
      h: CHAR_H + 1 + (i === lines.length - 1 ? 2 : 0),
      draw: (x: number, y: number) => {
        for (let yy = y; yy < y + CHAR_H; yy += 2) r.seti(x + 1, yy, INK);
        drawText(r, text, x + 5, y, INK);
      },
    }));
  }

  private lineBlocks(r: Raster, line: RLine, inner: number): Block[] {
    const out: Block[] = [];
    if (line.action) {
      const action = line.action;
      out.push({
        h: CHAR_H + 3,
        draw: (x, y, w) => {
          const inv = this.isPressed(x - 1, y - 1);
          if (inv) r.fillRect(x - 1, y - 1, w, CHAR_H + 2, INK);
          drawText(r, '>', x, y, inv ? PAPER : INK);
          drawText(r, line.label, x + 6, y, inv ? PAPER : INK);
          this.hit(x - 1, y - 1, w, CHAR_H + 2, () => this.onCommand({ kind: 'dev', action }));
        },
      });
      if (line.note) out.push(...this.noteBlocks(r, line.note, inner));
      return out;
    }
    const label = line.label;
    const value = line.value ?? '';
    const lw = textWidth(label.trimStart()) + (label.length - label.trimStart().length) * 2;
    const vw = value ? textWidth(value) : 0;
    const split = value && lw + 6 + vw > inner;
    const drawValue = (x: number, y: number, w: number) => {
      if (!value) return;
      const vx = x + w - vw;
      if (line.level === 'bad') {
        r.fillRect(vx - 1, y - 1, vw + 2, CHAR_H + 1, INK);
        drawText(r, value, vx, y, PAPER);
      } else {
        drawText(r, value, vx, y, INK);
        if (line.level === 'watch') for (let xx = vx; xx < vx + vw; xx += 2) r.seti(xx, y + CHAR_H, INK);
      }
    };
    out.push({
      h: CHAR_H + 3,
      draw: (x, y, w) => {
        const indent = (label.length - label.trimStart().length) * 2;
        const text = label.trimStart();
        // A line without a value carries its mark on the label: inverted when bad, dotted when to watch.
        if (!value && line.level === 'bad') {
          r.fillRect(x + indent - 1, y - 1, textWidth(text) + 2, CHAR_H + 1, INK);
          drawText(r, text, x + indent, y, PAPER);
        } else {
          drawText(r, text, x + indent, y, INK);
          if (!value && line.level === 'watch') for (let xx = x + indent; xx < x + indent + textWidth(text); xx += 2) r.seti(xx, y + CHAR_H, INK);
        }
        if (!split) drawValue(x, y, w);
        if (line.bar !== undefined && !split) {
          const bx = x + lw + 4;
          const room = w - vw - 6 - (bx - x);
          const bw = Math.min(26, room);
          if (bw >= 10) {
            r.rect(bx, y, bw, 5, INK);
            r.fillRect(bx + 1, y + 1, Math.round((bw - 2) * clamp01(line.bar)), 3, INK);
          }
        }
      },
    });
    if (split) out.push({ h: CHAR_H + 2, draw: (x, y, w) => drawValue(x, y, w) });
    if (line.note) out.push(...this.noteBlocks(r, line.note, inner));
    return out;
  }

  /** A 1-bit line chart of up to three days of hourly readings. */
  private chartBlock(r: Raster, chart: RChart, inner: number): Block {
    const present = chart.values.filter((v): v is number => v !== null);
    const chartH = 14;
    return {
      h: CHAR_H + 3 + chartH + 4,
      draw: (x, y, w) => {
        const now = present.length ? present[present.length - 1] : null;
        const nowText = now === null ? '-' : now >= 100 ? now.toFixed(0) : now.toFixed(2);
        drawText(r, `${chart.label} ${chart.span}`, x, y, INK);
        drawText(r, `NOW ${nowText}`, x + w - textWidth(`NOW ${nowText}`), y, INK);
        const cy = y + CHAR_H + 3;
        r.rect(x, cy, w, chartH, INK);
        if (present.length < 2) {
          drawText(r, 'NOT ENOUGH HISTORY', x + 3, cy + 4, INK);
          return;
        }
        const lo = Math.min(0, ...present);
        let hi = Math.max(...present);
        if (chart.danger !== undefined) hi = Math.max(hi, chart.danger * 1.15);
        if (hi - lo < 1e-6) hi = lo + 1;
        const plotW = w - 4;
        const plotH = chartH - 4;
        const toY = (v: number) => cy + 2 + plotH - Math.round(((v - lo) / (hi - lo)) * plotH);
        if (chart.danger !== undefined) {
          const dy = toY(chart.danger);
          for (let xx = x + 2; xx < x + w - 2; xx += 3) r.seti(xx, dy, INK);
        }
        const n = chart.values.length;
        let prev: { x: number; y: number } | null = null;
        for (let i = 0; i < n; i++) {
          const v = chart.values[i];
          if (v === null) {
            prev = null;
            continue;
          }
          const pxp = x + 2 + Math.round((i / Math.max(1, n - 1)) * plotW);
          const pyp = toY(v);
          if (prev) r.line(prev.x, prev.y, pxp, pyp, INK);
          else r.seti(pxp, pyp, INK);
          prev = { x: pxp, y: pyp };
        }
        void inner;
      },
    };
  }

  /** An ethogram: one row of cells per behaviour, oldest on the left, so rhythms and loops show at a glance. */
  private timelineBlock(r: Raster, tl: NonNullable<RSection['timeline']>, inner: number): Block {
    const caption = wrap(tl.caption, inner);
    const capH = caption.length * (CHAR_H + 1) + 2;
    const rowH = CHAR_H + 2;
    const labelW = Math.max(...tl.rows.map((row) => textWidth(row.label.slice(0, 5)))) + 3;
    return {
      h: capH + tl.rows.length * rowH + 3,
      draw: (x, y, w) => {
        caption.forEach((line, i) => drawText(r, line, x, y + i * (CHAR_H + 1), INK));
        const gx = x + labelW;
        const gw = w - labelW;
        tl.rows.forEach((row, i) => {
          const ry = y + capH + i * rowH;
          drawText(r, row.label.slice(0, 5), x, ry, INK);
          const n = row.cells.length;
          for (let c = 0; c < n; c++) {
            if (!row.cells[c]) continue;
            const x0 = gx + Math.floor((c / n) * gw);
            const x1 = gx + Math.floor(((c + 1) / n) * gw);
            r.fillRect(x0, ry + 1, Math.max(1, x1 - x0), CHAR_H - 2, INK);
          }
          for (let xx = gx; xx < gx + gw; xx += 2) r.seti(xx, ry + CHAR_H, INK);
        });
      },
    };
  }

  /** Where the fish spent its time: darker cells hold more of it. */
  private heatBlock(r: Raster, heat: NonNullable<RSection['heat']>, inner: number): Block {
    const cellW = 9;
    const cellH = 6;
    const caption = wrap(heat.caption, inner);
    const capH = caption.length * (CHAR_H + 1) + 2;
    return {
      h: capH + heat.rows * cellH + 4,
      draw: (x, y) => {
        caption.forEach((line, i) => drawText(r, line, x, y + i * (CHAR_H + 1), INK));
        const gy = y + capH;
        const max = Math.max(1e-9, ...heat.cells);
        for (let row = 0; row < heat.rows; row++)
          for (let col = 0; col < heat.cols; col++) {
            const v = heat.cells[row * heat.cols + col] / max;
            const tone = v <= 0 ? 0 : Math.max(1, Math.round(v * 16));
            const cx = x + col * cellW;
            const cyy = gy + row * cellH;
            for (let yy = cyy + 1; yy < cyy + cellH; yy++)
              for (let xx = cx + 1; xx < cx + cellW; xx++) r.seti(xx, yy, dither(xx, yy, tone) ? INK : PAPER);
          }
        r.rect(x, gy, heat.cols * cellW + 1, heat.rows * cellH + 1, INK);
      },
    };
  }
}
