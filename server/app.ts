/**
 * The SapiTank server: accounts by emailed link, the owner's tank, the
 * subscription that pays for the fish's mind (or the owner's own Claude key),
 * the services an owner links, and the route by which the fish's mind asks
 * Claude. It is a Hono app made from its dependencies, so tests drive it
 * without a network or a port.
 */
import { Hono } from 'hono';
import type { Context, Next } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { timingSafeEqual } from 'node:crypto';
import type { Db, UserRow } from './db';
import { seal, sha256, sign, token, unseal, verifySigned, verifyStripe } from './crypto';
import { addPasskeyRoutes, defaultWebAuthn } from './passkeys';
import type { WebAuthnLib } from './passkeys';
import { BUSY_SPAN_MAX, PROVIDERS, authorizeUrl, isOAuthService, readBusy, readPlays, readUnread, tokenRequest } from './oauth';
import type { OAuthClient, OAuthService } from './oauth';
import { accountToken, notificationSubject, subscriptionOf } from './appstore';
import type { AppStoreConfig } from './appstore';

export interface Config {
  /** Where the site is served, without a trailing slash, e.g. https://aquarimo.com. */
  baseUrl: string;
  /** The server's own secret, for sealing owners' secrets and signing OAuth states. */
  secret: string;
  stripe?: { secretKey: string; priceId: string; webhookSecret: string };
  spotify?: OAuthClient;
  /** One Google OAuth client, for the Gmail inbox count and the calendar's busy blocks. */
  google?: OAuthClient;
  /** The subscription sold in the iPhone app (see appstore.ts). */
  appStore?: AppStoreConfig;
  /** The iPhone app, for the association file that lets it use the site's passkeys and open sign-in links. */
  apple?: { teamId: string; bundleId: string };
  /** One account App Review signs in to with a code instead of an email link and a passkey. */
  review?: { email: string; code: string };
  /** The key that answers for subscribers, the model for routine questions, and how many a day each owner may ask. */
  anthropic?: { apiKey: string; model: string; dailyCalls: number };
  /** How many questions a day an owner's own key may answer, so a stolen session cannot run up their bill (200). */
  ownKeyDailyCalls?: number;
  /** Accounts that see the developer tools in the tank. */
  testers: string[];
}

export interface Mailer {
  send: (to: string, subject: string, text: string) => Promise<void>;
}

export interface Pages {
  /** The built HTML of a page of the site, or null when it is missing. */
  html: (name: PageName) => string | null;
}

export type PageName = 'index' | 'tank' | 'account' | 'signin' | 'passkey' | 'privacy' | 'support';

export interface Deps {
  db: Db;
  config: Config;
  mailer: Mailer;
  fetch: typeof fetch;
  pages: Pages;
  now?: () => number;
  /** The WebAuthn library, which tests replace. */
  webauthn?: WebAuthnLib;
}

const SESSION_COOKIE = 'st_session';
const SESSION_DAYS = 30;
const LINK_MINUTES = 15;
const TANK_LIMIT = 2_000_000;
/** How long after signing in an owner may change their key, empty the tank or delete the account without a new link. */
const FRESH_MINUTES = 15;
/** Links one network address may ask for in an hour, whatever addresses they go to. */
const LINKS_PER_IP = 20;
/** Where a sign-in link may lead. */
const NEXT = new Set(['/tank', '/account']);
/**
 * The services an owner may link. A web service works wherever the owner signs
 * in; an iPhone one only in the iPhone app, which reads it on the phone and
 * tells the server no more than that it is switched on.
 */
const SERVICES = [
  { id: 'presence', label: 'Time with you', platform: 'web', always: true },
  { id: 'weather', label: 'Local weather', platform: 'web' },
  { id: 'spotify', label: 'Spotify', platform: 'web' },
  { id: 'gmail', label: 'Gmail inbox', platform: 'web' },
  { id: 'calendar', label: 'Google Calendar', platform: 'web' },
  { id: 'steps', label: 'Steps', platform: 'iphone' },
  { id: 'outdoors', label: 'Time outdoors', platform: 'iphone' },
  { id: 'phone-music', label: 'Music on your iPhone', platform: 'iphone' },
  { id: 'phone-calendar', label: 'Calendar on your iPhone', platform: 'iphone' },
  { id: 'notices', label: 'A notice when your fish looks hungry', platform: 'iphone' },
] as const;
const DEVICE_SERVICES = new Set<string>(SERVICES.filter((s) => s.platform === 'iphone').map((s) => s.id));
/** The iPhone app names itself in its user agent, so the pages can offer what only it can do. */
export const APP_AGENT = /\bAquarimoApp\/\d/;
/** How long the server keeps what a linked service said before it asks again. */
const SIGNAL_CACHE_MS = 120_000;
/** Codes one network address may try for the review account in an hour. */
const REVIEW_TRIES_PER_IP = 10;

/**
 * A signed-in browser. Level 1 has followed an email link and may do nothing
 * but pass the passkey (or a recovery code); level 2 has passed it.
 */
export interface Session {
  user: UserRow;
  idHash: string;
  level: number;
  /** When the passkey was last confirmed in this session. */
  verifiedAt: number | null;
}

export type Env = { Variables: { user: UserRow; session: Session } };

export const createApp = (deps: Deps): Hono<Env> => {
  const { db, config, mailer } = deps;
  const now = deps.now ?? Date.now;
  const app = new Hono<Env>();
  const secure = config.baseUrl.startsWith('https://');

  const userBy = (id: string) => db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow | undefined;
  const sessionOf = (c: Context<Env>): Session | null => {
    const raw = getCookie(c, SESSION_COOKIE);
    if (!raw) return null;
    const idHash = sha256(raw);
    const row = db.prepare('SELECT user_id, expires_at, level, verified_at FROM sessions WHERE id_hash = ?').get(idHash) as
      | { user_id: string; expires_at: number; level: number; verified_at: number | null }
      | undefined;
    if (!row || row.expires_at < now()) return null;
    db.prepare('UPDATE sessions SET last_seen = ? WHERE id_hash = ?').run(now(), idHash);
    const user = userBy(row.user_id);
    return user ? { user, idHash, level: row.level, verifiedAt: row.verified_at } : null;
  };
  /** Opens a session in this browser: level 1 after an email link, level 2 after the passkey. */
  const startSession = (c: Context<Env>, userId: string, level: 1 | 2) => {
    const sid = token();
    db.prepare('INSERT INTO sessions (id_hash, user_id, created_at, expires_at, last_seen, level, verified_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      sha256(sid),
      userId,
      now(),
      now() + SESSION_DAYS * 86_400_000,
      now(),
      level,
      level === 2 ? now() : null,
    );
    setCookie(c, SESSION_COOKIE, sid, { httpOnly: true, secure, sameSite: 'Lax', path: '/', maxAge: SESSION_DAYS * 86_400 });
  };
  const confirmSession = (idHash: string) => db.prepare('UPDATE sessions SET level = 2, verified_at = ? WHERE id_hash = ?').run(now(), idHash);
  /** Everything but signing in needs a session that has passed the passkey. */
  const requireUser = async (c: Context<Env>, next: Next) => {
    const s = sessionOf(c);
    if (!s) return c.json({ error: 'signed_out' }, 401);
    if (s.level < 2) return c.json({ error: 'passkey_needed' }, 401);
    c.set('user', s.user);
    c.set('session', s);
    await next();
  };
  /**
   * Changing the key, emptying the tank, deleting the account and changing the
   * passkeys need the passkey confirmed in the last few minutes, so a session
   * left open on a borrowed computer, or a stolen cookie, cannot do them.
   */
  const requireFresh = async (c: Context<Env>, next: Next) => {
    const at = c.get('session').verifiedAt;
    if (at === null || now() - at > FRESH_MINUTES * 60_000) return c.json({ error: 'reauth' }, 403);
    await next();
  };
  /** Tells the owner by email that something about their account changed; a failed alert does not undo the change. */
  const alert = async (to: string, subject: string, text: string) => {
    try {
      await mailer.send(to, subject, `${text}\n\nIf this was not you, open ${config.baseUrl}/account, choose Sign out everywhere, and check your passkeys and your key.`);
    } catch (err) {
      console.error(`alert mail failed: ${(err as Error).message}`);
    }
  };
  /** Asks Anthropic whether a key works, by listing models, which costs nothing. */
  const checkKey = async (key: string): Promise<'ok' | 'refused' | 'unreachable'> => {
    try {
      const res = await deps.fetch('https://api.anthropic.com/v1/models?limit=1', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } });
      if (res.ok) return 'ok';
      return res.status === 401 || res.status === 403 ? 'refused' : 'unreachable';
    } catch {
      return 'unreachable';
    }
  };
  /** Requests per network address for sign-in links in the last hour, kept in memory. */
  const linkAsks = new Map<string, number[]>();
  const ipOf = (c: Context<Env>): string => c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';

  // A browser always says where a request comes from; one sent from another site with the owner's cookie is refused.
  const site = new URL(config.baseUrl).origin;
  app.use('*', async (c, next) => {
    const origin = c.req.header('origin');
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && origin && origin !== site && c.req.path !== '/api/billing/webhook') return c.json({ error: 'bad_origin' }, 403);
    await next();
  });
  /** Whether the owner's fish has a mind: a live subscription, or their own key. */
  /** Testers are the accounts in the TESTERS setting, read on every request, or marked so when they were made. */
  const isTester = (u: UserRow): boolean => !!u.tester || config.testers.includes(u.email);
  /**
   * Where the owner's fish gets its mind: their own key first; else the site's
   * key, for a live subscription or for a tester, who needs no subscription.
   */
  const mindOf = (u: UserRow): 'subscription' | 'own_key' | 'tester' | null =>
    u.api_key_sealed
      ? 'own_key'
      : ((u.sub_status === 'active' || u.sub_status === 'trialing') && (u.sub_until ?? 0) > now()) || (u.appstore_until ?? 0) > now()
        ? 'subscription'
        : config.anthropic && (isTester(u) || u.email === config.review?.email)
          ? 'tester'
          : null;
  const inApp = (c: Context<Env>): boolean => APP_AGENT.test(c.req.header('user-agent') ?? '');

  // ------------------------------------------------------------ signing in

  app.post('/api/auth/request', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { email?: unknown; next?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return c.json({ error: 'bad_email' }, 400);
    const next = typeof body.next === 'string' && NEXT.has(body.next) ? body.next : '/tank';
    // App Review's account signs in with a code, since a reviewer cannot read its inbox; no link is sent.
    if (config.review && email === config.review.email) return c.json({ ok: true, review: true });
    // One network address may not send links to many inboxes.
    const ip = ipOf(c);
    const asks = (linkAsks.get(ip) ?? []).filter((t) => t > now() - 3_600_000);
    if (asks.length >= LINKS_PER_IP) return c.json({ error: 'too_many' }, 429);
    linkAsks.set(ip, [...asks, now()]);
    // At most five links an hour to one address, so the form cannot be used to flood an inbox.
    const recent = db.prepare('SELECT COUNT(*) AS n FROM login_tokens WHERE email = ? AND created_at > ?').get(email, now() - 3_600_000) as { n: number };
    // Saying so reveals nothing about accounts: the limit counts links asked for, whoever owns the address.
    if (recent.n >= 5) return c.json({ error: 'too_many' }, 429);
    const t = token();
    db.prepare('INSERT INTO login_tokens (token_hash, email, created_at, expires_at, next) VALUES (?, ?, ?, ?, ?)').run(sha256(t), email, now(), now() + LINK_MINUTES * 60_000, next);
    const link = `${config.baseUrl}/auth/verify?token=${encodeURIComponent(t)}`;
    try {
      await mailer.send(email, 'Your link to Aquarimo', `Open this link to visit your tank:\n\n${link}\n\nIt works once, within ${LINK_MINUTES} minutes. If you did not ask for it, ignore this email.`);
    } catch (err) {
      // A link that was never sent does not count against the hourly limit, and the page says it failed.
      db.prepare('DELETE FROM login_tokens WHERE token_hash = ?').run(sha256(t));
      console.error(`sign-in mail failed: ${(err as Error).message}`);
      return c.json({ error: 'mail_failed' }, 502);
    }
    // The same answer whether or not the address has an account.
    return c.json({ ok: true });
  });

  // Opening the link shows a page with one button; pressing it signs in. Mail scanners that open links to check
  // them therefore cannot use up the link before its owner does.
  app.get('/auth/verify', (c) => page(c, 'signin'));

  app.post('/auth/verify', async (c) => {
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const t = typeof form.token === 'string' ? form.token : '';
    const row = db.prepare('SELECT email, expires_at, used_at, next FROM login_tokens WHERE token_hash = ?').get(sha256(t)) as
      | { email: string; expires_at: number; used_at: number | null; next: string | null }
      | undefined;
    if (!row || row.used_at !== null || row.expires_at < now()) return c.redirect('/?link=expired');
    db.prepare('UPDATE login_tokens SET used_at = ? WHERE token_hash = ?').run(now(), sha256(t));
    let user = db.prepare('SELECT * FROM users WHERE email = ?').get(row.email) as unknown as UserRow | undefined;
    if (!user) {
      const id = token(12);
      db.prepare('INSERT INTO users (id, email, created_at, tester) VALUES (?, ?, ?, ?)').run(id, row.email, now(), config.testers.includes(row.email) ? 1 : 0);
      user = userBy(id)!;
    }
    // The link proves the inbox; the passkey page then asks for the passkey, or has a new owner make one.
    startSession(c, user.id, 1);
    const next = row.next && NEXT.has(row.next) ? row.next : '/tank';
    return c.redirect(`/passkey?next=${encodeURIComponent(next)}`, 303);
  });

  /** App Review's account: the code in the review notes stands in for the email link and the passkey, for this one account only. */
  const reviewTries = new Map<string, number[]>();
  app.post('/api/auth/review', async (c) => {
    if (!config.review) return c.json({ error: 'not_found' }, 404);
    const ip = ipOf(c);
    const tries = (reviewTries.get(ip) ?? []).filter((t) => t > now() - 3_600_000);
    if (tries.length >= REVIEW_TRIES_PER_IP) return c.json({ error: 'too_many' }, 429);
    reviewTries.set(ip, [...tries, now()]);
    const body = (await c.req.json().catch(() => ({}))) as { email?: unknown; code?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    // Hashes of equal length compared in constant time, so the code cannot be guessed a character at a time.
    const same = timingSafeEqual(Buffer.from(sha256(code)), Buffer.from(sha256(config.review.code)));
    if (email !== config.review.email || !same) return c.json({ error: 'bad_code' }, 403);
    let user = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as unknown as UserRow | undefined;
    if (!user) {
      const id = token(12);
      db.prepare('INSERT INTO users (id, email, created_at, tester) VALUES (?, ?, ?, 0)').run(id, email, now());
      user = userBy(id)!;
    }
    startSession(c, user.id, 2);
    return c.json({ ok: true, next: '/tank' });
  });

  app.post('/api/auth/logout', (c) => {
    const raw = getCookie(c, SESSION_COOKIE);
    if (raw) db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(sha256(raw));
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  /** Ends every session of the owner's, on every device, this one included. */
  app.post('/api/auth/logout-all', requireUser, (c) => {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(c.get('user').id);
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  // ------------------------------------------------------------ the owner

  app.get('/api/me', async (c, next) => {
    // A browser that has only followed an email link learns no more than it needs to pass the passkey.
    const s = sessionOf(c);
    if (s && s.level < 2) {
      const n = (db.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?').get(s.user.id) as { n: number }).n;
      return c.json({ email: s.user.email, level: 1, passkeys: n });
    }
    return requireUser(c, next);
  });
  app.get('/api/me', (c) => {
    const u = c.get('user');
    // A key saved before the last four characters were kept gets them now.
    if (u.api_key_sealed && !u.api_key_hint) {
      u.api_key_hint = unseal(config.secret, u.api_key_sealed)?.slice(-4) ?? null;
      db.prepare('UPDATE users SET api_key_hint = ? WHERE id = ?').run(u.api_key_hint, u.id);
    }
    return c.json({
      email: u.email,
      tester: isTester(u),
      mind: mindOf(u),
      subscription: { status: u.sub_status, until: u.sub_until, available: !!config.stripe },
      /** The subscription bought in the iPhone app, which the owner manages in the App Store. */
      appStore: { until: u.appstore_until, available: !!config.appStore, productId: config.appStore?.productId ?? null },
      /** Whether this page is open in the iPhone app, where purchases go through the App Store. */
      inApp: inApp(c),
      ownKey: !!u.api_key_sealed,
      key: u.api_key_sealed ? { hint: u.api_key_hint, checkedAt: u.api_key_checked_at, ok: u.api_key_ok === null ? null : u.api_key_ok === 1 } : null,
      level: 2,
      /** Until when the owner may change the key, the passkeys, the tank or the account without confirming the passkey again. */
      freshUntil: (c.get('session').verifiedAt ?? 0) + FRESH_MINUTES * 60_000,
      sessions: (db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND expires_at > ?').get(u.id, now()) as { n: number }).n,
    });
  });

  app.delete('/api/me', requireUser, requireFresh, async (c) => {
    const u = c.get('user');
    // Deleting the customer at Stripe cancels their subscription at once, so nobody pays for a fish that is gone.
    if (config.stripe && u.stripe_customer) {
      const res = await deps.fetch(`https://api.stripe.com/v1/customers/${encodeURIComponent(u.stripe_customer)}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${config.stripe.secretKey}` },
      });
      if (!res.ok && res.status !== 404) return c.json({ error: 'billing_unreachable' }, 502);
    }
    // Google's grants are taken back, so nothing linked outlives the account.
    for (const service of ['gmail', 'calendar']) await revokeLink(u.id, service);
    // Everything goes with the account: sessions, tank, links and the mind, by the database's cascades.
    db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  // ------------------------------------------------------------ the tank

  app.get('/api/tank', requireUser, (c) => {
    const u = c.get('user');
    const row = db.prepare('SELECT file, version FROM tanks WHERE user_id = ?').get(u.id) as { file: string; version: number } | undefined;
    return c.json({ file: row?.file ?? null, version: row?.version ?? 0, tester: isTester(u), mind: mindOf(u) });
  });

  /** Stores a tank the browser saved, if it was saved from the version the server holds. */
  const putTank = (user: UserRow, file: unknown, version: unknown): { status: 200 | 400 | 409 | 413; body: object } => {
    if (typeof file !== 'string' || typeof version !== 'number') return { status: 400, body: { error: 'bad_request' } };
    if (file.length > TANK_LIMIT) return { status: 413, body: { error: 'too_large' } };
    try {
      const parsed = JSON.parse(file) as { state?: { version?: unknown } };
      if (parsed?.state?.version !== 1) throw new Error('not a save');
    } catch {
      return { status: 400, body: { error: 'not_a_tank' } };
    }
    const row = db.prepare('SELECT version FROM tanks WHERE user_id = ?').get(user.id) as { version: number } | undefined;
    const current = row?.version ?? 0;
    // Saved from an older copy, as from a second open tab: the newer one wins and this one reloads.
    if (version !== current) return { status: 409, body: { error: 'stale', version: current } };
    db.prepare(
      'INSERT INTO tanks (user_id, file, version, saved_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET file = excluded.file, version = excluded.version, saved_at = excluded.saved_at',
    ).run(user.id, file, current + 1, now());
    return { status: 200, body: { version: current + 1 } };
  };

  app.put('/api/tank', requireUser, async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { file?: unknown; version?: unknown };
    const r = putTank(c.get('user'), body.file, body.version);
    return c.json(r.body, r.status);
  });

  app.delete('/api/tank', requireUser, requireFresh, (c) => {
    db.prepare('DELETE FROM tanks WHERE user_id = ?').run(c.get('user').id);
    return c.json({ ok: true });
  });

  // ------------------------------------------------------------ paying for the mind

  const stripe = async (path: string, form: Record<string, string>): Promise<Record<string, unknown>> => {
    const s = config.stripe!;
    const res = await deps.fetch(`https://api.stripe.com/v1/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${s.secretKey}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
    });
    const json = (await res.json()) as Record<string, unknown>;
    if (!res.ok) throw new Error(`stripe ${res.status}: ${JSON.stringify(json).slice(0, 200)}`);
    return json;
  };

  app.post('/api/billing/checkout', requireUser, async (c) => {
    if (!config.stripe) return c.json({ error: 'billing_unavailable' }, 503);
    const u = c.get('user');
    const form: Record<string, string> = {
      mode: 'subscription',
      'line_items[0][price]': config.stripe.priceId,
      'line_items[0][quantity]': '1',
      client_reference_id: u.id,
      success_url: `${config.baseUrl}/account?subscribed=1`,
      cancel_url: `${config.baseUrl}/account`,
    };
    if (u.stripe_customer) form.customer = u.stripe_customer;
    else form.customer_email = u.email;
    const session = await stripe('checkout/sessions', form);
    return c.json({ url: session.url });
  });

  app.post('/api/billing/portal', requireUser, async (c) => {
    if (!config.stripe) return c.json({ error: 'billing_unavailable' }, 503);
    const u = c.get('user');
    if (!u.stripe_customer) return c.json({ error: 'no_subscription' }, 400);
    const session = await stripe('billing_portal/sessions', { customer: u.stripe_customer, return_url: `${config.baseUrl}/account` });
    return c.json({ url: session.url });
  });

  app.post('/api/billing/webhook', async (c) => {
    if (!config.stripe) return c.json({ error: 'billing_unavailable' }, 503);
    const raw = await c.req.text();
    if (!verifyStripe(config.stripe.webhookSecret, c.req.header('stripe-signature'), raw, Math.floor(now() / 1000))) return c.json({ error: 'bad_signature' }, 400);
    const event = JSON.parse(raw) as { type: string; data: { object: Record<string, unknown> } };
    const o = event.data.object;
    if (event.type === 'checkout.session.completed' && typeof o.client_reference_id === 'string' && typeof o.customer === 'string') {
      db.prepare('UPDATE users SET stripe_customer = ? WHERE id = ?').run(o.customer, o.client_reference_id);
    }
    if (event.type.startsWith('customer.subscription.') && typeof o.customer === 'string') {
      const status = event.type === 'customer.subscription.deleted' ? 'canceled' : String(o.status ?? '');
      // Since Stripe's 2025-03-31 API version the paid-until date sits on each subscription item, not on the subscription.
      const items = ((o.items as { data?: { current_period_end?: unknown }[] } | undefined)?.data ?? []).map((i) => i.current_period_end);
      const end = [o.current_period_end, ...items].filter((v): v is number => typeof v === 'number');
      const until = end.length ? Math.max(...end) * 1000 : null;
      db.prepare('UPDATE users SET sub_status = ?, sub_until = ? WHERE stripe_customer = ?').run(status, until, o.customer);
    }
    return c.json({ received: true });
  });

  /** The owner's own Claude key, sealed with the server's secret; it pays for the mind instead of a subscription. */
  // The key is checked with Anthropic before it is kept, and never sent back to a browser: only its last four characters are.
  app.put('/api/key', requireUser, requireFresh, async (c) => {
    const u = c.get('user');
    const body = (await c.req.json().catch(() => ({}))) as { key?: unknown };
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) return c.json({ error: 'bad_key' }, 400);
    const check = await checkKey(key);
    if (check === 'refused') return c.json({ error: 'key_refused' }, 400);
    if (check === 'unreachable') return c.json({ error: 'anthropic_unreachable' }, 502);
    db.prepare('UPDATE users SET api_key_sealed = ?, api_key_hint = ?, api_key_checked_at = ?, api_key_ok = 1 WHERE id = ?').run(seal(config.secret, key), key.slice(-4), now(), u.id);
    await alert(u.email, 'A Claude key was saved on Aquarimo', `A Claude key ending in ${key.slice(-4)} was saved to your Aquarimo account.`);
    return c.json({ ok: true });
  });

  app.post('/api/key/check', requireUser, async (c) => {
    const u = c.get('user');
    const key = u.api_key_sealed ? unseal(config.secret, u.api_key_sealed) : null;
    if (!key) return c.json({ error: 'no_key' }, 404);
    const check = await checkKey(key);
    if (check === 'unreachable') return c.json({ error: 'anthropic_unreachable' }, 502);
    db.prepare('UPDATE users SET api_key_checked_at = ?, api_key_ok = ? WHERE id = ?').run(now(), check === 'ok' ? 1 : 0, u.id);
    return c.json({ ok: check === 'ok' });
  });

  app.delete('/api/key', requireUser, requireFresh, async (c) => {
    const u = c.get('user');
    db.prepare('UPDATE users SET api_key_sealed = NULL, api_key_hint = NULL, api_key_checked_at = NULL, api_key_ok = NULL WHERE id = ?').run(u.id);
    if (u.api_key_sealed) await alert(u.email, 'Your Claude key was removed from Aquarimo', `The Claude key ending in ${u.api_key_hint ?? '????'} was removed from your Aquarimo account.`);
    return c.json({ ok: true });
  });

  // ------------------------------------------------------------ linked services

  const linkOf = (userId: string, service: string) =>
    db.prepare('SELECT enabled, data_sealed FROM links WHERE user_id = ? AND service = ?').get(userId, service) as { enabled: number; data_sealed: string | null } | undefined;
  const setLink = (userId: string, service: string, enabled: boolean, data: object | null) =>
    db
      .prepare(
        'INSERT INTO links (user_id, service, enabled, data_sealed, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, service) DO UPDATE SET enabled = excluded.enabled, data_sealed = excluded.data_sealed, updated_at = excluded.updated_at',
      )
      .run(userId, service, enabled ? 1 : 0, data ? seal(config.secret, JSON.stringify(data)) : null, now());

  app.get('/api/links', requireUser, (c) => {
    const u = c.get('user');
    return c.json({
      services: SERVICES.map((s) => {
        const row = linkOf(u.id, s.id);
        const available = s.platform === 'iphone' ? inApp(c) : isOAuthService(s.id) ? !!clientOf(s.id) : true;
        return { id: s.id, label: s.label, platform: s.platform, available, enabled: 'always' in s ? true : !!row?.enabled };
      }),
    });
  });

  app.put('/api/links/weather', requireUser, async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: unknown; lat?: unknown; lon?: unknown };
    const u = c.get('user');
    if (body.enabled !== true) {
      setLink(u.id, 'weather', false, null);
      return c.json({ ok: true });
    }
    const lat = Number(body.lat);
    const lon = Number(body.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return c.json({ error: 'bad_place' }, 400);
    // Only a rounded place is kept: enough for the weather, not enough to find a house.
    setLink(u.id, 'weather', true, { lat: Math.round(lat * 10) / 10, lon: Math.round(lon * 10) / 10 });
    return c.json({ ok: true });
  });

  /** The weather at the owner's linked place, for the tank's light and mood, or null when not linked. */
  app.get('/api/weather', requireUser, async (c) => {
    const row = linkOf(c.get('user').id, 'weather');
    if (!row?.enabled || !row.data_sealed) return c.json({ weather: null });
    const place = JSON.parse(unseal(config.secret, row.data_sealed) ?? 'null') as { lat: number; lon: number } | null;
    if (!place) return c.json({ weather: null });
    const res = await deps.fetch(`https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,cloud_cover,precipitation,is_day`);
    if (!res.ok) return c.json({ weather: null });
    const j = (await res.json()) as { current?: { temperature_2m?: number; cloud_cover?: number; precipitation?: number; is_day?: number } };
    const cur = j.current ?? {};
    return c.json({ weather: { temperature: cur.temperature_2m ?? null, cloud: cur.cloud_cover ?? null, rain: cur.precipitation ?? null, day: cur.is_day === 1 } });
  });

  /** The OAuth client a service uses, or undefined when the server has none set, and the service is shown as not open yet. */
  const clientOf = (service: OAuthService): OAuthClient | undefined => (service === 'spotify' ? config.spotify : config.google);
  const redirectOf = (service: OAuthService) => `${config.baseUrl}/api/links/${service}/callback`;
  /** A state only the server can make: the service, the owner, when, and whether the iPhone app began the link. */
  const stateFor = (service: OAuthService, userId: string, mode: 'web' | 'app') => sign(config.secret, `${service}:${userId}:${now()}:${mode}`);
  /** Reads a state back; one that is forged, for another service, or older than ten minutes reads as nothing. */
  const readState = (raw: string, service?: OAuthService): { service: OAuthService; userId: string; mode: 'web' | 'app' } | null => {
    const v = verifySigned(config.secret, raw);
    if (!v) return null;
    const [s, userId, at, mode] = v.split(':');
    if (!isOAuthService(s) || (service && s !== service) || !userId || now() - Number(at) > 600_000) return null;
    return { service: s, userId, mode: mode === 'app' ? 'app' : 'web' };
  };
  /** Trades the code the provider sent back for a refresh token. */
  const exchange = async (service: OAuthService, code: string): Promise<string | null> => {
    const res = await tokenRequest(deps.fetch, PROVIDERS[service], clientOf(service)!, { grant_type: 'authorization_code', code, redirect_uri: redirectOf(service) });
    if (!res.ok) return null;
    const tok = (await res.json().catch(() => ({}))) as { refresh_token?: string };
    return tok.refresh_token ?? null;
  };
  /** Takes back a Google grant when the owner unlinks it or deletes the account; a provider that cannot be reached does not stop either. */
  const revokeLink = async (userId: string, service: string): Promise<void> => {
    if (!isOAuthService(service)) return;
    const revoke = PROVIDERS[service].revoke;
    const row = linkOf(userId, service);
    const data = row?.data_sealed ? (JSON.parse(unseal(config.secret, row.data_sealed) ?? 'null') as { refresh?: string } | null) : null;
    access.delete(`${userId}:${service}`);
    if (!revoke || !data?.refresh) return;
    try {
      await deps.fetch(revoke(data.refresh), { method: 'POST' });
    } catch {
      // The grant stays at the provider; the server forgets its token all the same.
    }
  };

  /** On the web: the browser goes to the provider and comes back to the callback with its cookie. */
  app.get('/api/links/:service/start', requireUser, (c) => {
    const service = c.req.param('service') ?? '';
    if (!isOAuthService(service)) return c.json({ error: 'unknown_service' }, 404);
    const client = clientOf(service);
    if (!client) return c.json({ error: 'unavailable' }, 503);
    return c.redirect(authorizeUrl(PROVIDERS[service], client, redirectOf(service), stateFor(service, c.get('user').id, 'web')));
  });

  /**
   * In the iPhone app: providers refuse to sign in inside an app's web view, so
   * the app opens this address in the system's sign-in sheet, which does not
   * share the app's cookie. The callback therefore holds the token aside, and
   * the app's page, which has the cookie, completes the link.
   */
  app.get('/api/links/:service/url', requireUser, (c) => {
    const service = c.req.param('service') ?? '';
    if (!isOAuthService(service)) return c.json({ error: 'unknown_service' }, 404);
    const client = clientOf(service);
    if (!client) return c.json({ error: 'unavailable' }, 503);
    return c.json({ url: authorizeUrl(PROVIDERS[service], client, redirectOf(service), stateFor(service, c.get('user').id, 'app')) });
  });

  app.get('/api/links/:service/callback', async (c) => {
    const service = c.req.param('service') ?? '';
    if (!isOAuthService(service) || !clientOf(service)) return c.json({ error: 'unavailable' }, 503);
    const rawState = c.req.query('state') ?? '';
    const st = readState(rawState, service);
    const back = (result: string) =>
      st?.mode === 'app'
        ? c.redirect(`aquarimo://linked?${new URLSearchParams({ service, result, ...(result === 'ok' ? { state: rawState } : {}) })}`)
        : c.redirect(`/account?link=${result === 'ok' ? service : result}`);
    if (!st) return back('failed');
    if (st.mode === 'web') {
      // On the web the flow must come back to the browser of the owner who began it.
      const s = sessionOf(c);
      if (!s || s.level < 2 || s.user.id !== st.userId) return back('failed');
    }
    const code = c.req.query('code');
    if (!code) return back('declined');
    const refresh = await exchange(service, code);
    if (!refresh) return back('failed');
    if (st.mode === 'web') setLink(st.userId, service, true, { refresh });
    else
      db.prepare('INSERT OR REPLACE INTO link_pending (state_hash, user_id, service, data_sealed, expires_at) VALUES (?, ?, ?, ?, ?)').run(
        sha256(rawState),
        st.userId,
        service,
        seal(config.secret, JSON.stringify({ refresh })),
        now() + 600_000,
      );
    return back('ok');
  });

  /** The app's page completes a link begun in the sign-in sheet: only the owner the state names can. */
  app.post('/api/links/complete', requireUser, async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { state?: unknown };
    const raw = typeof body.state === 'string' ? body.state : '';
    const st = readState(raw);
    if (!st || st.userId !== c.get('user').id) return c.json({ error: 'bad_state' }, 403);
    const row = db.prepare('SELECT service, data_sealed, expires_at FROM link_pending WHERE state_hash = ? AND user_id = ?').get(sha256(raw), st.userId) as
      | { service: string; data_sealed: string; expires_at: number }
      | undefined;
    db.prepare('DELETE FROM link_pending WHERE state_hash = ? OR expires_at < ?').run(sha256(raw), now());
    if (!row || row.expires_at < now() || row.service !== st.service) return c.json({ error: 'expired' }, 410);
    db.prepare(
      'INSERT INTO links (user_id, service, enabled, data_sealed, updated_at) VALUES (?, ?, 1, ?, ?) ON CONFLICT (user_id, service) DO UPDATE SET enabled = 1, data_sealed = excluded.data_sealed, updated_at = excluded.updated_at',
    ).run(st.userId, st.service, row.data_sealed, now());
    return c.json({ ok: true, service: st.service });
  });

  /** A source the iPhone app reads on the phone: the server keeps only whether it is on, never what it reads. */
  app.put('/api/links/device/:service', requireUser, async (c) => {
    const service = c.req.param('service') ?? '';
    if (!DEVICE_SERVICES.has(service)) return c.json({ error: 'unknown_service' }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: unknown };
    setLink(c.get('user').id, service, body.enabled === true, null);
    return c.json({ ok: true });
  });

  app.delete('/api/links/:service', requireUser, async (c) => {
    const service = c.req.param('service') ?? '';
    if (!SERVICES.some((s) => s.id === service && !('always' in s))) return c.json({ error: 'unknown_service' }, 404);
    await revokeLink(c.get('user').id, service);
    setLink(c.get('user').id, service, false, null);
    return c.json({ ok: true });
  });

  /** Access tokens, in memory only, for their hour. */
  const access = new Map<string, { token: string; until: number }>();
  /** An access token for a linked service, refreshed when it has run out; null when the link is off or was taken back. */
  const accessFor = async (userId: string, service: OAuthService): Promise<string | null> => {
    const key = `${userId}:${service}`;
    const hit = access.get(key);
    if (hit && hit.until > now() + 30_000) return hit.token;
    const client = clientOf(service);
    const row = linkOf(userId, service);
    if (!client || !row?.enabled || !row.data_sealed) return null;
    const data = JSON.parse(unseal(config.secret, row.data_sealed) ?? 'null') as { refresh?: string } | null;
    if (!data?.refresh) return null;
    const res = await tokenRequest(deps.fetch, PROVIDERS[service], client, { grant_type: 'refresh_token', refresh_token: data.refresh });
    const tok = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; refresh_token?: string; error?: string };
    // The owner took the grant back at the provider: the link goes off, and the account page shows it unlinked.
    if (tok.error === 'invalid_grant') {
      setLink(userId, service, false, null);
      return null;
    }
    if (!res.ok || !tok.access_token) return null;
    if (tok.refresh_token && tok.refresh_token !== data.refresh) setLink(userId, service, true, { refresh: tok.refresh_token });
    access.set(key, { token: tok.access_token, until: now() + (tok.expires_in ?? 3600) * 1000 });
    return tok.access_token;
  };
  /** What each service said lately, so a tank that asks often does not ask the service as often. */
  const said = new Map<string, { at: number; value: unknown }>();
  const cached = async <T>(key: string, read: () => Promise<T>): Promise<T> => {
    const hit = said.get(key);
    if (hit && now() - hit.at < SIGNAL_CACHE_MS) return hit.value as T;
    const value = await read();
    said.set(key, { at: now(), value });
    return value;
  };

  /**
   * What the owner's linked services say, for the tank: when recent Spotify
   * plays began and how long they were, how many conversations in the inbox
   * are unread, and the busy blocks of the owner's day between from and to.
   * Each is null when it is not linked or did not answer. Also which sources
   * the iPhone app reads on the phone.
   */
  app.get('/api/signals', requireUser, async (c) => {
    const u = c.get('user');
    const from = Number(c.req.query('from'));
    const to = Number(c.req.query('to'));
    const span = Number.isFinite(from) && Number.isFinite(to) && to > from && to - from <= BUSY_SPAN_MAX && Math.abs(from - now()) < 2 * 86_400_000;
    const read = async <T>(service: OAuthService, extra: string, fn: (token: string) => Promise<T | null>): Promise<T | null> =>
      cached(`${u.id}:${service}:${extra}`, async () => {
        try {
          const tok = await accessFor(u.id, service);
          return tok ? await fn(tok) : null;
        } catch {
          return null;
        }
      });
    const [plays, unread, busy] = await Promise.all([
      read('spotify', '', (t) => readPlays(deps.fetch, t)),
      read('gmail', '', (t) => readUnread(deps.fetch, t)),
      span ? read('calendar', `${from}:${to}`, (t) => readBusy(deps.fetch, t, from, to)) : Promise.resolve(null),
    ]);
    const device = SERVICES.filter((s) => s.platform === 'iphone' && !!linkOf(u.id, s.id)?.enabled).map((s) => s.id);
    return c.json({
      spotify: plays ? { plays } : null,
      gmail: unread === null ? null : { unread },
      calendar: busy ? { busy } : null,
      device,
    });
  });

  // ------------------------------------------------------------ the subscription in the iPhone app

  /** The token the app puts on a purchase, so the server knows whose it is. */
  app.get('/api/appstore/token', requireUser, (c) => {
    if (!config.appStore) return c.json({ error: 'unavailable' }, 503);
    return c.json({ appAccountToken: accountToken(config.secret, c.get('user').id), productId: config.appStore.productId });
  });

  /** The app bought or restored the subscription: the server asks Apple about it and keeps what Apple says. */
  app.post('/api/appstore/claim', requireUser, async (c) => {
    if (!config.appStore) return c.json({ error: 'unavailable' }, 503);
    const u = c.get('user');
    const body = (await c.req.json().catch(() => ({}))) as { transactionId?: unknown };
    const id = typeof body.transactionId === 'string' || typeof body.transactionId === 'number' ? String(body.transactionId) : '';
    const sub = await subscriptionOf(deps.fetch, config.appStore, id, now()).catch(() => null);
    if (!sub) return c.json({ error: 'unknown_transaction' }, 400);
    // A purchase made for another account is not this owner's.
    if (sub.appAccountToken !== accountToken(config.secret, u.id)) return c.json({ error: 'not_yours' }, 403);
    db.prepare('UPDATE users SET appstore_original_tx = ?, appstore_until = ? WHERE id = ?').run(sub.originalTransactionId, sub.until, u.id);
    return c.json({ ok: true, until: sub.until });
  });

  /** Apple's notice that a subscription changed. Only Apple's own answer to the server's question is believed. */
  app.post('/api/appstore/notifications', async (c) => {
    if (!config.appStore) return c.json({ error: 'unavailable' }, 503);
    const original = notificationSubject(await c.req.json().catch(() => null));
    const owner = original ? (db.prepare('SELECT id FROM users WHERE appstore_original_tx = ?').get(original) as { id: string } | undefined) : undefined;
    if (owner && original) {
      const sub = await subscriptionOf(deps.fetch, config.appStore, original, now()).catch(() => null);
      if (sub && sub.appAccountToken === accountToken(config.secret, owner.id)) db.prepare('UPDATE users SET appstore_until = ? WHERE id = ?').run(sub.until, owner.id);
    }
    // Apple sends a notice again until it is answered with 200, whatever the server made of it.
    return c.json({ received: true });
  });

  // ------------------------------------------------------------ the mind asks Claude

  /**
   * The fish's questions to Claude, answered with the owner's own key or, for a
   * subscriber or a tester, the server's. The answer comes back as the JSON the game asked
   * for. Errors use the codes the game already understands: not_granted switches
   * asking off, rate_limited rests it, refused turns the fish away.
   */
  app.post('/api/mind/sample', requireUser, async (c) => {
    const u = c.get('user');
    const mind = mindOf(u);
    const key = mind === 'own_key' ? unseal(config.secret, u.api_key_sealed!) : mind ? (config.anthropic?.apiKey ?? null) : null;
    if (!key) return c.json({ error: { code: 'not_granted' } }, 403);
    const body = (await c.req.json().catch(() => ({}))) as { input?: unknown };
    if (typeof body.input !== 'string' || body.input.length > 20_000) return c.json({ error: { code: 'invalid_request' } }, 400);
    // Every fish asks a bounded number of questions a day: a subscriber's within what the subscription pays for, and an owner's own key within a cap that limits what a stolen session could spend.
    const day = new Date(now()).toISOString().slice(0, 10);
    const used = (db.prepare('SELECT calls FROM mind_calls WHERE user_id = ? AND day = ?').get(u.id, day) as { calls: number } | undefined)?.calls ?? 0;
    const cap = mind === 'subscription' ? (config.anthropic?.dailyCalls ?? 40) : (config.ownKeyDailyCalls ?? 200);
    if (used >= cap) return c.json({ error: { code: 'rate_limited', reason: 'usage_limit' } }, 429);
    db.prepare('INSERT INTO mind_calls (user_id, day, calls) VALUES (?, ?, 1) ON CONFLICT (user_id, day) DO UPDATE SET calls = calls + 1').run(u.id, day);
    const res = await deps.fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: config.anthropic?.model ?? 'claude-haiku-5-5',
        max_tokens: 2048,
        system: 'Answer with one JSON object only, no prose and no code fence.',
        messages: [{ role: 'user', content: body.input }],
      }),
    });
    if (res.status === 429) return c.json({ error: { code: 'rate_limited' } }, 429);
    if (res.status === 401 || res.status === 403) {
      // The owner's key stopped working: the account page says so.
      if (mind === 'own_key') db.prepare('UPDATE users SET api_key_ok = 0, api_key_checked_at = ? WHERE id = ?').run(now(), u.id);
      return c.json({ error: { code: mind === 'own_key' ? 'not_granted' : 'upstream_error' } }, 502);
    }
    if (!res.ok) return c.json({ error: { code: 'upstream_error' } }, 502);
    const msg = (await res.json()) as { stop_reason?: string; content?: { type: string; text?: string }[] };
    if (msg.stop_reason === 'refusal') return c.json({ error: { code: 'refused' } }, 422);
    const text = (msg.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('').trim();
    if (!text) return c.json({ error: { code: 'empty_completion' } }, 422);
    try {
      return c.json({ result: JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')) });
    } catch {
      return c.json({ error: { code: 'invalid_json' } }, 422);
    }
  });

  // ------------------------------------------------------------ pages

  addPasskeyRoutes({
    app,
    db,
    now,
    origin: site,
    rpID: new URL(config.baseUrl).hostname,
    secure,
    lib: deps.webauthn ?? defaultWebAuthn,
    sessionOf,
    requireUser,
    requireFresh,
    startSession: (c, userId) => startSession(c, userId, 2),
    confirmSession,
    alert,
  });

  const page = (c: Context<Env>, name: PageName) => {
    const html = deps.pages.html(name);
    return html ? c.html(html) : c.text('Not built yet: run npm run build:site.', 503);
  };
  app.get('/', (c) => page(c, 'index'));
  app.get('/privacy', (c) => page(c, 'privacy'));
  app.get('/support', (c) => page(c, 'support'));
  /**
   * The association file Apple reads to let the iPhone app use the site's passkeys and
   * open sign-in links in the app rather than in Safari.
   */
  app.get('/.well-known/apple-app-site-association', (c) => {
    if (!config.apple) return c.json({ error: 'not_found' }, 404);
    const appId = `${config.apple.teamId}.${config.apple.bundleId}`;
    return c.json({
      applinks: { details: [{ appIDs: [appId], components: [{ '/': '/auth/verify', comment: 'Sign-in links open in the app.' }, { '/': '/tank' }, { '/': '/account' }] }] },
      webcredentials: { apps: [appId] },
    });
  });
  /** The tank and the account open only to a browser that has passed the passkey. */
  const behindPasskey = (name: 'tank' | 'account') => (c: Context<Env>) => {
    const s = sessionOf(c);
    if (!s) return c.redirect('/?signin=1');
    if (s.level < 2) return c.redirect(`/passkey?next=/${name}`);
    return page(c, name);
  };
  app.get('/tank', behindPasskey('tank'));
  app.get('/account', behindPasskey('account'));
  app.get('/passkey', (c) => (sessionOf(c) ? page(c, 'passkey') : c.redirect('/?signin=1')));

  return app;
};
