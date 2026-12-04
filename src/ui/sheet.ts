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
  hint?: string;
}

const CSS = `
#sheet { position: fixed; inset: 0; display: none; align-items: center; justify-content: center; padding: max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom)); }
#sheet.open { display: flex; }
#sheet .box { display: flex; flex-direction: column; gap: 10px; width: min(640px, 100%); max-height: 100%; padding: 14px; border: 3px solid var(--ink); background: var(--paper); color: var(--ink); font: 13px/1.35 ui-monospace, Menlo, Consolas, monospace; }
#sheet .title { text-transform: uppercase; letter-spacing: 1px; }
#sheet textarea { flex: 1 1 auto; min-height: 40vh; resize: none; font: 11px/1.35 ui-monospace, Menlo, Consolas, monospace; color: var(--ink); background: var(--paper); border: 2px solid var(--ink); padding: 6px; white-space: pre; overflow: auto; }
#sheet input { font: 16px ui-monospace, Menlo, Consolas, monospace; color: var(--ink); background: var(--paper); border: 2px solid var(--ink); padding: 8px; outline: none; }
#sheet .actions { display: flex; gap: 8px; flex-wrap: wrap; }
#sheet button { flex: 1 1 auto; min-height: 44px; font: 14px ui-monospace, Menlo, Consolas, monospace; text-transform: uppercase; letter-spacing: 1px; border: 2px solid var(--ink); cursor: pointer; }
#sheet button.primary { color: var(--paper); background: var(--ink); }
#sheet button.secondary { color: var(--ink); background: var(--paper); }
#sheet button:focus-visible, #sheet input:focus-visible, #sheet textarea:focus-visible { outline: 2px dashed var(--ink); outline-offset: 2px; }
#sheet .hint { min-height: 1.3em; text-transform: uppercase; }
`;

export class Sheet {
  private root: HTMLDivElement;
  private titleEl: HTMLDivElement;
  private textEl: HTMLTextAreaElement;
  private inputEl: HTMLInputElement;
  private primaryEl: HTMLButtonElement;
  private secondaryEl: HTMLButtonElement;
  private hintEl: HTMLDivElement;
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
      '<textarea readonly aria-label="Report text"></textarea>' +
      '<input type="text" maxlength="280" autocomplete="off" spellcheck="true" aria-label="Note" />' +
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
    this.primaryEl.addEventListener('click', () => {
      if (this.opts) void this.opts.primary.onClick(this.inputEl.value, this);
    });
    this.secondaryEl.addEventListener('click', () => {
      if (this.opts?.secondary) this.opts.secondary.onClick(this);
      else this.close();
    });
    this.inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.primaryEl.click();
      }
    });
    this.root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close();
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
    this.hint(opts.hint ?? '');
    this.root.classList.add('open');
    setTimeout(() => (opts.input ? this.inputEl.focus() : this.primaryEl.focus()), 30);
  }

  close(): void {
    this.root.classList.remove('open');
    this.opts = null;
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
    try {
      this.textEl.focus();
      this.textEl.select();
      if (document.execCommand('copy')) return true;
    } catch {
      // The text stays selected for a manual copy.
    }
    this.textEl.focus();
    this.textEl.select();
    return false;
  }
}
