# The iPhone app and the App Store

This page takes Aquarimo from this repository to the App Store. It describes what is built, then every step that needs one of your accounts, in the order you take them. The steps that only you can take are the ones that need your Apple, Google and Spotify accounts, a Mac and an iPhone.

## What is built

The app lives in `ios/`. It is a SwiftUI shell around a web view that loads the site (`https://aquarimo.com/tank`), so the iPhone draws the same fish as the browser, from the same server, as the design record planned ("It later runs inside a native iPhone shell"). The app adds what a web page cannot do, through a bridge the site's pages call (`src/site/native.ts` on the page, `ios/Aquarimo/Sources/TankModel.swift` in the app):

| What | Where in the app | What the fish takes from it |
| --- | --- | --- |
| Apple Health: steps and time in daylight for today | `HealthSource.swift` | The steps and outdoors channels, through `src/world/feeds.ts` |
| Music another app plays while Aquarimo is open | `MusicListener.swift` | The music channel, at the neutral half; skipped when Spotify is linked, so nothing counts twice |
| The phone's calendars: busy times today | `CalendarSource.swift` | The notice board; never sent to the server |
| Linking Spotify, Gmail and Google Calendar | `LinkSession.swift` | Google and Spotify refuse to sign in inside a web view, so the system's sign-in sheet opens instead |
| Sharing a picture of the tank | `Share.swift` | The SHARE button beside ME opens the share sheet: Instagram, TikTok, Messages, X and the rest |
| The subscription | `Store.swift` | StoreKit 2; the server asks Apple about each purchase (`server/appstore.ts`) |
| A notice when the fish will look hungry | `Notices.swift` | A local notification, scheduled by the page from a copy of the world run forward (`src/site/notices.ts`) |

Sign-in links open in the app as universal links, and passkeys work in the web view because the app and the site name each other (`/.well-known/apple-app-site-association`, served by the server, and the app's associated-domains entitlement).

On the web, the same account page links Spotify, Gmail and Google Calendar by the usual redirect, and the notice board and the letterbox work in the browser too. Only Health, the phone's calendar and music, and notices need the app.

### Decisions taken for this build

- **Payment in the app goes through the App Store only.** Apple requires in-app purchase for a digital subscription (guideline 3.1.1). Outside the United States an app may not link to another way to pay, so the app hides the Stripe buttons and the Claude key form everywhere. Stripe and the key form stay on the web, and an owner who pays on the web has a mind in the app as well (guideline 3.1.3(b), which the in-app purchase satisfies).
- **"Socials" means sharing.** Instagram closed its Basic Display API in December 2024, and X charges for reading, so the app reads no social account. It shares a picture of the tank to any social app through the share sheet instead.
- **Gmail gives a count, not mail.** The server asks only for `gmail.labels` and reads the inbox label's unread count. The broader Gmail scopes are restricted and would need a paid security assessment (CASA) every year.
- **Calendars give busy times, not events.** Google Calendar is asked only for `calendar.freebusy`; the phone's calendar is read for busy, timed events and reduced to start and end on the device.
- **App Review signs in with a code.** Owners sign in by email link and passkey, which a reviewer cannot do. One account, named by `REVIEW_EMAIL`, signs in with `REVIEW_CODE` instead, straight from the sign-in form.

## 1. The server

Deploy the branch first: the app is only as good as the site it loads. Add these settings (see [DEPLOY.md](DEPLOY.md) for the rest):

| Variable | Value |
| --- | --- |
| `IOS_TEAM_ID` | Your Apple Developer team id, ten characters, from the Membership page of developer.apple.com. |
| `IOS_BUNDLE_ID` | `com.aquarimo.app`, or the bundle id you choose. If you change it, change `PRODUCT_BUNDLE_IDENTIFIER` in `ios/project.yml` too. |
| `APPSTORE_ISSUER_ID`, `APPSTORE_KEY_ID`, `APPSTORE_PRIVATE_KEY` | The In-App Purchase key from step 3. Put the whole `.p8` file's text in `APPSTORE_PRIVATE_KEY`; line breaks may be written as `\n`. |
| `APPSTORE_PRODUCT_ID` | `com.aquarimo.app.mind.monthly`, or the product id you create in step 3. |
| `APPSTORE_ENVIRONMENT` | `Sandbox` while you test with TestFlight; `Production` once the app is live. In production the server asks the sandbox too, for App Review's purchases. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | The Google OAuth client from step 5. |
| `REVIEW_EMAIL`, `REVIEW_CODE` | An address only you use, such as `review@aquarimo.com`, and a long random code of at least twelve characters. |

Then open `https://aquarimo.com/.well-known/apple-app-site-association`. It must answer with JSON naming `TEAMID.com.aquarimo.app` under both `applinks` and `webcredentials`, over HTTPS, without a redirect. Apple's servers fetch it when the app is installed and cache it for a while, so check it before the first install.

Write to `support@aquarimo.com` once to make sure it reaches you: the privacy and support pages name it, and App Review may use it. If you use another address, change it in `site/privacy.html` and `site/support.html`. Read the privacy page through too: it names Railway and Cloudflare as the hosts, which you should confirm.

## 2. Apple Developer

1. Join the Apple Developer Program (99 US dollars a year) as yourself or as a company. A company account shows the company as the seller and needs a D-U-N-S number.
2. Nothing else is needed here: Xcode registers the App ID with HealthKit and Associated Domains the first time it signs the app, from the entitlements file. In-App Purchase is on for every App ID.

## 3. App Store Connect

1. **The app.** In Apps, add a new iOS app named Aquarimo, with the bundle id `com.aquarimo.app` and a SKU of your choice.
2. **The subscription.** Under Monetization, Subscriptions, create a group called Mind and an auto-renewable subscription in it with the product id `com.aquarimo.app.mind.monthly`, one month long. Give it a display name and a description, set its price (the design record leaves the price open), and add a review screenshot of the ME page with "Subscribe in the App Store" on it. The first subscription must be submitted together with the first version of the app: attach it on the version's page under In-App Purchases and Subscriptions.
3. **Notifications.** In the app's App Information, set the App Store Server Notifications URL, version 2, to `https://aquarimo.com/api/appstore/notifications` for both production and sandbox.
4. **The In-App Purchase key** (for the server). Under Users and Access, Integrations, In-App Purchase, generate a key. Note its key id and the issuer id shown above the list, and download the `.p8` file once. These go in `APPSTORE_KEY_ID`, `APPSTORE_ISSUER_ID` and `APPSTORE_PRIVATE_KEY`.
5. **The App Store Connect API key** (for fastlane and the workflow). Under Users and Access, Integrations, App Store Connect API, generate a team key with the App Manager role. Note its key id and issuer id and download its `.p8` file.
6. **A sandbox tester.** Under Users and Access, Sandbox, add a tester, to buy the subscription on your own iPhone without paying.

## 4. The app on your iPhone

You need a Mac with Xcode 16 or later. Health, the calendar and passkeys need a real iPhone; the simulator has neither Health data nor passkeys.

```bash
brew install xcodegen
cd ios
AQUARIMO_TEAM_ID=XXXXXXXXXX xcodegen generate
open Aquarimo.xcodeproj
```

Choose your iPhone and press Run. `Aquarimo.xcodeproj` is generated from `project.yml` and is not kept in git; run `xcodegen generate` again after changing `project.yml` or adding a file.

To point a build at another server, change `AQUARIMO_BASE_URL` and `AQUARIMO_HOST` in `project.yml`. The server there needs its own association file and `BASE_URL`, since passkeys are bound to the host.

While Apple's servers still hold an old association file, passkeys and sign-in links fail in the app. For testing, turn on Associated Domains Development in the iPhone's Settings, under Developer, and add `?mode=developer` to both entries in `ios/Aquarimo/Aquarimo.entitlements` (for example `applinks:$(AQUARIMO_HOST)?mode=developer`); the phone then fetches the file straight from the site. Remove it before you upload a build.

### What to try on the phone before you submit

These are the parts that no test in this repository can reach, because they need Apple's frameworks and a device:

- Sign in by email link: the link in Mail opens the app, not Safari, and the passkey sheet appears in the app.
- Create a passkey in the app, sign out, and sign in with it.
- On the ME page, switch on Steps and Time outdoors. Health's sheet appears. Walk, reopen the tank after five minutes, and open DEV's report (testers only) or watch the growth rate: the steps channel fills. Time in daylight is recorded only by an Apple Watch.
- Switch on Calendar on your iPhone, wish for a notice board (offer "a notice board" on a "?" page once the mind is awake), tap it and choose Your calendar.
- Link Gmail and Google Calendar from the ME page. The system's sign-in sheet opens and closes itself, and the row reads On.
- Play music in Spotify or Apple Music, then open the tank. The tank's sound and the music play together. (The app sets its audio to mix with other apps; WebKit decides the web page's own audio, so confirm this on the phone.)
- Press SHARE, and share to Instagram and to Messages.
- Switch on the notice, feed the fish, and leave the app: a notice arrives when it looks hungry.
- Buy the subscription with the sandbox tester. The ME page says the fish has a mind, paid until a date a few minutes away (sandbox months are minutes long). Delete the app, install it again, sign in, and press Restore a purchase.

## 5. Google: Gmail and Calendar

1. In the Google Cloud console, create a project and enable the Gmail API and the Google Calendar API.
2. Under Google Auth Platform, set up the consent screen: External; app name Aquarimo; support email; the home page `https://aquarimo.com`; the privacy policy `https://aquarimo.com/privacy`; the authorised domain `aquarimo.com`. Add the scopes `https://www.googleapis.com/auth/gmail.labels` and `https://www.googleapis.com/auth/calendar.freebusy`. The console shows each scope's class; check it there, because Google's own documentation is unclear about `gmail.labels`.
3. Under Clients, create a Web application client with two authorised redirect URIs: `https://aquarimo.com/api/links/gmail/callback` and `https://aquarimo.com/api/links/calendar/callback`. Its id and secret go in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
4. Until Google verifies the app, it works for up to 100 test users you list under Audience, behind a warning screen. Submit it for verification when you launch: Google asks for a video of the app asking for each scope and using it, and checks the home page and the privacy page, which already state the Limited Use terms. Sensitive scopes take days to weeks; neither scope here is restricted, so no security assessment is needed.

## 6. Spotify

The redirect URIs are `https://aquarimo.com/api/links/spotify/callback`, as before. Since February 2026 an app in Spotify's Development Mode admits only a handful of hand-added users with Premium. For a public launch, apply for Spotify's extended quota, or leave `SPOTIFY_CLIENT_ID` unset so the ME page shows Spotify as not open yet; Music on your iPhone counts music without Spotify's permission.

## 7. TestFlight

Either from your Mac, with the API key from step 3.5:

```bash
cd ios
bundle install
AQUARIMO_TEAM_ID=XXXXXXXXXX ASC_KEY_ID=... ASC_ISSUER_ID=... ASC_KEY_P8_BASE64="$(base64 -i AuthKey_XXXX.p8)" bundle exec fastlane beta
```

Or from GitHub: add the secrets `AQUARIMO_TEAM_ID`, `ASC_KEY_ID`, `ASC_ISSUER_ID` and `ASC_KEY_P8_BASE64` to the repository, open Actions, choose iOS, Run workflow, and tick "Build, sign and upload to TestFlight". On every push that changes `ios/`, the same workflow compiles the app for the simulator, without signing, so a mistake in the Swift shows there.

The build number rises by one over the latest TestFlight build on each upload. Raise `MARKETING_VERSION` in `project.yml` for each new version you submit.

## 8. The listing and review

1. **Text.** `ios/fastlane/metadata` holds the name, subtitle, description, keywords, URLs, categories and the review notes. Write `review_information/demo_password.txt` (the `REVIEW_CODE`) and the contact files that `ios/fastlane/README.md` lists, which git ignores, then run `bundle exec fastlane metadata`.
2. **Screenshots.** Upload at least the 6.9-inch iPhone size (1320 by 2868) in App Store Connect: the tank with a grown fish, a wish being offered, the ME page's linked sources, and the share sheet.
3. **Age rating.** Answer the questionnaire for 18+, the audience the design record sets. The fish's replies are written by Claude; answer the questions about generated content accordingly. The app has no chat between users and no unrestricted web browsing: every address other than the site's opens in Safari.
4. **App Privacy.** Answer as follows. Every type is linked to the owner, used for App Functionality only, and not used for tracking.
   - Contact Info: Email Address (signing in).
   - Health and Fitness: Fitness (the day's steps and time in daylight, saved in the tank as the fish's enrichment).
   - Location: Coarse Location (the weather link keeps a place rounded to a tenth of a degree).
   - Purchases: Purchase History (the subscription's status).
   - User Content: Other User Content (what owners offer and write to the fish, sent to Claude and kept in the tank).
   - Not collected: Gmail's unread count and the calendars' busy times are shown in the tank and kept only in memory for two minutes, which Apple's definition counts as not collected.
5. **Submit.** `bundle exec fastlane submit` submits the latest TestFlight build with the listing, or press Submit for Review in App Store Connect. Attach the subscription to the version first (step 3.2).

### What App Review checks here

- **Minimum functionality (4.2).** An app that only wraps a website is refused. This one adds Health, the calendar, notifications, the share sheet and in-app purchase, which the review notes point to.
- **HealthKit (5.1.3 and 2.5.1).** Health data may serve only the app's function and never advertising; the purpose string and the privacy page say what is read. A HealthKit app must disclose the integration in its marketing text, as `description.txt` does.
- **Account deletion (5.1.1(v)).** The ME page deletes the account in the app, and takes back Google's permissions.
- **Sign in with Apple (4.8).** It is not required: the app signs in with its own email link and passkey, and with no other company's account.
- **Demo account (2.1).** The review notes give the address and say where the code goes.

## Where the code is

| Part | Files |
| --- | --- |
| The app | `ios/project.yml`, `ios/Aquarimo/` |
| Listing and upload | `ios/fastlane/`, `.github/workflows/ios.yml` |
| The bridge, on the page | `src/site/native.ts` |
| Signals into the tank | `src/site/signals.ts`, `src/world/feeds.ts` |
| Notice board and letterbox | `src/smart/board.ts`, `src/smart/letterbox.ts`, `src/smart/linked.ts` |
| Linking and reading services | `server/oauth.ts`, `server/app.ts` (linked services) |
| The App Store on the server | `server/appstore.ts` |
| Privacy and support pages | `site/privacy.html`, `site/support.html` |
