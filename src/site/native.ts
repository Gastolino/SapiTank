/**
 * The bridge to the iPhone app. Inside the app the site's pages run in a web
 * view, and the app adds what a page cannot do by itself: Apple Health, the
 * phone's calendar, music the phone plays, the system's share sheet, sign-in
 * sheets for linked services, App Store purchases and local notifications.
 *
 * A page asks with `native.call(method, params)`; the app answers through
 * `window.__aquarimoReply`. The app also tells the page of events, such as a
 * finished link, through `window.__aquarimoEvent`. In a browser there is no
 * bridge: `native.available` is false and every call is refused.
 */

/** Steps and time in daylight for the owner's day so far, from Apple Health; null where Health has none. */
export interface HealthToday {
  day: string;
  steps: number | null;
  daylightMinutes: number | null;
}

export interface Busy {
  start: number;
  end: number;
}

export interface NativeMethods {
  'app.info': [Record<string, never>, { version: string; build: string }];
  'health.request': [Record<string, never>, { asked: boolean }];
  'health.today': [Record<string, never>, HealthToday];
  'calendar.request': [Record<string, never>, { granted: boolean }];
  'calendar.busy': [{ from: number; to: number }, { busy: Busy[] }];
  /** Minutes another app (Spotify, Apple Music, a podcast player) played sound while Aquarimo was open, today. */
  'music.today': [Record<string, never>, { day: string; minutes: number }];
  /** Opens a provider's sign-in in the system's sheet; resolves with the address it came back to. */
  'link.open': [{ url: string }, { callback: string }];
  'share.image': [{ image: string; text: string; url: string }, { completed: boolean }];
  'store.buy': [{ productId: string; appAccountToken: string }, { transactionId: string }];
  'store.restore': [Record<string, never>, { transactionIds: string[] }];
  'store.manage': [Record<string, never>, Record<string, never>];
  'notify.request': [Record<string, never>, { granted: boolean }];
  'notify.schedule': [{ items: { id: string; at: number; title: string; body: string }[] }, Record<string, never>];
}
export type NativeMethod = keyof NativeMethods;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
}

interface Host {
  webkit?: { messageHandlers?: { aquarimo?: { postMessage: (m: unknown) => void } } };
  __aquarimoReply?: (id: number, result: unknown, error: string | null) => void;
  __aquarimoEvent?: (name: string, payload: unknown) => void;
}

const host = (typeof window === 'undefined' ? {} : window) as unknown as Host;
const pending = new Map<number, Pending>();
const listeners = new Map<string, Set<(payload: unknown) => void>>();
let nextId = 1;

host.__aquarimoReply = (id, result, error) => {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  if (error) p.reject(new Error(error));
  else p.resolve(result);
};
host.__aquarimoEvent = (name, payload) => {
  for (const fn of listeners.get(name) ?? []) fn(payload);
};

export const native = {
  /** Whether this page runs inside the iPhone app. */
  get available(): boolean {
    return !!host.webkit?.messageHandlers?.aquarimo;
  },
  call<M extends NativeMethod>(method: M, params: NativeMethods[M][0]): Promise<NativeMethods[M][1]> {
    const bridge = host.webkit?.messageHandlers?.aquarimo;
    if (!bridge) return Promise.reject(new Error('not_in_app'));
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      bridge.postMessage({ id, method, params });
    });
  },
  on(name: 'foreground' | 'background', fn: (payload: unknown) => void): () => void {
    const set = listeners.get(name) ?? new Set();
    set.add(fn);
    listeners.set(name, set);
    return () => set.delete(fn);
  },
};

/** The owner's own date, as YYYY-MM-DD, which Apple Health's totals and the world's cursors use. */
export const localDay = (d = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The owner's day from local midnight to the next, in milliseconds since 1970. */
export const localDayBounds = (d = new Date()): { from: number; to: number } => {
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const to = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  return { from, to };
};

/**
 * Links a service from inside the app: the server gives the provider's address,
 * the app opens it in the system's sign-in sheet, and this page, which holds
 * the owner's cookie, completes the link with the state that came back.
 */
export const linkInApp = async (service: string): Promise<'linked' | 'declined' | 'failed'> => {
  const res = await fetch(`/api/links/${service}/url`, { credentials: 'same-origin' });
  if (!res.ok) return 'failed';
  const { url } = (await res.json()) as { url: string };
  let callback: string;
  try {
    ({ callback } = await native.call('link.open', { url }));
  } catch (err) {
    return (err as Error).message === 'cancelled' ? 'declined' : 'failed';
  }
  const back = new URL(callback);
  const result = back.searchParams.get('result');
  if (result === 'declined') return 'declined';
  const state = back.searchParams.get('state');
  if (result !== 'ok' || !state) return 'failed';
  const done = await fetch('/api/links/complete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ state }),
    credentials: 'same-origin',
  });
  return done.ok ? 'linked' : 'failed';
};
