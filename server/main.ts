/**
 * Starts the SapiTank server: reads its settings from the environment, opens
 * the database, and serves the API and the built site (npm run build:site).
 *
 * Settings, all from the environment:
 *   PORT              port to listen on (8787)
 *   BASE_URL          where the site is reached, e.g. https://aquarimo.com (http://localhost:8787)
 *   SERVER_SECRET     long random string; seals owners' secrets and signs states (required in production)
 *   DATABASE_PATH     the SQLite file (data/sapitank.db)
 *   SITE_DIR          the built site (dist/site)
 *   TESTERS           comma-separated emails that see the developer tools
 *   RESEND_API_KEY, MAIL_FROM          send sign-in links by email; without them, links are printed here
 *   STRIPE_SECRET_KEY, STRIPE_PRICE_ID, STRIPE_WEBHOOK_SECRET   the subscription
 *   SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET                    linking Spotify
 *   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET                      linking the Gmail inbox count and Google Calendar
 *   IOS_TEAM_ID, IOS_BUNDLE_ID                                  the iPhone app: passkeys and sign-in links in the app
 *   APPSTORE_ISSUER_ID, APPSTORE_KEY_ID, APPSTORE_PRIVATE_KEY,
 *   APPSTORE_PRODUCT_ID, APPSTORE_ENVIRONMENT                   the subscription sold in the iPhone app
 *   REVIEW_EMAIL, REVIEW_CODE                                   the account App Review signs in to with a code
 *   ANTHROPIC_API_KEY, ANTHROPIC_MODEL, MIND_DAILY_CALLS        the mind for subscribers
 *   OWN_KEY_DAILY_CALLS   questions a day an owner's own key may answer (200)
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app';
import type { Config, Mailer } from './app';
import { openDb } from './db';

const env = process.env;
const port = Number(env.PORT ?? 8787);
const baseUrl = (env.BASE_URL ?? `http://localhost:${port}`).replace(/\/$/, '');
const production = baseUrl.startsWith('https://');
if (production && !env.SERVER_SECRET) throw new Error('SERVER_SECRET must be set in production.');

const config: Config = {
  baseUrl,
  secret: env.SERVER_SECRET ?? 'development-secret-not-for-production',
  testers: (env.TESTERS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  ...(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_ID && env.STRIPE_WEBHOOK_SECRET
    ? { stripe: { secretKey: env.STRIPE_SECRET_KEY, priceId: env.STRIPE_PRICE_ID, webhookSecret: env.STRIPE_WEBHOOK_SECRET } }
    : {}),
  ...(env.SPOTIFY_CLIENT_ID && env.SPOTIFY_CLIENT_SECRET ? { spotify: { clientId: env.SPOTIFY_CLIENT_ID, clientSecret: env.SPOTIFY_CLIENT_SECRET } } : {}),
  ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } } : {}),
  ...(env.IOS_TEAM_ID && env.IOS_BUNDLE_ID ? { apple: { teamId: env.IOS_TEAM_ID, bundleId: env.IOS_BUNDLE_ID } } : {}),
  ...(env.APPSTORE_ISSUER_ID && env.APPSTORE_KEY_ID && env.APPSTORE_PRIVATE_KEY && env.APPSTORE_PRODUCT_ID && env.IOS_BUNDLE_ID
    ? {
        appStore: {
          issuerId: env.APPSTORE_ISSUER_ID,
          keyId: env.APPSTORE_KEY_ID,
          privateKey: env.APPSTORE_PRIVATE_KEY,
          bundleId: env.IOS_BUNDLE_ID,
          productId: env.APPSTORE_PRODUCT_ID,
          environment: env.APPSTORE_ENVIRONMENT === 'Production' ? ('Production' as const) : ('Sandbox' as const),
        },
      }
    : {}),
  // A review code shorter than twelve characters is refused, so a weak one cannot open the account.
  ...(env.REVIEW_EMAIL && (env.REVIEW_CODE ?? '').length >= 12 ? { review: { email: env.REVIEW_EMAIL.trim().toLowerCase(), code: env.REVIEW_CODE! } } : {}),
  ...(env.ANTHROPIC_API_KEY
    ? { anthropic: { apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL ?? 'claude-haiku-5-5', dailyCalls: Number(env.MIND_DAILY_CALLS ?? 40) } }
    : {}),
  ownKeyDailyCalls: Number(env.OWN_KEY_DAILY_CALLS ?? 200),
};

const mailFrom = env.MAIL_FROM ?? 'Aquarimo <tank@aquarimo.com>';
const mailer: Mailer = env.RESEND_API_KEY
  ? {
      send: async (to, subject, text) => {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
          body: JSON.stringify({ from: mailFrom, to, subject, text }),
        });
        // Resend says why it refused, such as a sender on a domain it has not verified.
        if (!res.ok) {
          const why = (await res.json().catch(() => ({}))) as { name?: string; message?: string };
          throw new Error(`Resend answered ${res.status}: ${why.name ?? ''} ${why.message ?? ''}`.trim());
        }
      },
    }
  : {
      send: async (to, _subject, text) => {
        console.log(`\n[mail to ${to}]\n${text}\n`);
      },
    };

const dbPath = env.DATABASE_PATH ?? 'data/sapitank.db';
mkdirSync(dirname(dbPath), { recursive: true });
const siteDir = env.SITE_DIR ?? 'dist/site';

const app = createApp({
  db: openDb(dbPath),
  config,
  mailer,
  fetch,
  pages: {
    html: (name) => {
      try {
        return readFileSync(join(siteDir, `${name}.html`), 'utf8');
      } catch {
        return null;
      }
    },
  },
});
app.use('/assets/*', serveStatic({ root: siteDir }));
app.use('/fonts/*', serveStatic({ root: siteDir }));
app.use('/favicon.svg', serveStatic({ root: siteDir }));
// The logo and the icons, served one by one, as the favicon is: the pages name no other file at the root.
for (const file of ['logo.svg', 'logo-stacked.svg', 'mark.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest']) app.use(`/${file}`, serveStatic({ root: siteDir }));

serve({ fetch: app.fetch, port }, () => {
  console.log(`SapiTank at ${baseUrl}`);
  if (!config.stripe) console.log('  billing: off (set STRIPE_SECRET_KEY, STRIPE_PRICE_ID, STRIPE_WEBHOOK_SECRET)');
  if (!config.anthropic) console.log('  mind for subscribers: off (set ANTHROPIC_API_KEY)');
  if (!config.appStore) console.log('  App Store subscription: off (set APPSTORE_* and IOS_BUNDLE_ID)');
  if (!config.apple) console.log('  iPhone app association: off (set IOS_TEAM_ID and IOS_BUNDLE_ID)');
  console.log(env.RESEND_API_KEY ? `  email: sent through Resend from ${mailFrom}` : '  email: printed here (set RESEND_API_KEY to send)');
});
