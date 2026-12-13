# Running the site

The site is one Node server that serves three pages (the landing page, the tank and the account page) and the API behind them. It keeps everything in one SQLite file. This page sets out what it needs and how to run it.

## On your own computer

You need Node 22.5 or later, because the server uses Node's built-in SQLite driver.

```bash
npm install
```

```bash
npm run build:site
```

```bash
npm run dev:server
```

Open http://localhost:8787 and ask for a sign-in link. Without an email service the server prints the link in its terminal; open it in the same browser. Accounts listed in `TESTERS` (comma-separated emails) see the developer tools in the tank; everyone else sees ME where DEV would be, which leads to the account page.

To work on the pages with live reloading, run the server with `BASE_URL=http://localhost:5174` and, in a second terminal, `npm run dev:site`, then open http://localhost:5174. Vite passes `/api` and `/auth` on to the server.

## In production

```bash
docker build -t sapitank .
```

```bash
docker run -p 8787:8787 -v sapitank-data:/data --env-file sapitank.env sapitank
```

Put the server behind HTTPS. The session cookie is marked Secure whenever `BASE_URL` starts with `https://`, and the server refuses to start in that case without `SERVER_SECRET`. Back up the `/data` volume: it holds every owner's tank.

## On Railway

1. In Railway, create a project from the GitHub repository and pick the branch to deploy. Railway finds the Dockerfile and builds it.
2. In the service's Settings, under Volumes, add a volume mounted at `/data`.
3. Under Variables, add the settings below. Railway sets `PORT` itself.
4. Under Networking, generate a Railway domain to try the site, then add your own domain and create the CNAME (and TXT) record Railway shows at your DNS provider. Set `BASE_URL` to the address owners will use, and redeploy.

## Settings

| Variable | What it does |
| --- | --- |
| `BASE_URL` | Where owners reach the site, such as `https://aquarimo.com`. Sign-in links and Stripe and Spotify return addresses are built from it. |
| `SERVER_SECRET` | A long random string. It seals owners' Claude keys and linked-service tokens, and signs Spotify's state. If you change it, sealed secrets can no longer be opened and owners have to enter them again. |
| `DATABASE_PATH` | The SQLite file; `/data/sapitank.db` in the image. |
| `TESTERS` | Emails that see the developer tools. |
| `RESEND_API_KEY`, `MAIL_FROM` | Sends sign-in links through Resend. `MAIL_FROM` must be an address on a domain you have verified there. |
| `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET` | The subscription. Without all three, the account page says subscriptions are not open yet. |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `MIND_DAILY_CALLS` | The key that answers subscribers' fish, the model it asks, and how many questions a subscriber's fish may ask a day (40 by default). Owners who give their own key are not counted against this. |
| `OWN_KEY_DAILY_CALLS` | How many questions a day an owner's own Claude key may answer (200 by default), so a stolen session cannot run up their bill. |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | Linking Spotify. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Linking the Gmail inbox's unread count and Google Calendar's busy times. Without them, the ME page shows both as not open yet. |
| `IOS_TEAM_ID`, `IOS_BUNDLE_ID` | The iPhone app. With both, the server serves `/.well-known/apple-app-site-association`, which lets the app use the site's passkeys and open sign-in links. |
| `APPSTORE_ISSUER_ID`, `APPSTORE_KEY_ID`, `APPSTORE_PRIVATE_KEY`, `APPSTORE_PRODUCT_ID`, `APPSTORE_ENVIRONMENT` | The subscription sold in the iPhone app (with `IOS_BUNDLE_ID`). `APPSTORE_ENVIRONMENT` is `Sandbox` or `Production`. |
| `REVIEW_EMAIL`, `REVIEW_CODE` | The one account App Review signs in to with a code instead of an email link and a passkey. The code must be at least twelve characters; without both, no account signs in that way. |

## Setting up the services

**Stripe.** Create a product with a recurring price and put the price's id in `STRIPE_PRICE_ID`. Add a webhook endpoint at `https://<your site>/api/billing/webhook` for the events `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`, and put its signing secret in `STRIPE_WEBHOOK_SECRET`. Turn on the customer portal in Stripe's settings, so that Manage the subscription works. The server reads the paid-until date both where Stripe's API versions before 2025-03-31 put it and where later versions put it, on the subscription's items. Deleting an account deletes the Stripe customer, which cancels the subscription at once.

**Resend.** Verify the domain you send from and create an API key with permission to send.

**Spotify.** Create an app in Spotify's developer dashboard and add `https://<your site>/api/links/spotify/callback` as a redirect URI. The server asks only for recently played tracks. Since February 2026 an app in Spotify's Development Mode needs a Premium account behind it and admits only a handful of users, each added by hand in the app's settings; opening it to everyone takes Spotify's extended quota, for which Spotify reviews applications from established businesses. Until then, leave the Spotify settings unset and the account page shows Spotify as not open yet, or set them and add your testers as users.

**Google.** One OAuth client of the Web application type serves both Gmail and Calendar. Its redirect URIs are `https://<your site>/api/links/gmail/callback` and `https://<your site>/api/links/calendar/callback`, and its consent screen asks for `gmail.labels` and `calendar.freebusy` only. [IOS.md](IOS.md) sets out the consent screen and Google's verification.

**The iPhone app and the App Store.** [IOS.md](IOS.md) sets out the Apple side: the app record, the subscription, the notification URL `https://<your site>/api/appstore/notifications`, and the keys.

**Anthropic.** Create an API key for the server's own account. It answers only for owners with a live subscription.

## How an account is protected

Every tank opens only with a passkey: a key kept on the owner's phone or computer and unlocked by their face, fingerprint or device PIN. The server keeps only its public half, so a copy of the database opens nothing. An owner signs in with the passkey alone, or follows an email link and then uses the passkey. A new owner makes their passkey right after their first email link, and sees eight recovery codes once; with an email link, one code stands in for a lost passkey, once. Passkeys are bound to the host name in `BASE_URL`, so changing the domain means making new ones.

The email link proves the owner holds the inbox: it is random, works once, lasts fifteen minutes, and is stored only as a hash. Opening the link shows a page with one button, and only pressing it signs in, so a mail scanner that opens links cannot use one up. The session cookie is random, readable only by the server (HttpOnly), sent only over HTTPS (Secure) and not with requests from other sites (SameSite=Lax); the server also refuses any change whose Origin header names another site.

Saving or removing a Claude key, adding or removing a passkey, making new recovery codes, emptying the tank and deleting the account need the passkey used in the last fifteen minutes; otherwise the account page asks for it. Every change to the key or the passkeys, and every recovery code used, sends the owner an email. The key is checked with Anthropic before it is kept, sealed with AES-256-GCM under `SERVER_SECRET`, and never sent to a browser again; the account page shows only its last four characters. An owner's own key answers at most `OWN_KEY_DAILY_CALLS` questions a day. One network address may ask for twenty sign-in links an hour, and one email address for five. Sign out everywhere ends every session at once.

The accounts that run the site hold the keys to all of this: whoever controls the Railway project can read `SERVER_SECRET` and the database. Protect Railway, GitHub, Cloudflare, Resend, Anthropic and the email account behind them with two-factor sign-in.

## What the server keeps

The server keeps an owner's email, their sessions (hashed), their tank, their subscription's status (from Stripe, and from the App Store with the original transaction's id), their linked services (sealed), and the number of questions their fish asked each day. A link begun in the iPhone app waits, sealed, for at most ten minutes until the owner's page completes it. What linked services say (Spotify's plays, the inbox's unread count, the busy times) is kept in memory for two minutes and never written down; Spotify's titles and artists are dropped as they arrive. A sign-in link is stored only as a hash, so a copy of the database holds no link that works. The weather link keeps the owner's place rounded to a tenth of a degree. Deleting the account removes every row that belongs to it.
