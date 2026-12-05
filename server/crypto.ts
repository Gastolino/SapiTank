/**
 * Small pieces of cryptography the server needs: random tokens, one-way hashes
 * for what is stored (a stolen database holds no usable sign-in link or
 * session), sealing for secrets an owner hands over (their own Claude key, a
 * service's refresh token), and the checks on Stripe's signed webhooks.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const token = (bytes = 32): string => randomBytes(bytes).toString('base64url');

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** A 32-byte key from the server's secret, for sealing. */
const keyOf = (secret: string): Buffer => createHash('sha256').update(`sapitank-seal:${secret}`).digest();

/** Seals a secret with AES-256-GCM: iv, tag and text, in base64url, joined by dots. */
export const seal = (secret: string, plain: string): string => {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const text = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), text].map((b) => b.toString('base64url')).join('.');
};

/** Opens a sealed secret, or null when it was sealed with another key or tampered with. */
export const unseal = (secret: string, sealed: string): string | null => {
  try {
    const [iv, tag, text] = sealed.split('.').map((p) => Buffer.from(p, 'base64url'));
    const d = createDecipheriv('aes-256-gcm', keyOf(secret), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(text), d.final()]).toString('utf8');
  } catch {
    return null;
  }
};

/** An HMAC-signed value that the server alone can make, such as an OAuth state. */
export const sign = (secret: string, value: string): string => `${value}.${createHmac('sha256', secret).update(value).digest('base64url')}`;

export const verifySigned = (secret: string, signed: string): string | null => {
  const at = signed.lastIndexOf('.');
  if (at < 0) return null;
  const value = signed.slice(0, at);
  const want = Buffer.from(sign(secret, value).slice(at + 1));
  const got = Buffer.from(signed.slice(at + 1));
  return want.length === got.length && timingSafeEqual(want, got) ? value : null;
};

/**
 * Checks a Stripe webhook signature header ("t=...,v1=...") against the raw
 * body, within five minutes of the timestamp, as Stripe documents.
 */
export const verifyStripe = (secret: string, header: string | undefined, raw: string, nowSec: number): boolean => {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  const v1 = header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .map((p) => p.slice(3));
  if (!Number.isFinite(t) || Math.abs(nowSec - t) > 300 || !v1.length) return false;
  const want = Buffer.from(createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex'));
  return v1.some((s) => {
    const got = Buffer.from(s);
    return got.length === want.length && timingSafeEqual(got, want);
  });
};
