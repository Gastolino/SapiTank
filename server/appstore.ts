/**
 * The subscription bought in the iPhone app, through the App Store. The app
 * buys with StoreKit and tells the server the transaction's id; the server
 * asks Apple's App Store Server API about it with its own key, over TLS, and
 * believes only what Apple answers there. A notification Apple sends to the
 * server is used only as a reason to ask again, so a forged one changes
 * nothing.
 *
 * Each purchase carries an app account token, a UUID the server derives from
 * the owner's id. A transaction is claimed only by the owner whose token it
 * carries, so one subscription cannot be shared among accounts.
 */
import { createHmac, createPrivateKey, sign as cryptoSign } from 'node:crypto';

export interface AppStoreConfig {
  /** App Store Connect's issuer id, the In-App Purchase key's id, and the key itself (the .p8 file's text). */
  issuerId: string;
  keyId: string;
  privateKey: string;
  bundleId: string;
  /** The product id of the subscription, e.g. com.aquarimo.app.mind.monthly. */
  productId: string;
  /** Sandbox while testing with TestFlight; Production once the app is live. */
  environment: 'Production' | 'Sandbox';
}

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');

/** The bearer token for the App Store Server API: ES256, valid for twenty minutes. */
export const appStoreJwt = (c: AppStoreConfig, nowMs: number): string => {
  const iat = Math.floor(nowMs / 1000);
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: c.keyId, typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iss: c.issuerId, iat, exp: iat + 1200, aud: 'appstoreconnect-v1', bid: c.bundleId }));
  const key = createPrivateKey(c.privateKey.replace(/\\n/g, '\n'));
  const sig = cryptoSign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64url(sig)}`;
};

/** The payload of a JWS that came straight from Apple over TLS. Its signature is Apple's; the channel already vouches for it. */
export const jwsPayload = <T>(jws: unknown): T | null => {
  if (typeof jws !== 'string') return null;
  const part = jws.split('.')[1];
  if (!part) return null;
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
};

/** The UUID an owner's purchases carry, derived from their id so the server keeps nothing more. */
export const accountToken = (secret: string, userId: string): string => {
  const h = createHmac('sha256', secret).update(`appstore-account:${userId}`).digest('hex');
  // A version-4-shaped UUID, as StoreKit requires.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

interface TransactionInfo {
  originalTransactionId?: string;
  productId?: string;
  bundleId?: string;
  expiresDate?: number;
  appAccountToken?: string;
  revocationDate?: number;
}

interface RenewalInfo {
  gracePeriodExpiresDate?: number;
}

export interface SubscriptionState {
  originalTransactionId: string;
  /** Until when the subscription is paid, in milliseconds since 1970; null when it is not live. */
  until: number | null;
  appAccountToken: string | null;
}

const PRODUCTION = 'https://api.storekit.itunes.apple.com';
const SANDBOX = 'https://api.storekit-sandbox.itunes.apple.com';

/** Apple's statuses: 1 active, 2 expired, 3 in billing retry, 4 in the billing grace period, 5 revoked. */
const LIVE = new Set([1, 4]);

/**
 * Asks Apple about the subscription a transaction belongs to. Returns null
 * when Apple does not know it, or it is not this app's subscription product.
 */
export const subscriptionOf = async (f: typeof fetch, c: AppStoreConfig, transactionId: string, nowMs: number): Promise<SubscriptionState | null> => {
  if (!/^\d{1,32}$/.test(transactionId)) return null;
  // A live app is asked about in production first, then in the sandbox, where App Review and TestFlight buy, as Apple advises.
  const hosts = c.environment === 'Production' ? [PRODUCTION, SANDBOX] : [SANDBOX];
  let res: Response | null = null;
  for (const host of hosts) {
    res = await f(`${host}/inApps/v1/subscriptions/${transactionId}`, { headers: { authorization: `Bearer ${appStoreJwt(c, nowMs)}` } });
    if (res.ok || res.status !== 404) break;
  }
  if (!res?.ok) return null;
  const j = (await res.json()) as {
    bundleId?: string;
    data?: { lastTransactions?: { status?: number; originalTransactionId?: string; signedTransactionInfo?: string; signedRenewalInfo?: string }[] }[];
  };
  if (j.bundleId && j.bundleId !== c.bundleId) return null;
  for (const group of j.data ?? [])
    for (const last of group.lastTransactions ?? []) {
      const tx = jwsPayload<TransactionInfo>(last.signedTransactionInfo);
      if (!tx || tx.productId !== c.productId || (tx.bundleId && tx.bundleId !== c.bundleId)) continue;
      const original = tx.originalTransactionId ?? last.originalTransactionId;
      if (!original) continue;
      let until: number | null = null;
      if (LIVE.has(last.status ?? 0) && !tx.revocationDate) {
        const grace = last.status === 4 ? jwsPayload<RenewalInfo>(last.signedRenewalInfo)?.gracePeriodExpiresDate : undefined;
        until = Math.max(tx.expiresDate ?? 0, grace ?? 0) || null;
      }
      return { originalTransactionId: original, until, appAccountToken: tx.appAccountToken?.toLowerCase() ?? null };
    }
  return null;
};

/** The original transaction a notification from Apple is about, read only to know whom to ask about. */
export const notificationSubject = (body: unknown): string | null => {
  const outer = jwsPayload<{ data?: { signedTransactionInfo?: string } }>((body as { signedPayload?: unknown })?.signedPayload);
  const tx = jwsPayload<TransactionInfo>(outer?.data?.signedTransactionInfo);
  return typeof tx?.originalTransactionId === 'string' && /^\d{1,32}$/.test(tx.originalTransactionId) ? tx.originalTransactionId : null;
};
