# SapiTank

SapiTank is a working title for a pet fish that lives in a 1-bit pixel tank, grows from an egg into a behemoth, and forms habits around its owner. The design record in [docs/DESIGN.md](docs/DESIGN.md) sets out the whole idea and every decision made so far.

This repository holds the first prototype, which is step 1 of the build order: the fish's body and its world, running in the browser, with no Claude yet. Everything you see is drawn by code; the project loads no image files.

## Running it

You need Node 20 or later.

```bash
npm install
```

```bash
npm run dev
```

Vite prints a local address and a network address. Open the network address on a phone on the same Wi-Fi to try the tank in portrait.

```bash
npm test
```

```bash
npm run build
```

The build writes a static site to `dist/` with relative paths, so any static host can serve it.

```bash
npm run build:single
```

This writes the whole tank as one self-contained file, `dist/single/index.html`, which runs inside sandboxed viewers. Where a browser refuses local storage, the tank still runs but forgets itself when the page closes.

## What you can do

- **Feed.** Press FEED, then tap the water where the food should fall. Each tap drops a pinch, so you can overfeed, and uneaten food rots into ammonia.
- **Clean.** Change 30 per cent of the water, vacuum the gravel, wipe algae off the glass, or trim overgrown plants.
- **Play.** Bubble Tap: pop rising bubbles before they reach the surface. Your fish plays too, and a playful fish steals bubbles from you. Taught games appear in the list as locked until the mind layer exists.
- **Shop.** Spend pearls, which you earn only through care and play, on plants, rocks, snails, medicine and bigger tanks.
- **Kit.** Read the water test: ammonia, nitrite, nitrate, algae and debris.
- **Tap the glass.** A shy or unbonded fish startles; a bonded fish comes to look. Repeated tapping stresses it.
- **Hold and drag in the water.** A bonded, bold fish follows your finger.

The DEV button at the top right speeds time up (1, 60, 600, 3600 or 21600 times), hatches the egg, adds growth, turns on automatic care or full enrichment, fouls the water, kills the fish, and starts a new tank. It also shows the numbers the owner never sees: nutrition, stress, bond, traits, and the behaviour the fish is performing with its current scores.

## The developer report

DEV opens a report in nine sections, which you step through with the arrows at its top:

| Section | What it tells you |
| --- | --- |
| Summary | The fish's stage and day, how fast it grows and what holds it back most, everything the other sections mark as a problem (worst first), what changed since the last report you copied, and the conditions of the test: time speed, how much of your time together was sped up, DEV actions, overrides, and how long you watched with no panel open. |
| Growth | The growth rate broken into nutrition, health, enrichment and space, the gain from fixing each, the pace measured over the last day, days to the next stage and to the behemoth, each enrichment channel, and the mind's stage. |
| Care | Meals dropped, eaten, overeaten and rotted over the last day, the feeding hours the fish has learned, regularity, hunger, the last water change, vacuum and wipe, bond, pearls, and the recent care actions. |
| Health | Health and the direction it is moving, each drain and how fast it acts, what blocks healing, stress and its causes, and each illness with its cause. |
| Water | Each reading with its daily trend and harm level, the nitrogen made and removed in a day, how long until nitrate does harm, the filter's headroom, plants, snails, and charts of three days of hourly readings and of the daily peaks. |
| Behaviour | What the fish is doing, the decision that started it and what it was weighed against, its drives, and over the last ten minutes: time shares, switches, bout lengths, variety, repeated sequences against the rate chance alone would give, cycles repeated back to back, transitions, where it swam, a timeline of what it did, bursts, glass bumps, full circles, stalls, its posture while still, rest at night, and its reactions to taps and food. A plain verdict says whether it shows signs of looping or mechanical movement. |
| Forecast | On request, three copies of the tank run thirty days ahead: left alone, fed with the water never changed, and fed with 30% of the water changed weekly. Each says when the fish would reach each stage, when it would die and of what, and when the first warning would appear. The real tank is not touched. |
| Events | Turning points (stages, illness, death and warnings) with the readings at each, then the tank's recent events by the tank clock. |
| Flags | The moments you flagged, with your notes and tags. |

When something looks wrong or wonderful, press FLAG (on the screen, or in the report). The tank pauses, and the flag keeps what the fish was doing, the decision behind it, where it swam over the last twenty seconds, its drives, the water, and any problem the report showed at that moment. You can type a note or tap one word: BUG, ODD, DULL, LOVELY, CONFUSING, UNFAIR or LAGGY. The DEV panel can hide the FLAG button.

EXPORT THE REPORT AS TEXT opens the report ready to copy. SHORT fits a chat message and leads with what needs attention and your flags. FULL adds every section, the flag details, the last thirty days of daily records, every death and a compact behaviour log. SAVE FILE is the whole tank as data, so a problem can be replayed exactly. Each copied report gets a number, and the next one says what changed since. Every report names its build, the device and screen, the frame rate and slow frames, and how much of the session ran at each time speed, so a reader knows how the numbers were made.

On a computer, F flags a moment, R opens the report, E exports it, and the arrow keys change section.

## How it is built

| Folder | What it holds |
| --- | --- |
| `src/world` | The simulation: nitrogen cycle, digestion, growth, stress, illness, plants, snails, pearls, life and death. It is deterministic and free of the DOM, so a server can run it later. |
| `src/creature` | The fish: a 40-joint spine with burst-and-glide swimming (`body.ts`), behaviour scoring with habituation (`brain.ts`), and per-pixel shading in body space (`fishRender.ts`). |
| `src/tank` | The scene around the fish: gravel, light, plants, rocks, snails, bubbles, the surface and algae. |
| `src/render` | The 1-bit raster with ordered dithering, the two-colour palettes, and the pixel font and icons. |
| `src/games` | Mini-games behind one interface, so taught games can join Bubble Tap later. |
| `src/ui` | The controls, panels and messages, and the sheet for notes and copying. |
| `src/dev` | The developer report, flags, the build stamp and the thirty-day forecast. |
| `tests` | Checks that growth timing matches the design record, that neglect does harm, that the world is deterministic, and that the report reads the tank correctly. |
| `scripts` | Calibration runs that print how the world behaves over weeks of simulated care. |

The tests confirm the numbers in the design record: a fish that is fed and kept in clean water reaches the behemoth in about 42 days, and one with full enrichment in about 24.

The world saves to the browser's local storage every five seconds and when the page closes. On the next visit it simulates the time that passed, up to 30 days, and reports what happened.

## What comes next

Step 2 moves the world onto a server with accounts. Step 3 adds the mind: Claude waking on events, setting mood and interests through the `MindHints` hook in `brain.ts`, and writing message bottles under the privacy layers the design record describes.
