import { PUSH_EVERY_MS, ServerStorage } from '../src/site/serverStorage';
import type { ServerStorageDeps } from '../src/site/serverStorage';

const memory = (): Storage => {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
};

const setup = (answer: (body: { file: string; version: number }) => Response | Promise<Response>) => {
  let clock = 1_000_000;
  let hidden = false;
  const sent: { body: { file: string; version: number }; keepalive: boolean }[] = [];
  const events: string[] = [];
  const deps: ServerStorageDeps = {
    boot: { file: 'old', version: 4, tester: false, mind: null },
    worldKey: 'world',
    local: memory(),
    fetch: (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      sent.push({ body, keepalive: !!init.keepalive });
      return answer(body);
    }) as unknown as typeof fetch,
    now: () => clock,
    hidden: () => hidden,
    onStale: () => events.push('stale'),
    onSignedOut: () => events.push('signed_out'),
    onTrouble: (why) => events.push(why),
  };
  return {
    s: new ServerStorage(deps),
    sent,
    events,
    deps,
    advance: (ms: number) => void (clock += ms),
    hide: () => void (hidden = true),
  };
};

const ok = (version: number) => new Response(JSON.stringify({ version }), { status: 200 });
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('the tank saved to the server', () => {
  it('reads the world from what the server handed the page, and other keys from the browser', () => {
    const t = setup(() => ok(5));
    expect(t.s.getItem('world')).toBe('old');
    t.s.setItem('speed', '60');
    expect(t.deps.local.getItem('speed')).toBe('60');
    expect(t.sent.length).toBe(0);
  });

  it('sends at most every half minute while the page is in view, with the version it holds', async () => {
    let v = 4;
    const t = setup(() => ok(++v));
    t.s.setItem('world', 'a');
    await settle();
    expect(t.sent.map((x) => x.body)).toEqual([{ file: 'a', version: 4 }]);
    t.advance(5000);
    t.s.setItem('world', 'b');
    await settle();
    expect(t.sent.length).toBe(1);
    t.advance(PUSH_EVERY_MS);
    t.s.setItem('world', 'c');
    await settle();
    expect(t.sent.map((x) => x.body)).toEqual([
      { file: 'a', version: 4 },
      { file: 'c', version: 5 },
    ]);
    expect(t.s.getItem('world')).toBe('c');
  });

  it('sends at once when the page is hidden, with a request that outlives the page', async () => {
    const t = setup(() => ok(5));
    t.s.setItem('world', 'a');
    await settle();
    t.advance(1000);
    t.hide();
    t.s.setItem('world', 'b');
    await settle();
    expect(t.sent[1]).toEqual({ body: { file: 'b', version: 5 }, keepalive: true });
  });

  it('stops and tells the page when another window saved a newer tank', async () => {
    const t = setup(() => new Response('{"error":"stale"}', { status: 409 }));
    t.s.setItem('world', 'a');
    await settle();
    expect(t.events).toEqual(['stale']);
    t.advance(PUSH_EVERY_MS);
    t.s.setItem('world', 'b');
    await settle();
    expect(t.sent.length).toBe(1);
  });

  it('keeps trying after failures and tells the page on the third', async () => {
    const t = setup(() => {
      throw new Error('offline');
    });
    for (let i = 0; i < 3; i++) {
      t.s.setItem('world', `w${i}`);
      await settle();
      t.advance(PUSH_EVERY_MS);
    }
    expect(t.sent.length).toBe(3);
    expect(t.events).toEqual(['unreachable']);
  });

  it('sends the owner to sign in when the session has ended', async () => {
    const t = setup(() => new Response('{}', { status: 401 }));
    t.s.setItem('world', 'a');
    await settle();
    expect(t.events).toEqual(['signed_out']);
  });
});
