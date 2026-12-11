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
 *   ANTHROPIC_API_KEY, MIND_DAILY_UNITS                         the mind for subscribers, and their daily allowance (400 units)
 *   ANTHROPIC_MODEL_QUICK, ANTHROPIC_MODEL_DEFAULT, ANTHROPIC_MODEL_COMPLEX   the model behind each gear of question
 *   OWN_KEY_DAILY_UNITS   the daily allowance of an owner's own key (2000 units)
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { DEFAULT_MODELS, createApp } from './app';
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
  ...(env.ANTHROPIC_API_KEY ? { anthropic: { apiKey: env.ANTHROPIC_API_KEY, dailyUnits: Number(env.MIND_DAILY_UNITS ?? 400) } } : {}),
  // The models hold for every key that answers, the site's and owners' own.
  models: {
    quick: env.ANTHROPIC_MODEL_QUICK ?? DEFAULT_MODELS.quick,
    default: env.ANTHROPIC_MODEL_DEFAULT ?? DEFAULT_MODELS.default,
    complex: env.ANTHROPIC_MODEL_COMPLEX ?? DEFAULT_MODELS.complex,
  },
  ownKeyDailyUnits: Number(env.OWN_KEY_DAILY_UNITS ?? 2000),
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
  console.log(env.RESEND_API_KEY ? `  email: sent through Resend from ${mailFrom}` : '  email: printed here (set RESEND_API_KEY to send)');
});
