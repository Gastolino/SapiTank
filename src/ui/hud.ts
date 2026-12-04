/**
 * The owner's controls, drawn in the same two colours as the tank. The HUD is
 * immediate-mode: each frame it draws itself and records where its buttons
 * are, and a press is matched against the buttons of the last frame.
 */
import { clamp01 } from '../util/math';
import { CHAR_H, drawIcon, drawText, iconSize, textWidth, wrap } from '../render/font';
import { INK, PAPER } from '../render/raster';
import type { Raster } from '../render/raster';
import { MIND_STAGES, SHOP_ITEMS, TANK_TIERS } from '../world/constants';
import type { ShopId } from '../world/constants';
import { capacity, enrichmentOf, feedingRegularity, hungerOf, lengthFor, nutritionOf, tankTier } from '../world/biology';
import type { WorldState } from '../world/types';
import { comfortOf, effectiveStress, hourOfDay, mindStageOf, nextTankPrice, plantCover } from '../world/world';
import type { Brain } from '../creature/brain';
import type { FishBody } from '../creature/body';
import { GAMES } from '../games/registry';
import type { GameResult, MiniGame } from '../games/types';
import { dither } from '../render/raster';
import type { DevReport, RChart, RLine, RSection } from '../dev/report';

export type HudCommand =
  | { kind: 'feed-mode' }
  | { kind: 'water' }
  | { kind: 'vacuum' }
  | { kind: 'wipe' }
  | { kind: 'trim-mode' }
  | { kind: 'start-game'; id: string }
  | { kind: 'buy'; id: ShopId }
  | { kind: 'speed'; value: number }
  | { kind: 'dev'; action: DevAction };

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
  | 'export-save';

type PanelId = 'none' | 'clean' | 'play' | 'shop' | 'kit' | 'dev' | 'report' | 'result' | 'away';

interface Hit {
  x: number;
  y: number;
  w: number;
  h: number;
  fn: () => void;
}

interface Row {
  text: string;
  value?: string;
  onClick?: () => void;
  disabled?: boolean;
  bar?: number;
  gap?: boolean;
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
  toasts: { text: string; until: number }[] = [];
  result: (GameResult & { pearls: number }) | null = null;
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

  clearModes(): void {
    this.feedMode = false;
    this.trimMode = false;
    this.placing = null;
  }

  /** Returns whether the press landed on the HUD. */
  pointerDown(x: number, y: number): boolean {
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

  private hit(x: number, y: number, w: number, h: number, fn: () => void): void {
    this.hits.push({ x, y, w, h, fn });
  }

  private isPressed(x: number, y: number): boolean {
    return !!this.pressed && this.time < this.pressedUntil && this.pressed.x === x && this.pressed.y === y;
  }

  draw(r: Raster, c: HudContext, dt: number): void {
    this.time += dt;
    this.hits = [];
    r.clear();
    if (this.feedMode && this.time > this.feedModeUntil) this.feedMode = false;
    this.drawTop(r, c);
    if (c.game) this.drawGameBar(r, c.game, c);
    else this.drawToolbar(r, c);
    this.drawBanner(r, c);
    // Over an open panel, toasts are drawn last and inverted, so a panel never hides them.
    if (this.panel !== 'none') {
      this.drawPanel(r, c);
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

    const h = hourOfDay(s);
    const clock = `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
    const devW = textWidth('DEV') + 4;
    const devX = r.w - devW - 3;
    this.button(r, devX, y - 2, devW, 9, () => this.toggle('dev'), this.panel === 'dev', (bx, by, inv) =>
      drawText(r, 'DEV', bx + 2, by + 2, inv ? PAPER : INK),
    );
    this.label(r, clock, devX - textWidth(clock) - 5, y);
    // Second row, right to left: the quick flag button, the time speed, the fish's age.
    let x2 = r.w - 3;
    if (c.quickFlag) {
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
    const items: { icon: string; label: string; active: boolean; fn: () => void }[] = [
      {
        icon: 'feed',
        label: 'FEED',
        active: this.feedMode,
        fn: () => {
          const on = !this.feedMode;
          this.clearModes();
          this.panel = 'none';
          this.feedMode = on;
          this.feedModeUntil = this.time + 8;
          this.onCommand({ kind: 'feed-mode' });
        },
      },
      { icon: 'clean', label: 'CLEAN', active: this.panel === 'clean' || this.trimMode, fn: () => this.toggle('clean') },
      { icon: 'play', label: 'PLAY', active: this.panel === 'play', fn: () => this.toggle('play') },
      { icon: 'shop', label: 'SHOP', active: this.panel === 'shop' || !!this.placing, fn: () => this.toggle('shop') },
      { icon: 'kit', label: 'KIT', active: this.panel === 'kit', fn: () => this.toggle('kit') },
    ];
    const bw = 22;
    const gap = 2;
    const total = items.length * bw + (items.length - 1) * gap;
    let x = Math.floor((r.w - total) / 2);
    const y = r.h - c.safeBottom - bw - 3;
    for (const it of items) {
      this.button(r, x, y, bw, bw, it.fn, it.active, (bx, by, inv) => {
        const sz = iconSize(it.icon);
        drawIcon(r, it.icon, bx + Math.floor((bw - sz.w) / 2), by + 3, inv ? PAPER : INK);
        drawText(r, it.label, bx + Math.floor((bw - textWidth(it.label)) / 2), by + 14, inv ? PAPER : INK);
      });
      x += bw + gap;
    }
  }

  private drawGameBar(r: Raster, g: MiniGame, c: HudContext): void {
    const text = `TIME ${Math.ceil(g.timeLeft)}   YOU ${g.score}   FISH ${g.fishScore}`;
    const y = r.h - c.safeBottom - 12;
    this.label(r, text, Math.floor((r.w - textWidth(text)) / 2), y);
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
  ): void {
    const inv = active || this.isPressed(x, y);
    r.fillRect(x, y, w, h, inv ? INK : PAPER);
    r.rect(x, y, w, h, INK);
    content(x, y, inv);
    if (disabled) for (let yy = y + 1; yy < y + h - 1; yy++) for (let xx = x + 1; xx < x + w - 1; xx++) if ((xx + yy) % 2 === 0) r.seti(xx, yy, inv ? INK : PAPER);
    if (!disabled) this.hit(x, y, w, h, fn);
  }

  private toggle(p: PanelId): void {
    this.clearModes();
    this.panel = this.panel === p ? 'none' : p;
  }

  private drawBanner(r: Raster, c: HudContext): void {
    let text = '';
    if (this.feedMode) text = 'TAP THE WATER TO DROP FOOD';
    else if (this.trimMode) text = 'TAP A PLANT TO TRIM IT';
    else if (this.placing) text = 'TAP THE GRAVEL TO PLACE IT';
    if (!text) return;
    const lines = wrap(text, r.w - 16);
    let y = c.safeTop + 22;
    for (const line of lines) {
      const x = Math.floor((r.w - textWidth(line)) / 2);
      r.fillRect(x - 2, y - 2, textWidth(line) + 4, CHAR_H + 3, INK);
      drawText(r, line, x, y, PAPER);
      y += CHAR_H + 3;
    }
    const cx = r.w - 14;
    this.button(r, cx, y + 2, 11, 9, () => this.clearModes(), false, (bx, by, inv) => drawIcon(r, 'close', bx + 3, by + 2, inv ? PAPER : INK));
  }

  private drawToasts(r: Raster, c: HudContext, overPanel: boolean): void {
    this.toasts = this.toasts.filter((t) => t.until > this.time);
    let y = c.safeTop + (this.feedMode || this.trimMode || this.placing ? 46 : 24);
    for (const t of this.toasts) {
      for (const line of wrap(t.text, r.w - 12)) {
        const x = Math.floor((r.w - textWidth(line)) / 2);
        if (overPanel) {
          r.fillRect(x - 2, y - 2, textWidth(line) + 4, CHAR_H + 3, INK);
          drawText(r, line, x, y, PAPER);
          y += CHAR_H + 3;
        } else {
          this.label(r, line, x, y);
          y += CHAR_H + 2;
        }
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
      case 'play':
        title = 'PLAY';
        for (const g of GAMES) {
          rows.push({
            text: g.title,
            value: g.available ? '' : 'SOON',
            disabled: !g.available || !s.fish?.alive,
            onClick: g.available ? () => this.command({ kind: 'start-game', id: g.id }) : undefined,
          });
          rows.push({ text: g.blurb, gap: true });
        }
        if (!s.fish?.alive) rows.push({ text: 'GAMES NEED A LIVING FISH.', gap: true });
        break;
      case 'shop':
        title = `SHOP - ${s.pearls} PEARLS`;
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
        break;
      case 'kit':
        title = 'WATER TEST';
        rows = this.kitRows(s);
        break;
      case 'dev':
        title = 'DEVELOPER';
        rows = this.devRows(c);
        break;
      case 'report':
        this.drawReport(r, c);
        return;
      case 'result':
        title = 'BUBBLE TAP';
        if (this.result) {
          rows = this.result.lines.map((l) => ({ text: l }));
          rows.push({ text: `+${this.result.pearls} PEARLS` });
          rows.push({ text: 'OK', onClick: () => (this.panel = 'none') });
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
    this.panel = cmd.kind === 'start-game' ? 'none' : this.panel;
    this.onCommand(cmd);
  }

  private kitRows(s: WorldState): Row[] {
    const w = s.water;
    const tier = tankTier(s);
    const h = hourOfDay(s);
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
    const lines: { row: Row; text: string; first: boolean }[] = [];
    for (const row of rows) {
      const valueW = row.value ? textWidth(row.value) + 4 : 0;
      const indent = (row.onClick ? 6 : 0) + (row.gap ? 4 : 0);
      const wrapped = wrap(row.text, inner - valueW - indent);
      wrapped.forEach((t, i) => lines.push({ row, text: t, first: i === 0 }));
    }
    const rowH = CHAR_H + 3;
    const maxH = r.h - c.safeTop - c.safeBottom - 40;
    const fits = Math.max(3, Math.floor((maxH - 20) / rowH));
    // Panels taller than the screen are split into pages.
    const paged = lines.length > fits;
    const perPage = paged ? fits - 1 : lines.length;
    const pages = Math.max(1, Math.ceil(lines.length / perPage));
    if (this.page >= pages) this.page = 0;
    const shown = lines.slice(this.page * perPage, this.page * perPage + perPage);
    const height = 16 + (shown.length + (paged ? 1 : 0)) * rowH + 4;
    const px = Math.floor((r.w - pw) / 2);
    const py = Math.max(c.safeTop + 21, Math.floor((r.h - c.safeBottom - 30 - height) / 2));
    r.fillRect(px - 1, py - 1, pw + 2, height + 2, PAPER);
    r.rect(px, py, pw, height, INK);
    r.rect(px + 2, py + 2, pw - 4, height - 4, INK);
    // Capture presses on the panel's body so they do not close it.
    this.hit(px, py, pw, height, () => undefined);
    drawText(r, title, px + 5, py + 5, INK);
    this.button(r, px + pw - 13, py + 3, 10, 9, () => (this.panel = 'none'), false, (bx, by, inv) =>
      drawIcon(r, 'close', bx + 3, by + 2, inv ? PAPER : INK),
    );
    r.hline(px + 3, px + pw - 4, py + 13, INK);
    let y = py + 17;
    const x = px + 5;
    for (const line of shown) {
      const row = line.row;
      const indent = (row.onClick ? 6 : 0) + (row.gap ? 4 : 0);
      const valueX = row.value ? px + pw - 5 - textWidth(row.value) : px + pw - 5;
      if (row.onClick && line.first && !row.disabled) {
        const inv = this.isPressed(x - 1, y - 2);
        if (inv) r.fillRect(x - 1, y - 2, inner, rowH, INK);
        drawText(r, '>', x, y, inv ? PAPER : INK);
        drawText(r, line.text, x + indent, y, inv ? PAPER : INK);
        if (row.value) drawText(r, row.value, valueX, y, inv ? PAPER : INK);
        this.hit(x - 1, y - 2, inner, rowH, row.onClick);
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
      y += rowH;
    }
    if (paged) {
      const label = `MORE ${this.page + 1}/${pages}`;
      const inv = this.isPressed(x - 1, y - 2);
      if (inv) r.fillRect(x - 1, y - 2, inner, rowH, INK);
      drawText(r, '>', x, y, inv ? PAPER : INK);
      drawText(r, label, x + 6, y, inv ? PAPER : INK);
      this.hit(x - 1, y - 2, inner, rowH, () => (this.page = (this.page + 1) % pages));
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
