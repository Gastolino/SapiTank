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

## How it is built

| Folder | What it holds |
| --- | --- |
| `src/world` | The simulation: nitrogen cycle, digestion, growth, stress, illness, plants, snails, pearls, life and death. It is deterministic and free of the DOM, so a server can run it later. |
| `src/creature` | The fish: a 40-joint spine with burst-and-glide swimming (`body.ts`), behaviour scoring with habituation (`brain.ts`), and per-pixel shading in body space (`fishRender.ts`). |
| `src/tank` | The scene around the fish: gravel, light, plants, rocks, snails, bubbles, the surface and algae. |
| `src/render` | The 1-bit raster with ordered dithering, the two-colour palettes, and the pixel font and icons. |
| `src/games` | Mini-games behind one interface, so taught games can join Bubble Tap later. |
| `src/ui` | The controls, panels and messages. |
| `tests` | Checks that growth timing matches the design record, that neglect does harm, and that the world is deterministic. |
| `scripts` | Calibration runs that print how the world behaves over weeks of simulated care. |

The tests confirm the numbers in the design record: a fish that is fed and kept in clean water reaches the behemoth in about 42 days, and one with full enrichment in about 24.

The world saves to the browser's local storage every five seconds and when the page closes. On the next visit it simulates the time that passed, up to 30 days, and reports what happened.

## What comes next

Step 2 moves the world onto a server with accounts. Step 3 adds the mind: Claude waking on events, setting mood and interests through the `MindHints` hook in `brain.ts`, and writing message bottles under the privacy layers the design record describes.
