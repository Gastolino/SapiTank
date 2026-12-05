/**
 * Passkeys: what an owner must have, besides their email, to open their tank.
 * A passkey lives on the owner's phone or computer and is unlocked by their
 * face, fingerprint or device PIN; the server keeps only its public half, so a
 * copy of the database opens nothing. Every way in needs one:
 *
 *   - the passkey alone, from the landing page;
 *   - an email link, then the passkey, or one of the recovery codes shown when
 *     the first passkey was made, for an owner who lost their devices.
 *
 * Confirming with the passkey also counts as the fresh sign-in that changing
 * the key, adding or removing a passkey, emptying the tank and deleting the
 * account need.
 */
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import * as webauthn from '@simplewebauthn/server';
import type { AuthenticatorTransportFuture } from '@simplewebauthn/server';
import { randomInt } from 'node:crypto';
import type { Db } from './db';
import type { Env, Session } from './app';
import { sha256, token } from './crypto';

export type WebAuthnLib = Pick<typeof webauthn, 'generateRegistrationOptions' | 'verifyRegistrationResponse' | 'generateAuthenticationOptions' | 'verifyAuthenticationResponse'>;

export interface PasskeyContext {
  app: Hono<Env>;
  db: Db;
  now: () => number;
  /** The site's origin, such as https://aquarimo.com, and its host name, which passkeys are bound to. */
  origin: string;
  rpID: string;
  secure: boolean;
  lib: WebAuthnLib;
  sessionOf: (c: Context<Env>) => Session | null;
  requireUser: MiddlewareHandler<Env>;
  requireFresh: MiddlewareHandler<Env>;
  /** Opens a session that has passed the passkey, for this owner, in this browser. */
  startSession: (c: Context<Env>, userId: string) => void;
  /** Marks a session as having passed the passkey just now. */
  confirmSession: (idHash: string) => void;
  alert: (to: string, subject: string, text: string) => Promise<void>;
}

const CHALLENGE_COOKIE = 'st_wa';
const CHALLENGE_MINUTES = 5;
const RECOVERY_CODES = 8;
/**
 * Recovery codes are written in letters and digits nobody mistakes for one
 * another, in the site's pixel font too: no I, L, O, 0 or 1, and no V or W,
 * which differ from U and H there by a single pixel.
 */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUXYZ23456789';
/** Recovery code guesses one session may make in an hour. */
const CODE_TRIES = 10;

interface PasskeyRow {
  id: string;
  user_id: string;
  public_key: string;
  counter: number;
  transports: string | null;
  name: string;
  backed_up: number;
  created_at: number;
  last_used_at: number | null;
}

const b64 = (u: Uint8Array): string => Buffer.from(u).toString('base64url');
const fromB64 = (s: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(s, 'base64url'));
const transportsOf = (row: PasskeyRow): AuthenticatorTransportFuture[] | undefined => (row.transports ? (JSON.parse(row.transports) as AuthenticatorTransportFuture[]) : undefined);
/** A passkey's name as the owner sees it: a few words the pixel font can draw. */
const cleanName = (raw: unknown): string => {
  const s = typeof raw === 'string' ? raw.toUpperCase().replace(/[^A-Z0-9 ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24) : '';
  return s || 'PASSKEY';
};
const normalCode = (raw: string): string => raw.toUpperCase().replace(/[^A-Z0-9]/g, '');

export const addPasskeyRoutes = (x: PasskeyContext): void => {
  const { app, db, now } = x;
  const passkeysOf = (userId: string) => db.prepare('SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at').all(userId) as unknown as PasskeyRow[];
  const userEmail = (userId: string) => (db.prepare('SELECT email FROM users WHERE id = ?').get(userId) as { email: string } | undefined)?.email ?? null;

  /** Keeps a challenge for one ceremony, single-use, behind a random id in a cookie. */
  const keepChallenge = (c: Context<Env>, challenge: string, kind: 'register' | 'login', userId: string | null) => {
    const id = token();
    db.prepare('DELETE FROM challenges WHERE expires_at < ?').run(now());
    db.prepare('INSERT INTO challenges (id_hash, challenge, kind, user_id, expires_at) VALUES (?, ?, ?, ?, ?)').run(sha256(id), challenge, kind, userId, now() + CHALLENGE_MINUTES * 60_000);
    setCookie(c, CHALLENGE_COOKIE, id, { httpOnly: true, secure: x.secure, sameSite: 'Strict', path: '/api/passkey', maxAge: CHALLENGE_MINUTES * 60 });
  };
  const takeChallenge = (c: Context<Env>, kind: 'register' | 'login'): { challenge: string; user_id: string | null } | null => {
    const id = getCookie(c, CHALLENGE_COOKIE);
    deleteCookie(c, CHALLENGE_COOKIE, { path: '/api/passkey' });
    if (!id) return null;
    const row = db.prepare('SELECT challenge, kind, user_id, expires_at FROM challenges WHERE id_hash = ?').get(sha256(id)) as
      | { challenge: string; kind: string; user_id: string | null; expires_at: number }
      | undefined;
    db.prepare('DELETE FROM challenges WHERE id_hash = ?').run(sha256(id));
    return row && row.kind === kind && row.expires_at >= now() ? row : null;
  };

  /** The first passkey may be made from an email sign-in; any later one needs the passkey, confirmed lately. */
  const mayAddPasskey = (s: Session): 'ok' | 'passkey_needed' | 'reauth' => {
    if (passkeysOf(s.user.id).length === 0) return 'ok';
    if (s.level < 2) return 'passkey_needed';
    return s.verifiedAt !== null && now() - s.verifiedAt <= 15 * 60_000 ? 'ok' : 'reauth';
  };

  const makeCodes = (userId: string): string[] => {
    db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(userId);
    const codes: string[] = [];
    for (let i = 0; i < RECOVERY_CODES; i++) {
      let raw = '';
      for (let j = 0; j < 10; j++) raw += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      codes.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
      db.prepare('INSERT INTO recovery_codes (user_id, code_hash, created_at) VALUES (?, ?, ?)').run(userId, sha256(raw), now());
    }
    return codes;
  };
  const codesLeft = (userId: string) => (db.prepare('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL').get(userId) as { n: number }).n;

  // ------------------------------------------------------------ making a passkey

  app.post('/api/passkey/register/options', async (c) => {
    const s = x.sessionOf(c);
    if (!s) return c.json({ error: 'signed_out' }, 401);
    const may = mayAddPasskey(s);
    if (may !== 'ok') return c.json({ error: may }, may === 'reauth' ? 403 : 401);
    const options = await x.lib.generateRegistrationOptions({
      rpName: 'Aquarimo',
      rpID: x.rpID,
      userName: s.user.email,
      userDisplayName: s.user.email,
      userID: new TextEncoder().encode(s.user.id),
      attestationType: 'none',
      excludeCredentials: passkeysOf(s.user.id).map((p) => ({ id: p.id, transports: transportsOf(p) })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    keepChallenge(c, options.challenge, 'register', s.user.id);
    return c.json(options);
  });

  app.post('/api/passkey/register/verify', async (c) => {
    const s = x.sessionOf(c);
    if (!s) return c.json({ error: 'signed_out' }, 401);
    const kept = takeChallenge(c, 'register');
    if (!kept || kept.user_id !== s.user.id) return c.json({ error: 'expired' }, 400);
    const may = mayAddPasskey(s);
    if (may !== 'ok') return c.json({ error: may }, may === 'reauth' ? 403 : 401);
    const body = (await c.req.json().catch(() => ({}))) as { response?: unknown; name?: unknown };
    let v: Awaited<ReturnType<WebAuthnLib['verifyRegistrationResponse']>>;
    try {
      v = await x.lib.verifyRegistrationResponse({
        response: body.response as Parameters<WebAuthnLib['verifyRegistrationResponse']>[0]['response'],
        expectedChallenge: kept.challenge,
        expectedOrigin: x.origin,
        expectedRPID: x.rpID,
        requireUserVerification: true,
      });
    } catch {
      return c.json({ error: 'passkey_failed' }, 400);
    }
    if (!v.verified) return c.json({ error: 'passkey_failed' }, 400);
    const first = passkeysOf(s.user.id).length === 0;
    const cred = v.registrationInfo.credential;
    const name = cleanName(body.name);
    db.prepare('INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, backed_up, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      cred.id,
      s.user.id,
      b64(cred.publicKey),
      cred.counter,
      cred.transports ? JSON.stringify(cred.transports) : null,
      name,
      v.registrationInfo.credentialBackedUp ? 1 : 0,
      now(),
      now(),
    );
    x.confirmSession(s.idHash);
    await x.alert(s.user.email, 'A passkey was added to your Aquarimo account', `A passkey named ${name} was added to your Aquarimo account.`);
    // The first passkey comes with recovery codes, shown this once.
    return c.json(first ? { ok: true, codes: makeCodes(s.user.id) } : { ok: true });
  });

  // ------------------------------------------------------------ using a passkey

  app.post('/api/passkey/login/options', async (c) => {
    const s = x.sessionOf(c);
    // After an email link the browser is asked for this owner's passkeys; from the landing page, for any it holds.
    const mine = s ? passkeysOf(s.user.id) : [];
    const options = await x.lib.generateAuthenticationOptions({
      rpID: x.rpID,
      userVerification: 'required',
      ...(mine.length ? { allowCredentials: mine.map((p) => ({ id: p.id, transports: transportsOf(p) })) } : {}),
    });
    keepChallenge(c, options.challenge, 'login', s?.user.id ?? null);
    return c.json(options);
  });

  app.post('/api/passkey/login/verify', async (c) => {
    const kept = takeChallenge(c, 'login');
    if (!kept) return c.json({ error: 'expired' }, 400);
    const body = (await c.req.json().catch(() => ({}))) as { response?: { id?: unknown } };
    const id = typeof body.response?.id === 'string' ? body.response.id : '';
    const row = db.prepare('SELECT * FROM passkeys WHERE id = ?').get(id) as unknown as PasskeyRow | undefined;
    if (!row || (kept.user_id && row.user_id !== kept.user_id)) return c.json({ error: 'unknown_passkey' }, 400);
    let v: Awaited<ReturnType<WebAuthnLib['verifyAuthenticationResponse']>>;
    try {
      v = await x.lib.verifyAuthenticationResponse({
        response: body.response as Parameters<WebAuthnLib['verifyAuthenticationResponse']>[0]['response'],
        expectedChallenge: kept.challenge,
        expectedOrigin: x.origin,
        expectedRPID: x.rpID,
        credential: { id: row.id, publicKey: fromB64(row.public_key), counter: row.counter, transports: transportsOf(row) },
        requireUserVerification: true,
      });
    } catch {
      return c.json({ error: 'passkey_failed' }, 400);
    }
    if (!v.verified) return c.json({ error: 'passkey_failed' }, 400);
    db.prepare('UPDATE passkeys SET counter = ?, last_used_at = ?, backed_up = ? WHERE id = ?').run(v.authenticationInfo.newCounter, now(), v.authenticationInfo.credentialBackedUp ? 1 : 0, row.id);
    const s = x.sessionOf(c);
    if (s && s.user.id === row.user_id) x.confirmSession(s.idHash);
    else x.startSession(c, row.user_id);
    return c.json({ ok: true });
  });

  // ------------------------------------------------------------ recovery codes

  const codeTries = new Map<string, number[]>();
  app.post('/api/recovery/use', async (c) => {
    const s = x.sessionOf(c);
    if (!s) return c.json({ error: 'signed_out' }, 401);
    const tries = (codeTries.get(s.idHash) ?? []).filter((t) => t > now() - 3_600_000);
    if (tries.length >= CODE_TRIES) return c.json({ error: 'too_many' }, 429);
    codeTries.set(s.idHash, [...tries, now()]);
    const body = (await c.req.json().catch(() => ({}))) as { code?: unknown };
    const hash = sha256(normalCode(typeof body.code === 'string' ? body.code : ''));
    const done = db.prepare('UPDATE recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL').run(now(), s.user.id, hash);
    if (!done.changes) return c.json({ error: 'bad_code' }, 400);
    x.confirmSession(s.idHash);
    const left = codesLeft(s.user.id);
    await x.alert(s.user.email, 'A recovery code was used on Aquarimo', `A recovery code opened your Aquarimo tank. ${left} codes are left.`);
    return c.json({ ok: true, left });
  });

  app.post('/api/recovery/new', x.requireUser, x.requireFresh, async (c) => {
    const u = c.get('user');
    const codes = makeCodes(u.id);
    await x.alert(u.email, 'New recovery codes for Aquarimo', 'New recovery codes were made for your Aquarimo account. The old ones no longer work.');
    return c.json({ codes });
  });

  // ------------------------------------------------------------ the owner's passkeys

  app.get('/api/passkeys', x.requireUser, (c) => {
    const u = c.get('user');
    return c.json({
      passkeys: passkeysOf(u.id).map((p) => ({ id: p.id, name: p.name, createdAt: p.created_at, lastUsedAt: p.last_used_at, synced: !!p.backed_up })),
      codesLeft: codesLeft(u.id),
    });
  });

  app.delete('/api/passkeys/:id', x.requireUser, x.requireFresh, async (c) => {
    const u = c.get('user');
    const mine = passkeysOf(u.id);
    const row = mine.find((p) => p.id === c.req.param('id'));
    if (!row) return c.json({ error: 'unknown_passkey' }, 404);
    // The last passkey stays: without one the tank could be opened by email alone.
    if (mine.length === 1) return c.json({ error: 'last_passkey' }, 400);
    db.prepare('DELETE FROM passkeys WHERE id = ?').run(row.id);
    await x.alert(userEmail(u.id) ?? u.email, 'A passkey was removed from Aquarimo', `The passkey named ${row.name} was removed from your Aquarimo account.`);
    return c.json({ ok: true });
  });
};

export const defaultWebAuthn: WebAuthnLib = webauthn;
