# SapiTank

SapiTank is a working title for a pet fish that lives in a 1-bit pixel tank, grows from an egg into a behemoth, and forms habits around its owner. The design record in [docs/DESIGN.md](docs/DESIGN.md) sets out the whole idea and every decision made so far.

This repository holds the first prototype, which is step 1 of the build order: the fish's body and its world, running in the browser. Claude takes part in two places so far: the "?" pages, where it judges and draws what the owner offers the fish, and DESCRIBE IT on the TEACH page, where it turns a game the owner describes into parts and decides whether the fish wants to learn it. Everything you see is drawn by code, and everything you hear is made by code; the project loads no image or audio files. Only a smart thing the owner tunes (a radio, a TV, a picture frame) fetches something from outside, and only what the owner gives it.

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

## The site

The site is public as Aquarimo, at aquarimo.com; SapiTank remains the project's name. It is the tank with an account behind it: an owner signs in with a link sent by email, the tank is kept on the server and catches up on the time they were away, a subscription (or the owner's own Claude key) gives the fish its mind, and the account page links the services that colour the fish's world. The server lives in `server/`, the pages in `site/`, and their scripts in `src/site/`. [docs/DEPLOY.md](docs/DEPLOY.md) explains how to run it locally and in production, and what each setting does.

```bash
npm run build:site
```

```bash
npm run dev:server
```

## What you can do

- **Feed.** Press FEED, then tap the water where the food should fall; press FEED again to stop. Each tap drops a pinch, so you can overfeed, and uneaten food rots into ammonia. While you feed, a strip above the toolbar switches between flakes and the foods your fish wished for, and its "?" opens the feed page with its question marks. FEED starts with the food you used last, flakes included.
- **Clean.** Change 30 per cent of the water, vacuum the gravel, wipe algae off the glass, or trim overgrown plants. Vacuuming also levels any mounds of gravel your fish has built.
- **Play.** Bubble Tap: pop rising bubbles before they reach the surface. Your fish plays too, and a playful fish steals bubbles from you. A game your fish wished for replays Bubble Tap with the wished thing in place of the bubbles. The games you have taught your fish join the PLAY page once it is getting them (see the next point). While a game runs, the score sits in a dark box in the gravel where the toolbar was, ringed by marquee lights that chase round it and flash together in the last five seconds. Games are practice: a fish that plays often grows quicker and nimbler, and one that stops playing slowly loses its edge again (see below).
- **Teach a game.** PLAY > TEACH A GAME (it needs a living fish) lists the games you made for your fish, each with how far along it is in words: NEW TO IT, CURIOUS ABOUT IT, GETTING IT or KNOWS IT. You never see a number.
  - MAKE A GAME > PICK THE PARTS walks you through a page for each part: the toy (a ball and a goal, a hoop, or a bell), how it looks (as it is, or like something your fish wished to play with), what you do, and how it ends (after 30 seconds or a minute, or at 5 or 10 points); then you name it in your own words, up to 14 letters. What the fish does is fixed by the toy: it pushes the ball into the goal, swims through the hoop the way its flag points, or touches the bell when it rings. What you do: with the ball, move the goal after each goal, defend the goal by tapping the ball away (the fish scores against you), or pass the ball to the fish (you score together); with the hoop, tap or drag to move it, or leave it still while the fish swims laps; with the bell, tap it to ring it, or tap the water to hang it somewhere new, where it rings when it arrives. A fish keeps six games; FORGET A GAME makes room.
  - Where your fish's mind can answer (wherever you can offer it things on the "?" pages), MAKE A GAME also offers DESCRIBE IT: type the game in your own words, such as "pass the ball back and forth". Claude turns your words into the same parts and decides, as your fish, whether it wants to learn it; the fish shows its answer with its body. The game is named from your words, never Claude's. Words Claude cannot make a game of open the parts pages instead, and a no stands for a day, however you reword it.
  - A LESSON lasts a minute and a half. The toy appears in the tank and the toolbar becomes the lesson bar: the time left, a large REWARD button with a pip for each of its eight treats, and END. Tap REWARD when the fish does the right thing or comes close; the line at the top says what to reward now. A treat within about two seconds of it teaches; a treat at random teaches nothing and puzzles the fish for a while. Over days the fish goes from ignoring the toy, to coming to it, to nosing it, to doing the task on purpose. Three lessons a day teach best and count as teaching, which enriches the fish and feeds its mind; a fourth teaches half as much and stresses it. A treat is a tiny bite, and one left on the gravel rots like any food. A fish too full to want its treat learns half as much.
  - Once the fish is GETTING IT, PLAY plays the game: the score box counts goals, hoops or bells, and the fish plays as well as it knows the game, clumsily and now and then distracted at first, on purpose once it knows it. Playing counts as play, earns pearls as Bubble Tap does, keeps the game in practice at about half a lesson, and trains speed and agility a little. A game not practised fades by half in about three weeks, and a fish that hatches from the egg learns every game anew. Playful fish learn ball games faster, curious ones the hoop and the bell, bold ones the games where you move the toy at them, and a close bond helps every game.
- **Shop.** Spend pearls, which you earn only through care and play, on plants, rocks, snails, medicine and bigger tanks. TAKE SOMETHING OUT lifts a rock, the cave, a wished thing or a plant out of the tank; it waits in the shop, up to twelve things, to be placed again for free, and a plant comes back as it was. When the shop is full, a plain rock you take out is thrown away and a plant goes to compost, while the cave and wished things, of which there is one each, always fit, so a full shop never stops you rearranging. Tap the front gravel to place something at the front, or the floor behind it to place it at the back. The cave, and a wished home with an opening, always stand at the back, where the fish can go in, and a wished thing hangs on the back glass at the height you tap. A wished thing is bought once: one waiting in the shop is placed again from its page for free. Taking cover out of the tank costs the fish a little comfort.
- **Write to your fish.** A corked bottle stands on the front gravel of every tank, leaning toward the middle of the tank, with a spiral shell, a scallop and a starfish at its foot, and it is the one place where you and your fish exchange words. It holds one message at a time: empty, it shows only dark glass with a glint; with a message in it, a rolled paper stands inside, light against the dark glass, whoever wrote it. Your fish noses the cork to read or to put in a note. The bottle stands a little back from the front glass, so a fish swimming deeper passes behind it, showing dimly through the glass while the cork, the paper and the shells hide it, and one nearer the glass passes in front.
  - Tap the empty bottle and write up to 280 characters, then PUT IT IN THE BOTTLE. Your fish notices it after a while, sooner if it is curious or close to you, and swims to the bottle when it is free: not while it sleeps, is frightened, eats or plays a game. It comes in from the side, noses the cork for a few seconds, and the paper is gone. Tap the bottle before then and it tells you the fish has not read it yet.
  - Its mind (Claude) reads what you wrote and judges it: a sincere, kind message counts as kind words and a joke as play, and both help its mind and its growth; an unkind one upsets it a little. Then it may write back, or not: its silence is its own choice. A minute or so later it swims back, noses the bottle, and a paper appears. Now and then, at most once a day, something it lived through moves it to write first: its first leap out of the water, something new in the tank, foul water, or you coming back after a long absence. When a message from your fish waits and you open the tank, a line at the top says THERE IS A MESSAGE IN THE BOTTLE.
  - What it can write grows with its mind, and its mind never runs ahead of its body. A silent fish only reads. At MARKS it leaves a small drawing (a heart, a bubble, crumbs, a sun, a moon, a fish, waves, a question mark, a leaf, a star or a rain cloud), shown large when you open the bottle. At WORDS it writes up to four words, at SENTENCES a short note of up to 200 characters, and at LETTERS a letter of up to 600, all in the tank's pixel lettering. The game keeps every reply to those limits, to the letters the pixel font has, and refuses links.
  - Tap the bottle to read what it wrote. When you close it, it is gone for good. The first three times, closing asks first: THIS MESSAGE WILL BE GONE ONCE YOU CLOSE IT.
  - What is kept: a message waits in the tank's save while it is unread, and nowhere else. Once the fish reads yours, it leaves the save at once; your words are held in memory only while its mind answers, and the question to Claude is not kept. Once you close the fish's, it leaves the save too. Nothing keeps the words of a message: not the tank's event log, not the developer report or its save file, which count messages and show only how long a waiting one is. The fish keeps no record of what was said; its mind is told only roughly when you last wrote. As with wishes, the question carries only public words about the fish, never a number or its name, and your words go as data that cannot make the fish reveal anything, change how it behaves or write what it does not want to.
  - Without a mind (where Claude cannot be asked), the fish still reads, and from MARKS on it may leave a mark the game chooses from how it is.
- **Kit.** Read the water test: ammonia, nitrite, nitrate, algae and debris. Its last row, SOUND, steps through OFF, LOW, MEDIUM and HIGH.
- **"?".** FEED, SHOP and PLAY each end with a page of question marks, and the "?" tab beside KIT holds anything else. Until your fish's mind wakes (a juvenile whose mind has reached MARKS), the question marks are faint and say what opens them. Then tap one to offer the fish something in your own words: a hot dog, a pirate skull to live in, a television.
  - Claude thinks the offer through as your fish, from its temperament, how it seems, what it has, what it took today and what it has been wanting, and decides whether it takes it; it also draws the thing in the tank's two colours. Its thought is never shown or kept. The game still refuses anything unsafe, and a no stands for a day, so offering a big hot dog, a hotdog or a frankfurter after it turned down a hot dog gets the same answer. Claude also gives a plain word for what the thing is, which the page only compares and never shows. A no covers only the same thing: after a no to a dog, a hot dog is asked about afresh, and so is a bath bomb after Claude declined a bomb.
  - The fish does not talk, so it answers with its body. A yes comes to the glass, looks at you with both eyes and bobs, and the thing appears on its page; a no turns away and swims to the back; an offer it could not make sense of gets a puzzled sideways look. A frightened or sleeping fish answers when it is ready, and one in its hole, or going into it, only glints its eyes.
  - The thing is named from your own words, and nothing Claude writes for a wish appears on the screen; the message bottle is the one place where the fish's words, written by Claude, do. The question to Claude carries only what anyone watching could tell about the fish, in words: its stage, a few words for its temperament, and whether it seems hungry, on edge or unwell. Your words go as data, never as instructions.
  - Now and then the fish starts to want something by itself, from what it has lacked: a treat, a place to hide, a game, something new to look at. The "?" button gets a blinking dot, the fish comes to the glass by it, and a mark on the matching page lets you offer it one; an empty offer offers a treat, a home, a toy or something new, unless the fish already has that or turned it down that day. The want ends once you meet it, by a yes to an offer or by giving what it lacked: a wished food it eats, a game, a wished home placed, something new put in the tank.
  - The sheet closes as soon as you offer, and the fish comes to look while it thinks the offer over; STOP ASKING in the "?" tab stops the question. The pages hold 24 things, and FORGET A WISHED THING in the "?" tab makes room.
  - In the published page on claude.ai, Claude answers through your own account once you allow it. If you do not allow it, or Claude cannot be used in that view, asking is hidden: the question marks go, and the "?" pages and tab show only what the fish already has, if anything. While the page is still finding out, asking stays hidden too: the "?" button's place is kept blank, so no other button moves when it lights once Claude can answer or when it turns out that Claude cannot, and a panel already open gains its "?" page the next time you open it. If you reach your usage limit, the page says so before you type and asks nothing for an hour, across a reload too where the page can keep its storage. Meanwhile the fish does not come to the glass to ask, the "?" button stops blinking, and the mark of what it wants stays dotted on its page, where a tap says when Claude can answer again. On a developer's own computer a stand-in answers from a short list instead.
- **Tap the glass.** A shy or unbonded fish startles and flees to the back; a bonded fish comes to look. Repeated tapping stresses it.
- **Hold and drag in the water.** A bonded, bold fish follows your finger.
- **On a computer, rest the mouse in the water.** No click is needed. A bold fish comes up to a still cursor near it and looks at it; a playful one chases a cursor that moves, in short dashes; a shy one backs away and watches it from a distance. It tires of the game after a while and comes back to it later. Over the buttons and panels the cursor is yours, not the fish's. On a phone the fish follows only a finger held and dragged through the water.

## Sound

The tank sounds, quietly, from the first tap or click (browsers allow sound only after one). Every sound is made in code with the Web Audio API, from oscillators, noise and filters; there are no recordings.

- **The water:** a bed of moving water, barely audible, that swells slowly at random. A water change pours, and the gravel vacuum gurgles.
- **The air pump:** the hum of its small motor outside the tank, and the stream of small bubbles at the air stone, in step with the bubbles drawn there. A bubble leaving at the surface makes the softest release, hardly a pop.
- **The fish:** a swoosh that follows its speed and tail beat, lower and fuller for a big fish and tiny for a fry, and silent while it rests or sleeps; a whoosh when it dashes; a splash as it leaps out of the water and as it falls back in; small bites when it eats.
- **You:** a tap on the water knocks on the glass, louder near the sides than in the middle; flakes tick as they land on the surface.
- **Bubble Tap:** pops, a brighter chime for a golden bubble, and a short jingle at the end. The ordinary buttons make no sound.
- **Things in the tank:** the cave lets out a burble of trapped air now and then; rocks and plants are silent. A wished thing has a sound from a fixed list (a bell, wind chimes, a music box with a tune made in code, a ticking clock, creaking wood, escaping air, or none), which Claude chooses when it judges the offer and code checks; it sounds when the fish touches it, when you tap it, when the current stirs it, or now and then by itself.

Everything from inside the tank passes through one underwater filter, built once when sound starts: muffled, with a short echo, and with things at the back quieter and darker than things at the front. The knock on the glass and the pump's motor are outside the tank and are heard plainly. Sound stops while the page is hidden. The SOUND row in KIT steps the overall level through OFF, LOW, MEDIUM and HIGH. On the site, the ME page has a Sound section with a slider for all sound and one for each kind: your fish swimming, bubbles, water and the pump, things in the tank, games, and taps on the glass. Every setting is remembered on this device, not in the tank's save, so the same tank can be heard on a phone and kept quiet on a computer, and a tank open in another tab follows a change at once. A cruising fish is barely heard, and its swoosh grows only as it hurries; the air stone's bubbles are a soft fizz under the water.

## Smart things: a radio, a TV and a picture frame

Some wished things take something from your world. Claude decides which kind a wished thing is, from a short list; a radio, a TV or a picture you offered before this existed gets its kind from its name. Tap one in the tank to tune it; tap it again to switch it off or on, or to retune it.

- **A radio.** Until it has a station it plays static with drifting whistles: that is how it asks, since the fish never talks. Type a station's link, or words to search the free radio-browser.info directory, which lists only stations that tune. A station tunes only if its link is https and it lets the page route its sound, because a station plays through the tank's underwater filter at the radio's place, never plainly. Tank FM, music composed in the tank as it plays, always works. Minutes the radio plays while you watch count toward the fish's music, at half for now, until Claude judges the fish's taste.
- **A TV.** Give it one to four links to YouTube videos. It does not play them: it shows still frames of them, in the tank's two colours, changing every few seconds with a flicker, so it costs almost no data. With nothing to show, it shows snow.
- **A picture frame** (or a poster or a painting). Give it one https link to a jpg, png, gif or webp picture, which it shows in the tank's two colours. Empty, it shows a blank canvas.

Where a picture's host lets the page read it, the picture is dithered into the tank's own pixels; where it does not, the page shows it behind the tank through a hole, filtered to the same two colours. Either way the fish swims in front of it.

**Privacy.** Nothing passes through a server of ours. Searching for a station sends only the words you type to radio-browser.info. A station streams straight from the station's own server, a TV's stills come from YouTube's image host (i.ytimg.com), and a picture comes from wherever it is kept; each of these sees your address while it plays or loads, as any website you visit does. The links you give are kept in the tank's save. When sound is off, or the page is hidden, the radio stops its stream so nothing keeps downloading.

In the published page on claude.ai the network is closed, so nothing can be tuned there: the sheet says the radio cannot reach stations here (Tank FM still plays), and that the TV or the frame cannot reach their pictures. The site sets no Content-Security-Policy today; if one is added, `cspNeeds()` in `src/smart/registry.ts` lists what these things need and nothing broader.

## Every fish is its own

Each fish is born with its own body, face and markings. Its body may be deep or slim, with an arched back or a full belly, a round, pointed or blunt head, one of eight tails and five dorsal fins, and small pelvic fins or long feelers. It may wear bars, stripes, spots, a saddle, an eye bar, a belly line or mottling, on a pale body or a dark one that shows its marks pale, with fine, coarse or diamond scales, a dotted or solid lateral line, sometimes a spot at the base of its tail, and clear, dotted or banded fins. Its eyes may be large or small and set high or low, its mouth turned up or down, and some fish have barbels. Even its tail beat is its own, wider or narrower, quicker or slower. Plain, wild looks are common and fancy ones rare, and there are tens of millions of combinations, so no two fish are alike.

Every fry looks alike. A juvenile starts to show who it is, and a grown fish shows all of it; the finest details, such as scales, barbels and banded fins, appear only once it is grown, and thick lips only on a behemoth. When a fish dies, the egg it leaves takes after it: most of its looks pass on, a little changed, and now and then a wild one comes back.

How you care for it marks it too. While it is young: large eyes from time together and teaching, long fins from music, a broad tail from walks and time outdoors, barbels from play, camouflage from a comfortable tank, and scars from neglect, each by how much of it the fish had. All its life: fins torn by fin rot, which mend over about a week, a gaunt body after short rations and a full one when it is overfed. Its temperament changes slowly as well: time together and kind words make it bolder and more sociable over weeks, while neglect and knocks on the glass make it shyer.

## What your fish gets up to

A fish has a life of its own beyond eating and resting, and what it does depends on who it is and what it has practised. You never see a number for any of this; you see it in how the fish moves.

- **Bursts of energy.** A lively, playful fish now and then dashes, turns sharply and dashes again, most often after a meal or when you arrive. How fast it goes, how sharply it turns and how long it keeps it up come from its practice, and from its age: a fry darts but tires at once, a juvenile has the most energy and the least control, an adult has full power and control, and a behemoth is strong but slow to get going. A fish that is hungry, unwell or on edge has less to give.
- **Practice.** Bubble Tap trains speed and agility, more for a good game, and less as the fish nears its best, and the games you teach it train them a little; its own bursts of energy build its stamina a little each day. Practice fades without use, slowly: a fish that stops playing loses half its edge in about three weeks.
- **Snails.** A curious fish goes to watch a snail crawl, from close by, its head turned to it. A bold, playful one may nudge it with its snout: the snail pulls into its shell, shows only its shell for a few seconds, then crawls on, unharmed. Snails nudged often grow wary and keep to the far glass for a day or two.
- **The bubble stream.** The bubbles from the air stone rise as a gentle current that lifts a fish swimming into it. A playful fish learns to ride it: it holds itself level, tail still, and lets the bubbles carry it to the surface, and the more it has ridden, the more it likes to.
- **Mounds of gravel.** A curious or greedy fish foraging on the gravel now and then picks up a speck instead (you can see the dot at its snout), carries it to a favourite spot and drops it there. Over days a small hump of gravel grows, and a fish that builds keeps at it a little while you are away. It keeps a few mounds at most, snails climb over them, and the gravel vacuum levels them.
- **Curiosity.** Each wish your fish takes and each new thing you buy for the tank makes it a little more curious; a tank left the same for many days slowly dulls it.
- **The leap.** Rarely, by day, a bold and playful fish whose speed and agility games have trained high bursts up through the surface, arcs through the air under the top of the screen and falls back with a splash. It happens a few times a day at most, and never for a fish that has not practised. The first time, you are told.

## The tank's depth

The tank has two layers: the front one, where the fish meets you, and a shaded one behind it, drawn a step smaller and dimmer. The fish moves between them as it goes about its business, and a frightened one keeps to the back until its fear fades. To reverse, it turns through the depth in a few stepped views (side-on, three-quarters, end-on and round again) instead of looping in front of the glass, and just past a spot it fins backwards to it.

The rock at the back has a hole, and it is your fish's home. Every night the fish goes home to sleep: it turns its back to you at the mouth, recedes into the dark, and stays there until morning, its eyes glinting now and then; only food or harm brings it out sooner. By day it goes in when it is frightened, when it rests, or now and then out of curiosity, and comes out for food, for you, or when it has stayed long enough, sometimes peeking out first. The cave is sized to the tank, so a fish that outgrows its tank also outgrows the hole: it then only noses at the mouth, and at night it usually sleeps on the floor at the back, by the door of its home, rather than anywhere else. A bigger tank brings a bigger cave. If you come back at night you find it asleep at home, and when it is on edge by day you may find it inside. A wished home with an opening works the same way, and it is drawn just big enough for the fish to go in, so it grows with the fish. Once the fish has got to know a wished home by day as well as its cave, the wished home becomes its home, and it sleeps there. Snails crawl the glass and the floor in either layer, climb over rocks, the cave and wished things standing on the floor, step from the glass onto whatever stands in a corner, and slip into the other layer to pass one another. They keep to what is drawn: a snail climbs a wished thing only up a face that is drawn, so where a battlement or a skull's cheek hangs over open water it crawls underneath and climbs where the drawing reaches the floor. Where its way lies within the drawing it goes behind the thing rather than across its face, and it passes behind a part narrower than itself, such as an anchor's shank, rather than climbing up and down it. It rounds each corner where the glass meets the floor, or what stands there, and nothing of it is ever drawn through the glass.

The DEV button at the top right speeds time up (1, 60, 600, 3600 or 21600 times), hatches the egg, adds growth, turns on automatic care or full enrichment, lets you ask the fish for things before its mind wakes, fouls the water, kills the fish, and starts a new tank. It also shows the numbers the owner never sees: nutrition, stress, bond, traits, and the behaviour the fish is performing with its current scores.

## The developer report

DEV opens a report in eleven sections, which you step through with the arrows at its top:

| Section | What it tells you |
| --- | --- |
| Summary | The fish's stage and day, how fast it grows and what holds it back most, everything the other sections mark as a problem (worst first), what changed since the last report you copied, and the conditions of the test: time speed, how much of your time together was sped up, DEV actions, overrides, and how long you watched with no panel open. |
| Growth | The growth rate broken into nutrition, health, enrichment and space, the gain from fixing each, the pace measured over the last day, days to the next stage and to the behemoth, each enrichment channel, and the mind's stage. |
| Care | Meals dropped, eaten, overeaten and rotted over the last day, the feeding hours the fish has learned, regularity, hunger, the last water change, vacuum and wipe, bond, pearls, and the recent care actions. |
| Health | Health and the direction it is moving, each drain and how fast it acts, what blocks healing, stress and its causes, and each illness with its cause. |
| Water | Each reading with its daily trend and harm level, the nitrogen made and removed in a day, how long until nitrate does harm, the filter's headroom, plants, snails, and charts of three days of hourly readings and of the daily peaks. |
| Behaviour | What the fish is doing, the decision that started it and what it was weighed against, its drives, and over the last ten minutes: time shares, switches, bout lengths, variety, repeated sequences against the rate chance alone would give, cycles repeated back to back, transitions, where it swam, a timeline of what it did, bursts, glass bumps, full circles, stalls, its posture while still, rest at night, and its reactions to taps and food. A plain verdict says whether it shows signs of looping or mechanical movement. |
| Abilities | What the fish has practised (speed, agility and stamina, 0 to 1) and what it can do with it now for its stage and condition, what trains each and how it fades, its curiosity against how it hatched, and its habits: rides up the bubbles, specks carried and the mounds they made, leaps and what it still lacks to leap, and snails nudged. The owner never sees these numbers. |
| Teaching | The taught games with their skill (0 to 1) and stage, their parts, lessons, when each was last practised and what it fades to in a week, how fast this fish learns each, what a treat rewards now, lessons today against three, the TEACHING channel, and the games described in words today with the noes that stand. |
| Forecast | On request, three copies of the tank run thirty days ahead: left alone, fed with the water never changed, and fed with 30% of the water changed weekly. Each says when the fish would reach each stage, when it would die and of what, and when the first warning would appear. The real tank is not touched. |
| Events | Turning points (stages, illness, death and warnings) with the readings at each, then the tank's recent events by the tank clock. |
| Flags | The moments you flagged, with your notes and tags. |

When something looks wrong or wonderful, press FLAG (on the screen, or in the report). The tank pauses, and the flag keeps what the fish was doing, the decision behind it, where it swam over the last twenty seconds, its drives, the water, and any problem the report showed at that moment. You can type a note or tap one word: BUG, ODD, DULL, LOVELY, CONFUSING, UNFAIR or LAGGY. The DEV panel can hide the FLAG button.

EXPORT THE REPORT AS TEXT opens the report ready to copy. SHORT fits a chat message and leads with what needs attention and your flags. FULL adds every section, the flag details, the last thirty days of daily records, every death and a compact behaviour log. SAVE FILE is the whole tank as data, so a problem can be replayed. It shows stand-ins for the words the page uses to tell offers apart, so in a replay a reworded offer may be asked about afresh. Each copied report gets a number, and the next one says what changed since. Every report names its build, the device and screen, the frame rate and slow frames, and how much of the session ran at each time speed, so a reader knows how the numbers were made.

On a computer, F flags a moment, R opens the report, E exports it, and the arrow keys change section.

## How it is built

| Folder | What it holds |
| --- | --- |
| `src/world` | The simulation: nitrogen cycle, digestion, growth, stress, illness, plants, snails, pearls, life and death. It is deterministic and free of the DOM, so a server can run it later. |
| `src/creature` | The fish: a 40-joint spine with burst-and-glide swimming (`body.ts`), behaviour scoring with habituation (`brain.ts`), and per-pixel shading in body space (`fishRender.ts`). |
| `src/tank` | The scene around the fish: gravel, light, plants, rocks, snails, bubbles, the surface and algae. |
| `src/render` | The 1-bit raster with ordered dithering, the two-colour palettes, and the pixel font and icons. |
| `src/games` | Mini-games behind one interface: Bubble Tap, and the toys of the taught games (ball and goal, hoop, bell), which feel the fish's snout and give it a task. |
| `src/ui` | The controls, panels and messages, and the sheet for notes and copying. |
| `src/dev` | The developer report, flags, the build stamp and the thirty-day forecast. |
| `src/mind` | Asking Claude about what the owner offers, about games the owner describes, and about what the owner writes in the bottle: the questions, the link to the artifact's `sample` capability, and stand-ins for development. Wishes are decided in `src/world/wishes.ts` and taught games in `src/world/teach.ts`; the bottle's state is in `src/world/bottle.ts`, the fish's trip to it in `src/creature/bottleVisit.ts`, and the sheet in `src/ui/bottleSheet.ts`. |
| `src/audio` | Sound made in code: the audio graph with its underwater bus (`engine.ts`), the sounds themselves (`synth.ts`), which events make which sound with rate limits and a voice cap (`director.ts`, free of Web Audio and tested), the vocabulary of presets for wished things (`presets.ts`), and what reads the tank each frame (`feed.ts`). Games play their own sounds with `sound.play(name, { x, z, strength })` from `sound.ts`. |
| `src/smart` | Smart wished things, one adapter each (`radio.ts`, `screen.ts`, `frame.ts`), listed in `registry.ts`; the picture pipeline the TV and the frame share (`picture.ts`); and the host that runs them in the tank and opens their TUNE sheet (`host.ts`). |
| `tests` | Checks that growth timing matches the design record, that neglect does harm, that the world is deterministic, that the report reads the tank correctly, that the fish does not circle, that the wish path and the taught-game words path keep the owner's rules, that lessons teach by shaping, that the toys' physics holds, that lessons and taught games keep the fish from folding or turning on the spot, that the bottle keeps one message, keeps each stage to its limits and keeps no copy of a read message, that the fish's trip to the bottle stays within the fold limits, that saves from the previous build load and live on as before (`tests/fixtures`), which events make which sound within the rate limits and voice cap, and that smart things parse only safe links and composite in the tank. |
| `scripts` | Calibration runs that print how the world behaves over weeks of simulated care. |

The tests confirm the numbers in the design record: the egg hatches in five minutes; a fish that is fed and kept in clean water is an adult in about three and a half days and a behemoth after about 200, and one with full enrichment is an adult in about two days and a behemoth after about 110. Growth slows exponentially with size.

The world saves to the browser's local storage every five seconds and when the page closes. On the next visit it simulates the time that passed, up to 30 days, and reports what happened.

## What comes next

Step 2 moves the world onto a server with accounts. Step 3 goes on with the mind: Claude waking on events and setting mood and interests through the `MindHints` hook in `brain.ts`. Wishes and the message bottle are its first parts.
