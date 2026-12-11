/**
 * The tank page of the site. It fetches the owner's tank from the server,
 * hands the game the server's storage and, when the owner's fish has a mind,
 * a way to ask Claude through the server, and then starts the game. The game
 * itself is the same code as the standalone tank.
 */
import type { ServerBoot } from './serverStorage';

interface SampleError {
  code: string;
  reason?: string;
}

/** The answers already given in this visit, so a repeated question costs nothing within a day. */
const answers = new Map<string, { at: number; result: unknown }>();

const siteSample = {
  json: async (input: string, opts?: { modelTier?: string; signal?: AbortSignal; cache?: boolean | { gcTime?: number } }): Promise<unknown> => {
    const keep = typeof opts?.cache === 'object' ? (opts.cache.gcTime ?? 0) : 0;
    // The gear decides which model answers on the server; an answer is kept apart from one given in another gear.
    const tier = opts?.modelTier ?? 'default';
    const kept = `${tier}\n${input}`;
    const known = answers.get(kept);
    if (known && Date.now() - known.at < keep) return known.result;
    let res: Response;
    try {
      res = await fetch('/api/mind/sample', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input, tier }),
        credentials: 'same-origin',
        signal: opts?.signal,
      });
    } catch (err) {
      throw { code: (err as { name?: string })?.name === 'AbortError' ? 'cancelled' : 'upstream_error' } satisfies SampleError;
    }
    const j = (await res.json().catch(() => ({}))) as { result?: unknown; error?: SampleError };
    if (!res.ok || j.error) throw j.error ?? ({ code: res.status === 401 ? 'not_granted' : 'upstream_error' } satisfies SampleError);
    if (keep) answers.set(kept, { at: Date.now(), result: j.result });
    return j.result;
  },
};

void (async () => {
  const res = await fetch('/api/tank', { credentials: 'same-origin' });
  if (res.status === 401) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    location.href = j.error === 'passkey_needed' ? '/passkey?next=/tank' : '/?signin=1';
    return;
  }
  if (!res.ok) {
    document.body.textContent = 'The tank could not be reached. Reload the page to try again.';
    return;
  }
  const boot = (await res.json()) as ServerBoot;
  const w = window as unknown as { __SAPITANK_SERVER__?: ServerBoot; claude?: { use: (name: string) => Promise<unknown> } };
  w.__SAPITANK_SERVER__ = boot;
  // Without a subscription or the owner's own key there is no way to ask, and the game shows asking switched off.
  if (boot.mind) w.claude = { use: async (name: string) => (name === 'sample' ? siteSample : null) };
  await import('../main');
})();
