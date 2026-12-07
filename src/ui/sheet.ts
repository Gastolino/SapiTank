/**
 * A plain HTML sheet over the tank, for the two things the pixel HUD cannot
 * do well: typing a note and copying a long text. It uses real form controls,
 * so the browser's own text input and clipboard work, including inside the
 * sandboxed frame of a published page.
 */

export interface SheetOptions {
  title: string;
  /** Read-only text to show, for copying. */
  text?: string;
  /** A single-line input, for a note. */
  input?: { placeholder: string; value?: string };
  primary: { label: string; onClick: (value: string, sheet: Sheet) => void | Promise<void> };
  secondary?: { label: string; onClick: (sheet: Sheet) => void };
  /** Extra buttons in a row above the main ones, such as one-tap tags or more copy formats. */
  extra?: { label: string; onClick: (value: string, sheet: Sheet) => void | Promise<void> }[];
  /** A caption for the extra buttons. */
  extraLabel?: string;
  hint?: string;
  /** Called whenever the sheet closes, however it closes. */
  onClose?: () => void;
  /** Content of its own, shown under the title, such as a message drawn in the pixel font. */
  body?: HTMLElement;
  /** What Escape does instead of closing, for a sheet that must ask before it closes. */
  onEscape?: (sheet: Sheet) => void;
  /** Shows only the primary button. */
  hideSecondary?: boolean;
}

import { pixelFontCss } from './pixelFont';

const CSS = `${pixelFontCss}
#sheet { position: fixed; inset: 0; display: none; align-items: center; justify-content: center; padding: max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom)); }
#sheet.open { display: flex; }
#sheet .box { display: flex; flex-direction: column; gap: 10px; width: min(640px, 100%); max-height: 100%; padding: 14px; border: 3px solid var(--ink); background: var(--paper); color: var(--ink); font: 18px/24px 'Aquarimo Pixel', ui-monospace, monospace; -webkit-font-smoothing: none; text-transform: uppercase; }
#sheet .title { text-transform: uppercase; }
#sheet textarea { flex: 1 1 auto; min-height: 40vh; resize: none; font: 18px/24px 'Aquarimo Pixel', ui-monospace, monospace; color: var(--ink); background: var(--paper); border: 2px solid var(--ink); padding: 6px; white-space: pre-wrap; overflow: auto; }
#sheet input { font: 18px/24px 'Aquarimo Pixel', ui-monospace, monospace; color: var(--ink); background: var(--paper); border: 2px solid var(--ink); padding: 8px; outline: none; }
#sheet .actions { display: flex; gap: 8px; flex-wrap: wrap; }
#sheet button { flex: 1 1 auto; min-height: 44px; font: 18px/24px 'Aquarimo Pixel', ui-monospace, monospace; text-transform: uppercase; border: 2px solid var(--ink); cursor: pointer; }
#sheet button.primary { color: var(--paper); background: var(--ink); }
#sheet button.secondary { color: var(--ink); background: var(--paper); }
#sheet button:focus-visible, #sheet input:focus-visible, #sheet textarea:focus-visible { outline: 2px dashed var(--ink); outline-offset: 2px; }
#sheet .hint { min-height: 1.3em; text-transform: uppercase; }
#sheet .extra { display: flex; gap: 6px; flex-wrap: wrap; }
#sheet .extra button { flex: 1 1 auto; min-height: 40px; font-size: 12px; line-height: 16px; color: var(--ink); background: var(--paper); }
#sheet .extra-label { text-transform: uppercase; font-size: 12px; line-height: 16px; }
/* On a narrow phone the font's pixel is two screen pixels, as the menus' is; the writing box keeps 16px so the phone does not zoom in on it. */
@media (max-width: 371px) { #sheet .box, #sheet button { font-size: 12px; line-height: 16px; } #sheet textarea, #sheet input { font-size: 16px; line-height: 20px; } }
#sheet .body { flex: 0 1 auto; min-height: 0; overflow: auto; }
`;

export class Sheet {
  private root: HTMLDivElement;
  private titleEl: HTMLDivElement;
  private textEl: HTMLTextAreaElement;
  private inputEl: HTMLInputElement;
  private primaryEl: HTMLButtonElement;
  private secondaryEl: HTMLButtonElement;
  private hintEl: HTMLDivElement;
  private extraEl: HTMLDivElement;
  private extraLabelEl: HTMLDivElement;
  private bodyEl: HTMLDivElement;
  private opts: SheetOptions | null = null;

  constructor() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root = document.createElement('div');
    this.root.id = 'sheet';
    this.root.innerHTML =
      '<div class="box" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
      '<div class="title" id="sheet-title"></div>' +
      '<div class="body"></div>' +
      '<textarea readonly aria-label="Report text"></textarea>' +
      '<input type="text" maxlength="280" autocomplete="off" spellcheck="true" aria-label="Note" />' +
      '<div class="extra-label"></div>' +
      '<div class="extra"></div>' +
      '<div class="hint" aria-live="polite"></div>' +
      '<div class="actions"><button type="button" class="primary"></button><button type="button" class="secondary"></button></div>' +
      '</div>';
    document.body.appendChild(this.root);
    this.titleEl = this.root.querySelector('.title') as HTMLDivElement;
    this.textEl = this.root.querySelector('textarea') as HTMLTextAreaElement;
    this.inputEl = this.root.querySelector('input') as HTMLInputElement;
    this.primaryEl = this.root.querySelector('button.primary') as HTMLButtonElement;
    this.secondaryEl = this.root.querySelector('button.secondary') as HTMLButtonElement;
    this.hintEl = this.root.querySelector('.hint') as HTMLDivElement;
    this.extraEl = this.root.querySelector('.extra') as HTMLDivElement;
    this.extraLabelEl = this.root.querySelector('.extra-label') as HTMLDivElement;
    this.bodyEl = this.root.querySelector('.body') as HTMLDivElement;
    this.primaryEl.addEventListener('click', () => {
      if (this.opts) void this.opts.primary.onClick(this.inputEl.value, this);
    });
    this.secondaryEl.addEventListener('click', () => {
      if (this.opts?.secondary) this.opts.secondary.onClick(this);
      else this.close();
    });
    this.inputEl.addEventListener('keydown', (e) => {
      // The Enter that accepts an input-method candidate (Japanese, Chinese, Korean) is not a save.
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        this.primaryEl.click();
      }
    });
    // Escape closes the sheet wherever focus is, and Tab stays inside it while it is open.
    document.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (this.opts?.onEscape) this.opts.onEscape(this);
        else this.close();
      } else if (e.key === 'Tab') {
        const items = [...this.root.querySelectorAll<HTMLElement>('textarea, input, button')].filter((el) => el.offsetParent !== null);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        const inside = items.includes(document.activeElement as HTMLElement);
        if (e.shiftKey && (document.activeElement === first || !inside)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
          e.preventDefault();
          first.focus();
        }
      }
    });
    // Keep presses on the sheet from reaching the tank underneath.
    for (const type of ['pointerdown', 'pointerup', 'pointermove'] as const) this.root.addEventListener(type, (e) => e.stopPropagation());
  }

  get isOpen(): boolean {
    return this.root.classList.contains('open');
  }

  open(opts: SheetOptions): void {
    this.opts = opts;
    this.titleEl.textContent = opts.title;
    this.textEl.style.display = opts.text !== undefined ? '' : 'none';
    this.textEl.value = opts.text ?? '';
    this.inputEl.style.display = opts.input ? '' : 'none';
    this.inputEl.placeholder = opts.input?.placeholder ?? '';
    this.inputEl.value = opts.input?.value ?? '';
    this.primaryEl.textContent = opts.primary.label;
    this.secondaryEl.textContent = opts.secondary?.label ?? 'Close';
    this.secondaryEl.style.display = opts.hideSecondary ? 'none' : '';
    this.bodyEl.replaceChildren(...(opts.body ? [opts.body] : []));
    this.bodyEl.style.display = opts.body ? '' : 'none';
    this.extraEl.replaceChildren();
    this.extraLabelEl.textContent = opts.extra?.length ? (opts.extraLabel ?? '') : '';
    for (const x of opts.extra ?? []) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = x.label;
      b.addEventListener('click', () => {
        if (this.opts === opts) void x.onClick(this.inputEl.value, this);
      });
      this.extraEl.appendChild(b);
    }
    this.hint(opts.hint ?? '');
    this.root.classList.add('open');
    // On a touch screen the keyboard would cover the tag buttons, so the note field waits for a tap.
    const touch = window.matchMedia?.('(pointer: coarse)').matches;
    setTimeout(() => (opts.input && !touch ? this.inputEl.focus() : this.primaryEl.focus()), 30);
  }

  close(): void {
    const opts = this.opts;
    this.root.classList.remove('open');
    this.opts = null;
    // Whatever the sheet showed of its own goes with it.
    this.bodyEl.replaceChildren();
    opts?.onClose?.();
  }

  /** Replaces the sheet's text, for switching between export formats. */
  setText(text: string): void {
    this.textEl.value = text;
    this.textEl.scrollTop = 0;
  }

  hint(text: string): void {
    this.hintEl.textContent = text;
  }

  /** Copies the sheet's text, falling back to selecting it for a manual copy. */
  async copyText(): Promise<boolean> {
    const text = this.textEl.value;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to the selection-based copy.
    }
    // Safari selects a read-only field only when it is briefly editable.
    const ta = this.textEl;
    try {
      ta.readOnly = false;
      ta.focus();
      ta.setSelectionRange(0, text.length);
      if (document.execCommand('copy')) {
        ta.readOnly = true;
        return true;
      }
    } catch {
      // The text stays selected for a manual copy.
    }
    ta.readOnly = true;
    ta.focus();
    ta.setSelectionRange(0, text.length);
    return false;
  }
}
