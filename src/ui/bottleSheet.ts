/**
 * The message bottle on the sheet: where the owner writes to the fish, and
 * reads what the fish wrote. A message from the fish is drawn in the tank's
 * own pixel lettering, or as a mark, large; once the owner closes it, it is
 * gone from the world. The first three times, closing asks first. The words
 * live on the sheet only while it shows them, and leave the page with it.
 */
import { CHAR_W, drawText, wrap } from '../render/font';
import { INK, Raster } from '../render/raster';
import { MARKS, OWNER_MAX, bottleOf, fishMessage, ownerClose, ownerWrite, shouldWarn } from '../world/bottle';
import type { BottleMessage } from '../world/bottle';
import type { WorldState } from '../world/types';
import type { BottleTalk } from '../mind/bottleTalk';
import type { Sheet } from './sheet';

/** The colour the tank's ink has now, as the page's style keeps it. */
const inkColour = (): string => getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#dbe9cf';

/** How big one pixel of the font is on the sheet, in CSS pixels: three, or two on a narrow phone, as the menus are. */
const fontPixel = (): number => (window.innerWidth < 372 ? 2 : 3);

/** Paints a raster's ink onto a canvas the size of the raster, scaled up without smoothing. */
const toCanvas = (r: Raster, scale: number, label: string): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.width = r.w;
  c.height = r.h;
  c.style.cssText = `display:block;margin:0 auto;width:${r.w * scale}px;height:${r.h * scale}px;image-rendering:pixelated;image-rendering:crisp-edges`;
  c.setAttribute('role', 'img');
  c.setAttribute('aria-label', label);
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  ctx.fillStyle = inkColour();
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) if (r.px[y * r.w + x] === INK) ctx.fillRect(x, y, 1, 1);
  return c;
};

/** The fish's words in the pixel font, wrapped to the sheet's width, a blank line kept between paragraphs. */
export const pixelLetter = (text: string, maxWidthPx: number): HTMLCanvasElement => {
  const scale = fontPixel();
  // The widest the letter may be: its columns and a pixel's margin each side, inside the room it has.
  const cols = Math.max(8, Math.floor((maxWidthPx / scale - 1) / CHAR_W));
  const lines: string[] = [];
  for (const para of text.split('\n')) lines.push(...(para.trim() ? wrap(para, cols * CHAR_W - 1) : ['']));
  const step = 8;
  const width = Math.max(...lines.map((l) => l.length), 1) * CHAR_W - 1;
  const r = new Raster(width + 2, lines.length * step + 1);
  lines.forEach((l, i) => drawText(r, l, 1, 1 + i * step));
  return toCanvas(r, scale, text);
};

/** A mark the fish drew, shown large. */
export const pixelMark = (rows: string[], label: string): HTMLCanvasElement => {
  const r = new Raster(rows[0].length + 2, rows.length + 2);
  rows.forEach((row, y) => [...row].forEach((ch, x) => ch === '#' && r.seti(x + 1, y + 1, INK)));
  return toCanvas(r, Math.max(10, Math.min(18, Math.floor(window.innerWidth / 26))), label);
};

const MARK_WORDS: Record<string, string> = {
  heart: 'a heart',
  bubble: 'a bubble',
  crumb: 'some crumbs',
  sun: 'a sun',
  moon: 'a moon',
  fish: 'a fish',
  wave: 'waves',
  question: 'a question mark',
  leaf: 'a leaf',
  star: 'a star',
  cloud: 'a rain cloud',
};

export class BottleSheet {
  /** The message on show, with the world it came from, until the owner closes it. */
  private reading: { world: WorldState; t: number } | null = null;

  constructor(
    private readonly sheet: Sheet,
    private readonly toast: (text: string, seconds?: number) => void,
    private readonly world: () => WorldState,
    private readonly talk: BottleTalk,
    private readonly save: () => void,
  ) {}

  /** The owner tapped the bottle: write into an empty one, read the fish's message, or learn why not. */
  open(): void {
    if (this.sheet.isOpen) return;
    const s = this.world();
    const fish = s.fish;
    const NAME = fish?.name ? fish.name.toUpperCase() : 'YOUR FISH';
    const b = bottleOf(s);
    const msg = fishMessage(s);
    if (msg) return this.read(s, msg);
    if (b.message?.from === 'owner') return this.toast(fish?.alive ? `${NAME} HAS NOT READ YOUR MESSAGE YET.` : 'YOUR MESSAGE WAITS IN THE BOTTLE.', 5);
    if (!fish?.alive) return this.toast(s.egg ? 'THE EGG CANNOT READ. WRITE WHEN THE FISH HAS HATCHED.' : 'THERE IS NO FISH TO READ IT.', 5);
    if (this.talk.thinking) return this.toast(`${NAME} IS STILL THINKING ABOUT WHAT YOU WROTE.`, 5);
    if (b.outbox) return this.toast(`${NAME} IS WRITING SOMETHING. LOOK AGAIN SOON.`, 5);
    this.write(s);
  }

  /** The page was hidden while the owner read: the message leaves the world now; the sheet still shows it. */
  hidden(): void {
    if (!this.reading) return;
    ownerClose(this.reading.world, false, this.reading.t);
    this.save();
  }

  private write(s: WorldState): void {
    const name = s.fish?.name || 'your fish';
    const box = document.createElement('div');
    box.style.cssText = 'display:flex;flex-direction:column;gap:4px';
    const ta = document.createElement('textarea');
    ta.maxLength = OWNER_MAX;
    ta.rows = 4;
    ta.placeholder = `Write to ${name}`;
    ta.setAttribute('aria-label', `A message for ${name}`);
    ta.style.cssText = 'min-height:6em;max-height:30vh;resize:none';
    const count = document.createElement('div');
    count.style.cssText = 'text-align:right;font-size:12px;line-height:16px';
    const recount = () => (count.textContent = `${ta.value.length} / ${OWNER_MAX}`);
    ta.addEventListener('input', recount);
    recount();
    box.append(ta, count);
    this.sheet.open({
      title: `A message for ${name}`,
      body: box,
      primary: {
        label: 'Put it in the bottle',
        onClick: (_v, sh) => {
          const text = ta.value;
          if (!text.trim()) {
            sh.hint('Write something first.');
            return;
          }
          const res = ownerWrite(s, text);
          if (!res.ok) {
            sh.hint(res.why === 'full' ? 'The bottle is not empty.' : 'Something is in the way. Try again soon.');
            return;
          }
          ta.value = '';
          sh.close();
          this.save();
          this.toast('YOUR MESSAGE IS IN THE BOTTLE.', 4);
        },
      },
      secondary: { label: 'Cancel', onClick: (sh) => sh.close() },
      hint: `${name} swims to the bottle to read it. Once read, it is gone.`,
    });
    // On a computer the owner can type at once; on a phone the keyboard waits for a tap.
    if (!window.matchMedia?.('(pointer: coarse)').matches) setTimeout(() => ta.focus(), 40);
  }

  private read(s: WorldState, msg: BottleMessage): void {
    const name = s.fish?.name || 'your fish';
    this.reading = { world: s, t: msg.t };
    const width = Math.min(640, window.innerWidth - 24) - 40;
    // Once the sheet is open, the letter is laid out again to the width its box has, and again
    // whenever the window changes size, so no line runs past the edge of the box.
    const fit = (el: HTMLElement): void => {
      if (!msg.text || msg.mark) return;
      const lay = (): void => {
        if (!el.isConnected) {
          window.removeEventListener('resize', lay);
          return;
        }
        const room = el.clientWidth;
        if (room > 0) el.replaceChildren(pixelLetter(msg.text ?? '', room));
      };
      window.addEventListener('resize', lay);
      requestAnimationFrame(lay);
    };
    const body = (): HTMLElement => {
      const wrapEl = document.createElement('div');
      wrapEl.style.cssText = 'padding:10px 0';
      if (msg.mark) {
        wrapEl.append(pixelMark(MARKS[msg.mark], `A drawing: ${MARK_WORDS[msg.mark] ?? msg.mark}`));
        const cap = document.createElement('div');
        cap.style.cssText = 'text-align:center;margin-top:8px;font-size:12px;line-height:16px;text-transform:uppercase';
        cap.textContent = `${name} drew this.`;
        wrapEl.append(cap);
      } else wrapEl.append(pixelLetter(msg.text ?? '', width));
      fit(wrapEl);
      return wrapEl;
    };
    const title = msg.unprompted ? `${name} left you a message` : `A message from ${name}`;
    const finish = (warned: boolean) => {
      const r = this.reading;
      this.reading = null;
      if (r) ownerClose(r.world, warned, r.t);
      this.sheet.close();
      this.save();
    };
    const view = (): void =>
      this.sheet.open({
        title,
        body: body(),
        primary: { label: 'Close', onClick: () => tryClose() },
        hideSecondary: true,
        onEscape: () => tryClose(),
        // However the sheet closes, the message goes.
        onClose: () => {
          const r = this.reading;
          this.reading = null;
          if (r) {
            ownerClose(r.world, false, r.t);
            this.save();
          }
        },
      });
    const tryClose = (): void => {
      if (!shouldWarn(this.reading?.world ?? s)) return finish(false);
      this.sheet.open({
        title: 'This message will be gone once you close it.',
        body: body(),
        primary: { label: 'Close it', onClick: () => finish(true) },
        secondary: { label: 'Keep reading', onClick: () => view() },
        onEscape: () => view(),
        onClose: () => {
          const r = this.reading;
          this.reading = null;
          if (r) {
            ownerClose(r.world, true, r.t);
            this.save();
          }
        },
      });
    };
    view();
  }
}
