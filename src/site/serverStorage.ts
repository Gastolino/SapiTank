/**
 * Storage for the tank on the site: the saved world lives on the server, and
 * everything else the page keeps (time speed, flags, a rest after Claude was
 * asked too much) stays in the browser. The game saves every few seconds; this
 * sends the world to the server at most every half minute, and at once when the
 * page is hidden, with a request that outlives the page if it is closing. The
 * server keeps a version number, so a tab saving from an older copy is told so
 * and reloads instead of overwriting the newer tank.
 */

/** What the server hands the tank page before the game starts. */
export interface ServerBoot {
  /** The saved file, as the game wrote it, or null for a new owner. */
  file: string | null;
  version: number;
  tester: boolean;
  /** Whether the owner's fish can ask Claude: through their subscription, their own key, or not at all. */
  mind: 'subscription' | 'own_key' | 'tester' | null;
}

export interface ServerStorageDeps {
  boot: ServerBoot;
  /** The key the game saves the world under. */
  worldKey: string;
  /** Where the other keys go. */
  local: Storage;
  fetch: typeof fetch;
  now: () => number;
  hidden: () => boolean;
  /** Another tab or device saved a newer tank. */
  onStale: () => void;
  /** The session ended, so the owner has to sign in again. */
  onSignedOut: () => void;
  /** Saving has failed three times in a row, or the tank is too large to keep. */
  onTrouble: (why: 'unreachable' | 'too_large') => void;
}

/** The least time between two saves sent to the server while the page is in view. */
export const PUSH_EVERY_MS = 30_000;
/** Browsers drop a request that outlives its page when its body is larger than about 64 KB. */
const KEEPALIVE_LIMIT = 60_000;

export class ServerStorage implements Storage {
  private file: string | null;
  private version: number;
  private dirty = false;
  private inFlight = false;
  private lastPush = -Infinity;
  private failures = 0;
  /** Whether the server already said this tank is stale, after which nothing more is sent. */
  private stale = false;

  constructor(private readonly d: ServerStorageDeps) {
    this.file = d.boot.file;
    this.version = d.boot.version;
  }

  getItem(key: string): string | null {
    return key === this.d.worldKey ? this.file : this.d.local.getItem(key);
  }

  setItem(key: string, value: string): void {
    if (key !== this.d.worldKey) {
      try {
        this.d.local.setItem(key, value);
      } catch {
        // A full browser store loses a setting, not the tank, which is on the server.
      }
      return;
    }
    this.file = value;
    this.dirty = true;
    this.maybePush();
  }

  removeItem(key: string): void {
    if (key === this.d.worldKey) {
      this.file = null;
      return;
    }
    this.d.local.removeItem(key);
  }

  clear(): void {
    this.d.local.clear();
  }

  key(i: number): string | null {
    return this.d.local.key(i);
  }

  get length(): number {
    return this.d.local.length;
  }

  /** Sends the world now if it changed, the last send has answered, and enough time has passed or the page is hidden. */
  maybePush(): void {
    if (!this.dirty || this.inFlight || this.stale || this.file === null) return;
    const hidden = this.d.hidden();
    if (!hidden && this.d.now() - this.lastPush < PUSH_EVERY_MS) return;
    void this.push(hidden);
  }

  private async push(closing: boolean): Promise<void> {
    const body = JSON.stringify({ file: this.file, version: this.version });
    this.dirty = false;
    this.inFlight = true;
    this.lastPush = this.d.now();
    try {
      const res = await this.d.fetch('/api/tank', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body,
        credentials: 'same-origin',
        keepalive: closing && body.length < KEEPALIVE_LIMIT,
      });
      if (res.ok) {
        const j = (await res.json()) as { version?: unknown };
        if (typeof j.version === 'number') this.version = j.version;
        this.failures = 0;
        return;
      }
      if (res.status === 409) {
        this.stale = true;
        this.d.onStale();
        return;
      }
      if (res.status === 401) {
        this.d.onSignedOut();
        return;
      }
      if (res.status === 413) {
        this.d.onTrouble('too_large');
        return;
      }
      this.failed();
    } catch {
      this.failed();
    } finally {
      this.inFlight = false;
    }
  }

  private failed(): void {
    // The tank is still unsaved: the next save from the game tries again.
    this.dirty = true;
    this.failures++;
    if (this.failures === 3) this.d.onTrouble('unreachable');
  }
}
