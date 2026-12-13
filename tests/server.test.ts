import { createHmac } from 'node:crypto';
import { createApp } from '../server/app';
import type { Config } from '../server/app';
import { openDb } from '../server/db';
import type { Db } from '../server/db';
import type { WebAuthnLib } from '../server/passkeys';

/**
 * A stand-in for the WebAuthn library: a browser's response names the
 * credential, echoes the challenge, and signs "good" or not. The real library
 * is driven end to end by the browser check with a virtual authenticator.
 */
const fakeWebAuthn = (): WebAuthnLib => {
  let n = 0;
  return {
    generateRegistrationOptions: (async () => ({ challenge: `reg-${++n}` })) as unknown as WebAuthnLib['generateRegistrationOptions'],
    generateAuthenticationOptions: (async () => ({ challenge: `auth-${++n}` })) as unknown as WebAuthnLib['generateAuthenticationOptions'],
    verifyRegistrationResponse: (async (o: { response: { id: string; challenge: string }; expectedChallenge: string }) =>
      o.response.challenge === o.expectedChallenge
        ? { verified: true, registrationInfo: { credential: { id: o.response.id, publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ['internal'] }, credentialBackedUp: true } }
        : { verified: false }) as unknown as WebAuthnLib['verifyRegistrationResponse'],
    verifyAuthenticationResponse: (async (o: { response: { challenge: string; sig: string }; expectedChallenge: string; credential: { counter: number } }) => {
      if (o.response.sig !== 'good') throw new Error('bad signature');
      return o.response.challenge === o.expectedChallenge ? { verified: true, authenticationInfo: { newCounter: o.credential.counter + 1, credentialBackedUp: true } } : { verified: false };
    }) as unknown as WebAuthnLib['verifyAuthenticationResponse'],
  };
};

/** A server made from fakes: an in-memory database, a mailer that keeps what it sends, and a fetch that answers by URL. */
const harness = (over: Partial<Config> = {}) => {
  const db: Db = openDb(':memory:');
  const mail: { to: string; text: string }[] = [];
  const calls: { url: string; init?: RequestInit }[] = [];
  const replies: Record<string, (init?: RequestInit) => Response> = {};
  let clock = Date.UTC(2026, 11, 5, 12);
  let mailFails = false;
  const config: Config = { baseUrl: 'https://tank.test', secret: 'test-secret', testers: ['tester@example.com'], ...over };
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const key = Object.keys(replies).find((k) => url.startsWith(k));
    return key ? replies[key](init) : new Response('{}', { status: 404 });
  }) as typeof fetch;
  const app = createApp({
    db,
    config,
    mailer: {
      send: async (to, _s, text) => {
        if (mailFails) throw new Error('Resend answered 403: validation_error The aquarimo.com domain is not verified.');
        mail.push({ to, text });
      },
    },
    fetch: fakeFetch,
    pages: { html: (name) => `<html>${name}</html>` },
    now: () => clock,
    webauthn: fakeWebAuthn(),
  });
  /** The browser's cookies, kept as a browser keeps them. */
  const jar = new Map<string, string>();
  const keep = (res: Response) => {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(';');
      const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
      if (attrs.some((a) => /max-age=0/i.test(a.trim())) || value === '') jar.delete(name);
      else jar.set(name, value);
    }
    return res;
  };
  const send = async (path: string, init: { method?: string; body?: string; headers?: Record<string, string> }) => {
    const headers: Record<string, string> = { ...(init.headers ?? {}) };
    if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    return keep(await app.request(path, { method: init.method ?? 'GET', headers, body: init.body }));
  };
  const req = async (path: string, init: { method?: string; body?: unknown; raw?: string; headers?: Record<string, string> } = {}) =>
    send(path, {
      method: init.method,
      headers: { ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(init.headers ?? {}) },
      body: init.raw ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
    });
  /** Makes a passkey in this browser: the first after an email link, or another later. */
  const makePasskey = async (id: string) => {
    const o = await req('/api/passkey/register/options', { method: 'POST' });
    if (!o.ok) return o;
    const { challenge } = (await o.json()) as { challenge: string };
    return req('/api/passkey/register/verify', { method: 'POST', body: { response: { id, challenge }, name: 'iPhone' } });
  };
  /** Uses a passkey in this browser, signed well or badly. */
  const usePasskey = async (id: string, sig = 'good') => {
    const { challenge } = (await (await req('/api/passkey/login/options', { method: 'POST' })).json()) as { challenge: string };
    return req('/api/passkey/login/verify', { method: 'POST', body: { response: { id, challenge, sig } } });
  };
  /** The token in the newest sign-in email. */
  const lastToken = () => decodeURIComponent([...mail].reverse().find((m) => m.text.includes('/auth/verify'))!.text.match(/token=(\S+)/)![1]);
  /** Presses the button on the page a sign-in link opens. */
  const confirm = (t: string, headers: Record<string, string> = {}) =>
    send('/auth/verify', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams({ token: t }).toString() });
  /** Signs in as a browser would: the email link, then the owner's passkey, made the first time. */
  const signIn = async (email = 'owner@example.com', next?: string) => {
    await req('/api/auth/request', { method: 'POST', body: { email, next } });
    const res = await confirm(lastToken());
    const id = `cred-${email.toLowerCase()}`;
    const has = (db.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE id = ?').get(id) as { n: number }).n > 0;
    await (has ? usePasskey(id) : makePasskey(id));
    return res;
  };
  return {
    db,
    mail,
    calls,
    replies,
    req,
    signIn,
    lastToken,
    confirm,
    makePasskey,
    usePasskey,
    jar,
    advance: (ms: number) => void (clock += ms),
    now: () => clock,
    signOut: () => jar.clear(),
    failMail: (on: boolean) => void (mailFails = on),
  };
};

const tankFile = (n = 1) => JSON.stringify({ savedAtReal: n, state: { version: 1, n } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('signing in by emailed link', () => {
  it('sends a link whose page signs in once, when its button is pressed', async () => {
    const h = harness();
    await h.req('/api/auth/request', { method: 'POST', body: { email: 'owner@example.com' } });
    const t = h.lastToken();
    // Opening the link, as a mail scanner does, shows the page and uses nothing up.
    const opened = await h.req(`/auth/verify?token=${encodeURIComponent(t)}`);
    expect(await opened.text()).toBe('<html>signin</html>');
    expect(opened.headers.get('set-cookie')).toBeNull();
    const first = await h.signIn();
    expect(first.status).toBe(303);
    expect(first.headers.get('location')).toBe('/passkey?next=%2Ftank');
    expect(first.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(first.headers.get('set-cookie')).toMatch(/Secure/i);
    const me = await (await h.req('/api/me')).json();
    expect(me.email).toBe('owner@example.com');
    expect(me.mind).toBeNull();
    const again = await h.confirm(h.lastToken());
    expect(again.headers.get('location')).toBe('/?link=expired');
  });

  it('refuses an expired link and keeps no usable token in the database', async () => {
    const h = harness();
    await h.req('/api/auth/request', { method: 'POST', body: { email: 'owner@example.com' } });
    const token = decodeURIComponent(h.mail[0].text.match(/token=(\S+)/)![1]);
    const stored = h.db.prepare('SELECT token_hash FROM login_tokens').all() as { token_hash: string }[];
    expect(stored.some((r) => r.token_hash.includes(token))).toBe(false);
    h.advance(16 * 60_000);
    const res = await h.confirm(token);
    expect(res.headers.get('location')).toBe('/?link=expired');
  });

  it('sends at most five links an hour to one address', async () => {
    const h = harness();
    for (let i = 0; i < 5; i++) expect((await h.req('/api/auth/request', { method: 'POST', body: { email: 'a@example.com' } })).status).toBe(200);
    expect((await h.req('/api/auth/request', { method: 'POST', body: { email: 'a@example.com' } })).status).toBe(429);
    expect(h.mail.length).toBe(5);
    h.advance(3_600_001);
    expect((await h.req('/api/auth/request', { method: 'POST', body: { email: 'a@example.com' } })).status).toBe(200);
    expect((await h.req('/api/auth/request', { method: 'POST', body: { email: 'not an email' } })).status).toBe(400);
  });

  it('tells the page when the email could not be sent, without using up the hourly limit', async () => {
    const h = harness();
    h.failMail(true);
    const errors: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((m: string) => void errors.push(m));
    for (let i = 0; i < 6; i++) {
      const res = await h.req('/api/auth/request', { method: 'POST', body: { email: 'a@example.com' } });
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ error: 'mail_failed' });
    }
    spy.mockRestore();
    expect(errors[0]).toContain('domain is not verified');
    expect(errors[0]).not.toContain('a@example.com');
    h.failMail(false);
    expect((await h.req('/api/auth/request', { method: 'POST', body: { email: 'a@example.com' } })).status).toBe(200);
    expect(h.mail.length).toBe(1);
  });

  it('marks testers from the configuration, and signing out ends the session', async () => {
    const h = harness();
    await h.signIn('Tester@Example.com');
    expect((await (await h.req('/api/me')).json()).tester).toBe(true);
    await h.req('/api/auth/logout', { method: 'POST' });
    expect((await h.req('/api/me')).status).toBe(401);
  });

  it('serves the tank and account pages only to a signed-in owner', async () => {
    const h = harness();
    expect((await h.req('/')).status).toBe(200);
    expect((await h.req('/tank')).headers.get('location')).toBe('/?signin=1');
    await h.signIn();
    expect(await (await h.req('/tank')).text()).toBe('<html>tank</html>');
    expect(await (await h.req('/account')).text()).toBe('<html>account</html>');
  });
});

describe('the tank on the server', () => {
  it('stores a save, counts versions, and refuses one made from an older copy', async () => {
    const h = harness();
    await h.signIn();
    expect(await (await h.req('/api/tank')).json()).toMatchObject({ file: null, version: 0 });
    expect(await (await h.req('/api/tank', { method: 'PUT', body: { file: tankFile(1), version: 0 } })).json()).toEqual({ version: 1 });
    const stale = await h.req('/api/tank', { method: 'PUT', body: { file: tankFile(2), version: 0 } });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: 'stale', version: 1 });
    expect((await h.req('/api/tank', { method: 'PUT', body: { file: tankFile(3), version: 1 } })).status).toBe(200);
    expect(await (await h.req('/api/tank')).json()).toMatchObject({ file: tankFile(3), version: 2 });
  });

  it('refuses what is not a save, and a save past the size limit', async () => {
    const h = harness();
    await h.signIn();
    expect((await h.req('/api/tank', { method: 'PUT', body: { file: '{"state":{"version":2}}', version: 0 } })).status).toBe(400);
    expect((await h.req('/api/tank', { method: 'PUT', body: { file: 'x'.repeat(2_000_001), version: 0 } })).status).toBe(413);
  });

  it('keeps each owner to their own tank, and starting over empties it', async () => {
    const h = harness();
    await h.signIn('a@example.com');
    await h.req('/api/tank', { method: 'PUT', body: { file: tankFile(1), version: 0 } });
    await h.signIn('b@example.com');
    expect((await (await h.req('/api/tank')).json()).file).toBeNull();
    await h.signIn('a@example.com');
    await h.req('/api/tank', { method: 'DELETE' });
    expect(await (await h.req('/api/tank')).json()).toMatchObject({ file: null, version: 0 });
    h.signOut();
    expect((await h.req('/api/tank')).status).toBe(401);
  });
});

describe('paying for the mind', () => {
  const stripe = { secretKey: 'sk_test_x', priceId: 'price_1', webhookSecret: 'whsec_x' };
  const signed = (secret: string, body: string, t: number) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

  it('opens a checkout at Stripe for the signed-in owner', async () => {
    const h = harness({ stripe });
    h.replies['https://api.stripe.com/v1/checkout/sessions'] = () => json({ url: 'https://checkout.stripe.test/s' });
    await h.signIn();
    const r = await (await h.req('/api/billing/checkout', { method: 'POST' })).json();
    expect(r.url).toBe('https://checkout.stripe.test/s');
    const form = new URLSearchParams(String(h.calls[0].init!.body));
    expect(form.get('mode')).toBe('subscription');
    expect(form.get('line_items[0][price]')).toBe('price_1');
    expect(form.get('customer_email')).toBe('owner@example.com');
  });

  it('says billing is unavailable when Stripe is not configured', async () => {
    const h = harness();
    await h.signIn();
    expect((await h.req('/api/billing/checkout', { method: 'POST' })).status).toBe(503);
  });

  it('believes only signed webhooks, and a live subscription gives the fish a mind', async () => {
    const h = harness({ stripe });
    await h.signIn();
    const id = (h.db.prepare('SELECT id FROM users').get() as { id: string }).id;
    const t = Math.floor(h.now() / 1000);
    const done = JSON.stringify({ type: 'checkout.session.completed', data: { object: { client_reference_id: id, customer: 'cus_1' } } });
    expect((await h.req('/api/billing/webhook', { method: 'POST', raw: done, headers: { 'stripe-signature': signed('wrong', done, t) } })).status).toBe(400);
    expect((await h.req('/api/billing/webhook', { method: 'POST', raw: done, headers: { 'stripe-signature': signed('whsec_x', done, t - 600) } })).status).toBe(400);
    expect((await h.req('/api/billing/webhook', { method: 'POST', raw: done, headers: { 'stripe-signature': signed('whsec_x', done, t) } })).status).toBe(200);
    const sub = JSON.stringify({ type: 'customer.subscription.updated', data: { object: { customer: 'cus_1', status: 'active', current_period_end: t + 30 * 86400 } } });
    await h.req('/api/billing/webhook', { method: 'POST', raw: sub, headers: { 'stripe-signature': signed('whsec_x', sub, t) } });
    expect((await (await h.req('/api/me')).json()).mind).toBe('subscription');
    // The current API version puts the paid-until date on the subscription's items.
    await h.req('/api/billing/webhook', { method: 'POST', raw: JSON.stringify({ type: 'customer.subscription.deleted', data: { object: { customer: 'cus_1' } } }), headers: { 'stripe-signature': signed('whsec_x', JSON.stringify({ type: 'customer.subscription.deleted', data: { object: { customer: 'cus_1' } } }), t) } });
    expect((await (await h.req('/api/me')).json()).mind).toBeNull();
    const basil = JSON.stringify({ type: 'customer.subscription.created', data: { object: { customer: 'cus_1', status: 'active', items: { data: [{ current_period_end: t + 30 * 86400 }] } } } });
    await h.req('/api/billing/webhook', { method: 'POST', raw: basil, headers: { 'stripe-signature': signed('whsec_x', basil, t) } });
    expect((await (await h.req('/api/me')).json()).mind).toBe('subscription');
    const gone = JSON.stringify({ type: 'customer.subscription.deleted', data: { object: { customer: 'cus_1', status: 'canceled' } } });
    await h.req('/api/billing/webhook', { method: 'POST', raw: gone, headers: { 'stripe-signature': signed('whsec_x', gone, t) } });
    expect((await (await h.req('/api/me')).json()).mind).toBeNull();
  });

  it('seals the owner’s own key, which then answers for the fish', async () => {
    const h = harness();
    await h.signIn();
    expect((await h.req('/api/key', { method: 'PUT', body: { key: 'not-a-key' } })).status).toBe(400);
    const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz';
    h.replies['https://api.anthropic.com/v1/models'] = (init) =>
      json({ data: [] }, (init?.headers as Record<string, string>)['x-api-key'] === key ? 200 : 401);
    expect(await (await h.req('/api/key', { method: 'PUT', body: { key: 'sk-ant-api03-wrongwrongwrongwrongwrong' } })).json()).toEqual({ error: 'key_refused' });
    expect((await h.req('/api/key', { method: 'PUT', body: { key } })).status).toBe(200);
    expect((await (await h.req('/api/me')).json()).key).toMatchObject({ hint: 'wxyz', ok: true });
    expect(h.mail.some((m) => m.text.includes('ending in wxyz was saved'))).toBe(true);
    const row = h.db.prepare('SELECT api_key_sealed FROM users').get() as { api_key_sealed: string };
    expect(row.api_key_sealed).not.toContain('abcdefghij');
    expect((await (await h.req('/api/me')).json()).mind).toBe('own_key');
    h.replies['https://api.anthropic.com/v1/messages'] = () => json({ stop_reason: 'end_turn', content: [{ type: 'text', text: '```json\n{"accept":true}\n```' }] });
    const r = await (await h.req('/api/mind/sample', { method: 'POST', body: { input: 'A question.' } })).json();
    expect(r).toEqual({ result: { accept: true } });
    const asked = h.calls.find((c) => c.url.endsWith('/v1/messages'))!;
    expect((asked.init!.headers as Record<string, string>)['x-api-key']).toBe(key);
    // Anthropic later refuses the key: the account page says so.
    h.replies['https://api.anthropic.com/v1/messages'] = () => json({}, 401);
    await h.req('/api/mind/sample', { method: 'POST', body: { input: 'Again.' } });
    expect((await (await h.req('/api/me')).json()).key.ok).toBe(false);
  });

  it('deleting the account cancels billing at Stripe and removes every row', async () => {
    const h = harness({ stripe });
    h.replies['https://api.stripe.com/v1/customers/cus_9'] = () => json({ deleted: true });
    await h.signIn();
    h.db.prepare("UPDATE users SET stripe_customer = 'cus_9'").run();
    await h.req('/api/tank', { method: 'PUT', body: { file: tankFile(1), version: 0 } });
    expect((await h.req('/api/me', { method: 'DELETE' })).status).toBe(200);
    expect(h.calls.some((c) => c.url.endsWith('/customers/cus_9') && c.init?.method === 'DELETE')).toBe(true);
    for (const table of ['users', 'sessions', 'tanks']) expect((h.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n).toBe(0);
  });
});

describe('the mind asks Claude through the server', () => {
  const anthropic = { apiKey: 'sk-ant-server', model: 'claude-haiku-5-5', dailyCalls: 2 };
  const subscribe = (h: ReturnType<typeof harness>) =>
    h.db.prepare("UPDATE users SET sub_status = 'active', sub_until = ?").run(h.now() + 86_400_000);

  it('says not_granted to an owner with neither a subscription nor a key', async () => {
    const h = harness({ anthropic });
    await h.signIn();
    const res = await h.req('/api/mind/sample', { method: 'POST', body: { input: 'A question.' } });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: 'not_granted' } });
  });

  it('answers a subscriber up to the daily cap, then rests them until the limit resets', async () => {
    const h = harness({ anthropic });
    h.replies['https://api.anthropic.com/v1/messages'] = () => json({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":1}' }] });
    await h.signIn();
    subscribe(h);
    for (let i = 0; i < 2; i++) expect((await h.req('/api/mind/sample', { method: 'POST', body: { input: 'Q' } })).status).toBe(200);
    const third = await h.req('/api/mind/sample', { method: 'POST', body: { input: 'Q' } });
    expect(third.status).toBe(429);
    expect(await third.json()).toEqual({ error: { code: 'rate_limited', reason: 'usage_limit' } });
    expect((h.calls[0].init!.headers as Record<string, string>)['x-api-key']).toBe('sk-ant-server');
    h.advance(86_400_000);
    subscribe(h);
    expect((await h.req('/api/mind/sample', { method: 'POST', body: { input: 'Q' } })).status).toBe(200);
  });

  it('lets a tester’s fish ask with the site’s key, without a subscription or a key of their own', async () => {
    const h = harness({ anthropic, testers: [] });
    h.replies['https://api.anthropic.com/v1/messages'] = () => json({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":1}' }] });
    await h.signIn('late@example.com');
    expect((await (await h.req('/api/me')).json()).mind).toBeNull();
    // Listed as a tester after the account was made: the setting counts from the next request.
    const h2 = harness({ anthropic, testers: ['late@example.com'] });
    h2.replies['https://api.anthropic.com/v1/messages'] = () => json({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":1}' }] });
    await h2.signIn('late@example.com');
    h2.db.prepare('UPDATE users SET tester = 0').run();
    const me = await (await h2.req('/api/me')).json();
    expect(me).toMatchObject({ mind: 'tester', tester: true });
    expect((await h2.req('/api/mind/sample', { method: 'POST', body: { input: 'Q' } })).status).toBe(200);
    expect((h2.calls.find((c) => c.url.endsWith('/v1/messages'))!.init!.headers as Record<string, string>)['x-api-key']).toBe('sk-ant-server');
  });

  it('passes on a refusal, an empty answer and an answer that is not JSON in the codes the game knows', async () => {
    const h = harness({ anthropic: { ...anthropic, dailyCalls: 10 } });
    await h.signIn();
    subscribe(h);
    const answer = (msg: unknown) => {
      h.replies['https://api.anthropic.com/v1/messages'] = () => json(msg);
    };
    const code = async () => ((await (await h.req('/api/mind/sample', { method: 'POST', body: { input: 'Q' } })).json()) as { error: { code: string } }).error.code;
    answer({ stop_reason: 'refusal', content: [] });
    expect(await code()).toBe('refused');
    answer({ stop_reason: 'end_turn', content: [] });
    expect(await code()).toBe('empty_completion');
    answer({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'yes, gladly' }] });
    expect(await code()).toBe('invalid_json');
    h.replies['https://api.anthropic.com/v1/messages'] = () => json({}, 429);
    expect(await code()).toBe('rate_limited');
  });
});

describe('linked services', () => {
  it('lists the services, with presence always on and the iPhone ones not available on the web', async () => {
    const h = harness();
    await h.signIn();
    const { services } = await (await h.req('/api/links')).json();
    const by = Object.fromEntries(services.map((s: { id: string }) => [s.id, s]));
    expect(by.presence.enabled).toBe(true);
    expect(by.steps.available).toBe(false);
    expect(by.spotify.available).toBe(false);
    expect(by.weather.available).toBe(true);
  });

  it('keeps only a rounded, sealed place for the weather and asks Open-Meteo with it', async () => {
    const h = harness();
    h.replies['https://api.open-meteo.com/'] = () => json({ current: { temperature_2m: 11.5, cloud_cover: 80, precipitation: 0.2, is_day: 1 } });
    await h.signIn();
    expect((await h.req('/api/links/weather', { method: 'PUT', body: { enabled: true, lat: 51.50735, lon: -0.12776 } })).status).toBe(200);
    const row = h.db.prepare("SELECT data_sealed FROM links WHERE service = 'weather'").get() as { data_sealed: string };
    expect(row.data_sealed).not.toContain('51.5');
    const { weather } = await (await h.req('/api/weather')).json();
    expect(weather).toEqual({ temperature: 11.5, cloud: 80, rain: 0.2, day: true });
    expect(h.calls[0].url).toContain('latitude=51.5&longitude=-0.1&');
    await h.req('/api/links/weather', { method: 'DELETE' });
    expect((await (await h.req('/api/weather')).json()).weather).toBeNull();
  });

  it('links Spotify only with a state the server signed for this owner', async () => {
    const h = harness({ spotify: { clientId: 'cid', clientSecret: 'csecret' } });
    h.replies['https://accounts.spotify.com/api/token'] = () => json({ refresh_token: 'rt-1', access_token: 'at' });
    await h.signIn();
    const start = await h.req('/api/links/spotify/start');
    const auth = new URL(start.headers.get('location')!);
    expect(auth.host).toBe('accounts.spotify.com');
    const state = auth.searchParams.get('state')!;
    expect((await h.req(`/api/links/spotify/callback?state=${encodeURIComponent(state + 'x')}&code=c`)).headers.get('location')).toBe('/account?link=failed');
    expect((await h.req(`/api/links/spotify/callback?state=${encodeURIComponent(state)}&code=c`)).headers.get('location')).toBe('/account?link=spotify');
    const { services } = await (await h.req('/api/links')).json();
    expect(services.find((s: { id: string }) => s.id === 'spotify').enabled).toBe(true);
    h.advance(11 * 60_000);
    expect((await h.req(`/api/links/spotify/callback?state=${encodeURIComponent(state)}&code=c`)).headers.get('location')).toBe('/account?link=failed');
  });
});

describe('safety', () => {
  it('needs a sign-in from the last fifteen minutes to change the key, empty the tank or delete the account', async () => {
    const h = harness();
    h.replies['https://api.anthropic.com/v1/models'] = () => json({ data: [] });
    await h.signIn();
    h.advance(16 * 60_000);
    const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz';
    for (const [path, method, body] of [
      ['/api/key', 'PUT', { key }],
      ['/api/key', 'DELETE', undefined],
      ['/api/tank', 'DELETE', undefined],
      ['/api/me', 'DELETE', undefined],
    ] as const) {
      const res = await h.req(path, { method, body });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'reauth' });
    }
    // A link asked for from the account page brings the owner back there, fresh.
    const back = await h.signIn('owner@example.com', '/account');
    expect(back.headers.get('location')).toBe('/passkey?next=%2Faccount');
    expect((await h.req('/api/key', { method: 'PUT', body: { key } })).status).toBe(200);
  });

  it('refuses a change sent from another site with the owner’s cookie', async () => {
    const h = harness();
    await h.signIn();
    const res = await h.req('/api/tank', { method: 'DELETE', headers: { origin: 'https://evil.test' } });
    expect(res.status).toBe(403);
    expect((await h.req('/api/tank', { method: 'DELETE', headers: { origin: 'https://tank.test' } })).status).toBe(200);
    const t = (await h.req('/api/auth/request', { method: 'POST', body: { email: 'x@example.com' } }), h.lastToken());
    expect((await h.confirm(t, { origin: 'https://evil.test' })).status).toBe(403);
  });

  it('lets one network address ask for at most twenty links an hour', async () => {
    const h = harness();
    const ask = (i: number) => h.req('/api/auth/request', { method: 'POST', body: { email: `p${i}@example.com` }, headers: { 'cf-connecting-ip': '203.0.113.9' } });
    for (let i = 0; i < 20; i++) expect((await ask(i)).status).toBe(200);
    expect((await ask(20)).status).toBe(429);
    expect((await h.req('/api/auth/request', { method: 'POST', body: { email: 'p21@example.com' }, headers: { 'cf-connecting-ip': '198.51.100.4' } })).status).toBe(200);
  });

  it('signs out every device at once', async () => {
    const h = harness();
    await h.signIn();
    const first = h.db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number };
    await h.signIn();
    expect((await (await h.req('/api/me')).json()).sessions).toBe(first.n + 1);
    await h.req('/api/auth/logout-all', { method: 'POST' });
    expect((h.db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n).toBe(0);
  });

  it('caps the questions an owner’s own key answers in a day', async () => {
    const h = harness({ ownKeyDailyCalls: 2 });
    h.replies['https://api.anthropic.com/v1/models'] = () => json({ data: [] });
    h.replies['https://api.anthropic.com/v1/messages'] = () => json({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }] });
    await h.signIn();
    await h.req('/api/key', { method: 'PUT', body: { key: 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz' } });
    for (let i = 0; i < 2; i++) expect((await h.req('/api/mind/sample', { method: 'POST', body: { input: 'Q' } })).status).toBe(200);
    expect((await h.req('/api/mind/sample', { method: 'POST', body: { input: 'Q' } })).status).toBe(429);
  });

  it('shows the last four characters of a key saved before they were kept', async () => {
    const h = harness();
    await h.signIn();
    const { seal } = await import('../server/crypto');
    h.db.prepare('UPDATE users SET api_key_sealed = ?').run(seal('test-secret', 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz'));
    expect((await (await h.req('/api/me')).json()).key).toEqual({ hint: 'wxyz', checkedAt: null, ok: null });
  });

  it('checks a saved key again on request', async () => {
    const h = harness();
    let accept = true;
    h.replies['https://api.anthropic.com/v1/models'] = () => json({ data: [] }, accept ? 200 : 401);
    await h.signIn();
    await h.req('/api/key', { method: 'PUT', body: { key: 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz' } });
    accept = false;
    expect(await (await h.req('/api/key/check', { method: 'POST' })).json()).toEqual({ ok: false });
    expect((await (await h.req('/api/me')).json()).key.ok).toBe(false);
  });
});

describe('the database', () => {
  it('adds the newer columns to a database made before them', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const path = join(mkdtempSync(join(tmpdir(), 'aq-')), 'old.db');
    const old = new DatabaseSync(path);
    old.exec('CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, tester INTEGER NOT NULL DEFAULT 0, stripe_customer TEXT UNIQUE, sub_status TEXT, sub_until INTEGER, api_key_sealed TEXT)');
    old.exec("INSERT INTO users (id, email, created_at) VALUES ('u1', 'a@example.com', 1)");
    old.close();
    const db = openDb(path);
    const cols = (db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['api_key_hint', 'api_key_checked_at', 'api_key_ok']));
    expect((db.prepare('SELECT email FROM users').get() as { email: string }).email).toBe('a@example.com');
  });
});

describe('passkeys', () => {
  /** Follows an email link without passing the passkey. */
  const emailOnly = async (h: ReturnType<typeof harness>, email = 'owner@example.com') => {
    await h.req('/api/auth/request', { method: 'POST', body: { email } });
    return h.confirm(h.lastToken());
  };

  it('opens nothing on an email link alone', async () => {
    const h = harness();
    await emailOnly(h);
    expect(await (await h.req('/api/tank')).json()).toEqual({ error: 'passkey_needed' });
    expect((await h.req('/tank')).headers.get('location')).toBe('/passkey?next=/tank');
    expect((await h.req('/account')).headers.get('location')).toBe('/passkey?next=/account');
    expect(await (await h.req('/api/me')).json()).toEqual({ email: 'owner@example.com', level: 1, passkeys: 0 });
    expect(await (await h.req('/passkey')).text()).toBe('<html>passkey</html>');
  });

  it('has a new owner make a passkey, and shows eight recovery codes once', async () => {
    const h = harness();
    await emailOnly(h);
    const res = await h.makePasskey('cred-1');
    const { codes } = (await res.json()) as { codes: string[] };
    expect(codes).toHaveLength(8);
    for (const c of codes) expect(c).toMatch(/^[A-HJKMNP-UX-Z2-9]{5}-[A-HJKMNP-UX-Z2-9]{5}$/);
    expect((await h.req('/api/tank')).status).toBe(200);
    expect(h.mail.some((m) => m.text.includes('passkey named IPHONE was added'))).toBe(true);
    const stored = JSON.stringify(h.db.prepare('SELECT * FROM recovery_codes').all());
    expect(stored).not.toContain(codes[0].replace('-', ''));
  });

  it('asks a returning owner for their passkey after the email link, and refuses a bad or foreign one', async () => {
    const h = harness();
    await h.signIn('a@example.com');
    await h.signIn('b@example.com');
    h.signOut();
    await emailOnly(h, 'a@example.com');
    // A browser that only has the email link cannot add a passkey of its own to the account.
    expect(await (await h.req('/api/passkey/register/options', { method: 'POST' })).json()).toEqual({ error: 'passkey_needed' });
    expect((await h.usePasskey('cred-a@example.com', 'bad')).status).toBe(400);
    expect(await (await h.usePasskey('cred-b@example.com')).json()).toEqual({ error: 'unknown_passkey' });
    expect((await h.req('/api/tank')).status).toBe(401);
    expect((await h.usePasskey('cred-a@example.com')).status).toBe(200);
    expect((await h.req('/api/tank')).status).toBe(200);
  });

  it('signs in with the passkey alone, without an email', async () => {
    const h = harness();
    await h.signIn();
    h.signOut();
    expect((await h.usePasskey('cred-owner@example.com')).status).toBe(200);
    expect((await (await h.req('/api/me')).json()).level).toBe(2);
  });

  it('uses each challenge once', async () => {
    const h = harness();
    await h.signIn();
    h.signOut();
    const { challenge } = (await (await h.req('/api/passkey/login/options', { method: 'POST' })).json()) as { challenge: string };
    const wa = h.jar.get('st_wa')!;
    const body = { response: { id: 'cred-owner@example.com', challenge, sig: 'good' } };
    expect((await h.req('/api/passkey/login/verify', { method: 'POST', body })).status).toBe(200);
    h.signOut();
    h.jar.set('st_wa', wa);
    expect(await (await h.req('/api/passkey/login/verify', { method: 'POST', body })).json()).toEqual({ error: 'expired' });
  });

  it('lets a recovery code stand in for a lost passkey, once each, with a limit on guesses', async () => {
    const h = harness();
    await emailOnly(h);
    const { codes } = (await (await h.makePasskey('cred-1')).json()) as { codes: string[] };
    h.signOut();
    await emailOnly(h);
    expect((await h.req('/api/recovery/use', { method: 'POST', body: { code: 'AAAAA-AAAAA' } })).status).toBe(400);
    const used = await h.req('/api/recovery/use', { method: 'POST', body: { code: codes[3].toLowerCase() } });
    expect(await used.json()).toEqual({ ok: true, left: 7 });
    expect((await h.req('/api/tank')).status).toBe(200);
    h.signOut();
    await emailOnly(h);
    expect((await h.req('/api/recovery/use', { method: 'POST', body: { code: codes[3] } })).status).toBe(400);
    for (let i = 0; i < 9; i++) await h.req('/api/recovery/use', { method: 'POST', body: { code: `WRONG${i}` } });
    expect((await h.req('/api/recovery/use', { method: 'POST', body: { code: codes[4] } })).status).toBe(429);
  });

  it('keeps the last passkey, and needs the passkey confirmed lately to change them', async () => {
    const h = harness();
    await h.signIn();
    expect(await (await h.req('/api/passkeys/cred-owner@example.com', { method: 'DELETE' })).json()).toEqual({ error: 'last_passkey' });
    expect((await h.makePasskey('cred-laptop')).status).toBe(200);
    expect((await (await h.req('/api/passkeys')).json()).passkeys).toHaveLength(2);
    h.advance(16 * 60_000);
    expect(await (await h.req('/api/passkeys/cred-laptop', { method: 'DELETE' })).json()).toEqual({ error: 'reauth' });
    expect(await (await h.req('/api/passkey/register/options', { method: 'POST' })).json()).toEqual({ error: 'reauth' });
    await h.usePasskey('cred-owner@example.com');
    expect((await h.req('/api/passkeys/cred-laptop', { method: 'DELETE' })).status).toBe(200);
  });

  it('treats a session from before passkeys as an email sign-in', async () => {
    const h = harness();
    await h.signIn();
    h.db.prepare('UPDATE sessions SET level = 1, verified_at = NULL').run();
    expect(await (await h.req('/api/tank')).json()).toEqual({ error: 'passkey_needed' });
  });
});

describe('linking from the iPhone app and reading what is linked', () => {
  const APP_UA = { 'user-agent': 'Mozilla/5.0 (iPhone) AppleWebKit/605 AquarimoApp/1.0' };
  const google = { clientId: 'gid', clientSecret: 'gsecret' };

  it('offers the iPhone sources only inside the app, and Google ones only with a client', async () => {
    const h = harness({ google });
    await h.signIn();
    const web = Object.fromEntries(((await (await h.req('/api/links')).json()).services as { id: string; available: boolean }[]).map((s) => [s.id, s.available]));
    expect(web).toMatchObject({ gmail: true, calendar: true, steps: false, 'phone-music': false });
    const app = Object.fromEntries(((await (await h.req('/api/links', { headers: APP_UA })).json()).services as { id: string; available: boolean }[]).map((s) => [s.id, s.available]));
    expect(app).toMatchObject({ steps: true, outdoors: true, 'phone-music': true, 'phone-calendar': true });
    expect((await (await h.req('/api/me', { headers: APP_UA })).json()).inApp).toBe(true);
  });

  it('links Gmail from the app in two steps that only the owner who began it can finish', async () => {
    const h = harness({ google });
    h.replies['https://oauth2.googleapis.com/token'] = () => json({ refresh_token: 'g-rt', access_token: 'g-at', expires_in: 3600 });
    await h.signIn();
    const { url } = await (await h.req('/api/links/gmail/url')).json();
    const auth = new URL(url);
    expect(auth.host).toBe('accounts.google.com');
    expect(auth.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/gmail.labels');
    expect(auth.searchParams.get('access_type')).toBe('offline');
    const state = auth.searchParams.get('state')!;
    // The system's sign-in sheet has no cookie of the app's.
    const cookies = new Map(h.jar);
    h.signOut();
    const back = await h.req(`/api/links/gmail/callback?state=${encodeURIComponent(state)}&code=c1`);
    const to = new URL(back.headers.get('location')!);
    expect(to.protocol).toBe('aquarimo:');
    expect(to.searchParams.get('result')).toBe('ok');
    // Nothing is linked until the owner's page completes it.
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM links WHERE service = 'gmail'").get() as { n: number }).n).toBe(0);
    // Another owner cannot complete it.
    await h.signIn('other@example.com');
    expect((await h.req('/api/links/complete', { method: 'POST', body: { state } })).status).toBe(403);
    h.signOut();
    for (const [k, v] of cookies) h.jar.set(k, v);
    expect((await (await h.req('/api/links/complete', { method: 'POST', body: { state: to.searchParams.get('state') } })).json()).service).toBe('gmail');
    // It completes once.
    expect((await h.req('/api/links/complete', { method: 'POST', body: { state } })).status).toBe(410);
    const row = h.db.prepare("SELECT enabled, data_sealed FROM links WHERE service = 'gmail'").get() as { enabled: number; data_sealed: string };
    expect(row.enabled).toBe(1);
    expect(row.data_sealed).not.toContain('g-rt');
  });

  it('reads plays, the unread count and busy blocks, and passes on no title, sender or subject', async () => {
    const h = harness({ google, spotify: { clientId: 'cid', clientSecret: 'cs' } });
    h.replies['https://accounts.spotify.com/api/token'] = () => json({ refresh_token: 's-rt', access_token: 's-at', expires_in: 3600 });
    h.replies['https://oauth2.googleapis.com/token'] = () => json({ refresh_token: 'g-rt', access_token: 'g-at', expires_in: 3600 });
    h.replies['https://api.spotify.com/v1/me/player/recently-played'] = () =>
      json({ items: [{ played_at: '2026-12-05T11:50:00.000Z', track: { name: 'Secret Song', duration_ms: 200_000, artists: [{ name: 'Band' }] } }] });
    h.replies['https://gmail.googleapis.com/gmail/v1/users/me/labels/INBOX'] = () => json({ id: 'INBOX', name: 'INBOX', messagesUnread: 9, threadsUnread: 7 });
    h.replies['https://www.googleapis.com/calendar/v3/freeBusy'] = () =>
      json({ calendars: { primary: { busy: [{ start: '2026-12-05T14:00:00Z', end: '2026-12-05T15:30:00Z' }, { start: '2026-12-04T20:00:00Z', end: '2026-12-05T01:00:00Z' }] } } });
    await h.signIn();
    for (const service of ['spotify', 'gmail', 'calendar']) {
      const loc = new URL((await h.req(`/api/links/${service}/start`)).headers.get('location')!);
      await h.req(`/api/links/${service}/callback?state=${encodeURIComponent(loc.searchParams.get('state')!)}&code=c`);
    }
    const from = Date.UTC(2026, 11, 5);
    const to = from + 86_400_000;
    const res = await (await h.req(`/api/signals?from=${from}&to=${to}`)).json();
    expect(res.spotify.plays).toEqual([{ at: Date.UTC(2026, 11, 5, 11, 50), ms: 200_000 }]);
    expect(res.gmail).toEqual({ unread: 7 });
    expect(res.calendar.busy).toEqual([
      { start: from, end: Date.UTC(2026, 11, 5, 1) },
      { start: Date.UTC(2026, 11, 5, 14), end: Date.UTC(2026, 11, 5, 15, 30) },
    ]);
    expect(JSON.stringify(res)).not.toMatch(/Secret|Band|INBOX/);
    // The calendar is asked about the owner's day and nothing wider.
    expect((await (await h.req(`/api/signals?from=${from}&to=${from + 5 * 86_400_000}`)).json()).calendar).toBeNull();
    // A second ask within two minutes does not reach Google again.
    const n = h.calls.filter((c) => c.url.includes('gmail.googleapis')).length;
    await h.req(`/api/signals?from=${from}&to=${to}`);
    expect(h.calls.filter((c) => c.url.includes('gmail.googleapis')).length).toBe(n);
  });

  it('switches a link off when the owner took the grant back, and revokes Google on unlink', async () => {
    const h = harness({ google });
    let revoked = false;
    h.replies['https://oauth2.googleapis.com/token'] = (init) =>
      String(init?.body).includes('grant_type=refresh_token') && revoked ? json({ error: 'invalid_grant' }, 400) : json({ refresh_token: 'g-rt', access_token: 'g-at', expires_in: 1 });
    h.replies['https://oauth2.googleapis.com/revoke'] = () => json({});
    h.replies['https://gmail.googleapis.com/'] = () => json({ threadsUnread: 1 });
    await h.signIn();
    const loc = new URL((await h.req('/api/links/gmail/start')).headers.get('location')!);
    await h.req(`/api/links/gmail/callback?state=${encodeURIComponent(loc.searchParams.get('state')!)}&code=c`);
    revoked = true;
    h.advance(5 * 60_000);
    expect((await (await h.req('/api/signals')).json()).gmail).toBeNull();
    expect((h.db.prepare("SELECT enabled FROM links WHERE service = 'gmail'").get() as { enabled: number }).enabled).toBe(0);
    // Linked again, then unlinked: the grant is revoked at Google.
    revoked = false;
    const loc2 = new URL((await h.req('/api/links/gmail/start')).headers.get('location')!);
    await h.req(`/api/links/gmail/callback?state=${encodeURIComponent(loc2.searchParams.get('state')!)}&code=c`);
    await h.req('/api/links/gmail', { method: 'DELETE' });
    expect(h.calls.some((c) => c.url.startsWith('https://oauth2.googleapis.com/revoke?token=g-rt'))).toBe(true);
  });

  it('keeps only whether an iPhone source is on, and lists it for the tank', async () => {
    const h = harness();
    await h.signIn();
    expect((await h.req('/api/links/device/steps', { method: 'PUT', body: { enabled: true } })).status).toBe(200);
    expect((await h.req('/api/links/device/spotify', { method: 'PUT', body: { enabled: true } })).status).toBe(404);
    expect((await (await h.req('/api/signals')).json()).device).toEqual(['steps']);
  });
});

describe('the iPhone app and App Review', () => {
  it('serves the association file for passkeys and sign-in links in the app', async () => {
    const h = harness({ apple: { teamId: 'TEAM123456', bundleId: 'com.aquarimo.app' } });
    const aasa = await (await h.req('/.well-known/apple-app-site-association')).json();
    expect(aasa.webcredentials.apps).toEqual(['TEAM123456.com.aquarimo.app']);
    expect(aasa.applinks.details[0].components.map((c: { '/': string }) => c['/'])).toContain('/auth/verify');
    expect((await harness().req('/.well-known/apple-app-site-association')).status).toBe(404);
  });

  it('signs App Review in to its one account with the code, and sends no email', async () => {
    const h = harness({ review: { email: 'review@aquarimo.com', code: 'review-code-123' }, anthropic: { apiKey: 'k', model: 'm', dailyCalls: 5 } });
    expect(await (await h.req('/api/auth/request', { method: 'POST', body: { email: 'Review@Aquarimo.com' } })).json()).toEqual({ ok: true, review: true });
    expect(h.mail).toHaveLength(0);
    expect((await h.req('/api/auth/review', { method: 'POST', body: { email: 'review@aquarimo.com', code: 'wrong' } })).status).toBe(403);
    expect((await h.req('/api/auth/review', { method: 'POST', body: { email: 'owner@example.com', code: 'review-code-123' } })).status).toBe(403);
    expect((await h.req('/api/auth/review', { method: 'POST', body: { email: 'review@aquarimo.com', code: 'review-code-123' } })).status).toBe(200);
    const tank = await (await h.req('/api/tank')).json();
    expect(tank.mind).toBe('tester');
    expect(tank.tester).toBe(false);
    // Guessing is bounded.
    h.signOut();
    for (let i = 0; i < 10; i++) await h.req('/api/auth/review', { method: 'POST', body: { email: 'review@aquarimo.com', code: `x${i}` } });
    expect((await h.req('/api/auth/review', { method: 'POST', body: { email: 'review@aquarimo.com', code: 'review-code-123' } })).status).toBe(429);
    expect((await harness().req('/api/auth/review', { method: 'POST', body: {} })).status).toBe(404);
  });

  it('grants the mind for an App Store subscription only to the owner whose token the purchase carries', async () => {
    const { generateKeyPairSync } = await import('node:crypto');
    const { accountToken } = await import('../server/appstore');
    const privateKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const appStore = { issuerId: 'iss', keyId: 'KEY', privateKey, bundleId: 'com.aquarimo.app', productId: 'com.aquarimo.app.mind.monthly', environment: 'Sandbox' as const };
    const h = harness({ appStore });
    const jws = (o: object) => `e30.${Buffer.from(JSON.stringify(o)).toString('base64url')}.sig`;
    let status = 1;
    let tokenOnPurchase = '';
    const until = Date.UTC(2027, 0, 5);
    h.replies['https://api.storekit-sandbox.itunes.apple.com/inApps/v1/subscriptions/'] = () =>
      json({
        bundleId: 'com.aquarimo.app',
        data: [{ lastTransactions: [{ status, originalTransactionId: '1000', signedTransactionInfo: jws({ originalTransactionId: '1000', productId: appStore.productId, bundleId: appStore.bundleId, expiresDate: until, appAccountToken: tokenOnPurchase }) }] }],
      });
    await h.signIn();
    const { appAccountToken } = await (await h.req('/api/appstore/token')).json();
    expect(appAccountToken).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    // A purchase made for someone else.
    tokenOnPurchase = accountToken('test-secret', 'someone-else');
    expect((await h.req('/api/appstore/claim', { method: 'POST', body: { transactionId: '2000' } })).status).toBe(403);
    tokenOnPurchase = appAccountToken;
    expect((await h.req('/api/appstore/claim', { method: 'POST', body: { transactionId: 'not-a-number' } })).status).toBe(400);
    expect(await (await h.req('/api/appstore/claim', { method: 'POST', body: { transactionId: '2000' } })).json()).toEqual({ ok: true, until });
    const apple = h.calls.find((c) => c.url.includes('storekit-sandbox'))!;
    const auth = String((apple.init?.headers as Record<string, string>).authorization);
    const head = JSON.parse(Buffer.from(auth.slice(7).split('.')[0], 'base64url').toString());
    expect(head).toEqual({ alg: 'ES256', kid: 'KEY', typ: 'JWT' });
    expect((await (await h.req('/api/tank')).json()).mind).toBe('subscription');
    // Apple says it lapsed: the notice makes the server ask again, and only Apple's answer counts.
    status = 2;
    await h.req('/api/appstore/notifications', { method: 'POST', body: { signedPayload: jws({ data: { signedTransactionInfo: jws({ originalTransactionId: '1000' }) } }) } });
    expect((await (await h.req('/api/tank')).json()).mind).toBeNull();
  });
});

describe('the App Store in production', () => {
  it('asks the sandbox when production does not know a transaction, as for App Review', async () => {
    const { generateKeyPairSync } = await import('node:crypto');
    const { subscriptionOf } = await import('../server/appstore');
    const privateKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const asked: string[] = [];
    const jws = (o: object) => `e30.${Buffer.from(JSON.stringify(o)).toString('base64url')}.sig`;
    const f = (async (url: string) => {
      asked.push(new URL(url).host);
      if (url.includes('sandbox'))
        return json({ data: [{ lastTransactions: [{ status: 1, signedTransactionInfo: jws({ originalTransactionId: '7', productId: 'p', expiresDate: 5 }) }] }] });
      return json({ errorCode: 4040010 }, 404);
    }) as typeof fetch;
    const c = { issuerId: 'i', keyId: 'k', privateKey, bundleId: 'b', productId: 'p', environment: 'Production' as const };
    expect(await subscriptionOf(f, c, '7', 0)).toEqual({ originalTransactionId: '7', until: 5, appAccountToken: null });
    expect(asked).toEqual(['api.storekit.itunes.apple.com', 'api.storekit-sandbox.itunes.apple.com']);
  });
});
