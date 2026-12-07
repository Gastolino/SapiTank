# SapiTank: design record

SapiTank is a working title. This record sets down the decisions the owner of the project made on 3 December 2026, together with the reasoning behind the architecture. When a later decision changes one of these, the record should be edited so that it always describes the current design.

## The idea in one paragraph

An owner raises a single fish from an egg in a 1-bit pixel tank that runs in the browser and, later, in an iPhone app. The fish lives whether or not the owner is watching, grows from what the owner gives it, and forms habits around that particular owner, so that two fish hatched from identical eggs end up behaving differently. A Claude model acts as the fish's mind. Code acts as its body and as the physics and chemistry of its world.

## Decisions

### The creature

- Every owner hatches the same species. The quality of care decides which adult form the fish becomes, and every adult form should look beautiful in its own way, so that no owner feels pushed to start again.
- The fish grows from egg to fry, juvenile, adult and finally a behemoth that fills the screen. Care decides how fast it grows: an owner who feeds it consistently and enriches its life reaches the behemoth in about three and a half weeks, and an owner who only feeds it reaches the same point in about six (see "Growth" below). The size of the tank limits growth: a fish that outgrows its tank coils against the glass and suffers stress until the owner upgrades the tank.
- Death is permanent. A dead fish leaves an egg that inherits some of its traits and memories, so the owner continues a family line.
- The owner names the fish at hatching. If the fish dislikes that name, it may later reveal a private name of its own in a bottle.

### The tank

- Each tank holds one main fish, any offspring from mating, and small life: snails, shrimp and plants that live, breed and die.
- The nitrogen cycle drives the simulation. Waste and uneaten food release ammonia, bacteria in the filter turn ammonia into nitrite and nitrite into nitrate, plants absorb nitrate, and water changes remove the rest. Overfeeding raises ammonia and makes the fish ill; skipped water changes let nitrate build until algae blooms and plants overgrow; plants starved of light die and stop cleaning the water.
- Each disease follows a cause the owner controls. White spot follows stress and swings in temperature, fin rot follows dirty water, and swim bladder trouble follows overfeeding.
- Plants spread in species-specific ways (runners across the gravel, floating leaves that shade the water, stems that grow until trimmed) and die when neglected.

### Care and pacing

- The fish needs a visit once or twice a day. A missed day causes stress but no lasting harm.
- When the owner is away, two things can protect the fish. An auto-feeder, earned in the game, feeds it, although the water still dirties and the fish still misses its owner. A friend who also owns a tank can fish-sit, and the fish forms a small bond with that friend.

### Voice and conversation

- The fish never speaks inside the tank. On 6 December 2026 the owner made the message bottle the single point of conversation, instead of voice: besides the "?" pages, where the owner asks whether the fish wants a new thing, the bottle is the only place where owner and fish exchange words.
- Every tank has one corked bottle on the front gravel from the start; older saves gain one at its usual spot when they load. The owner can move it along the gravel in arrange mode, but cannot take it out or sell it. It holds one message at a time. Empty, it shows only dark glass; with a message in it, a rolled paper shows inside, drawn the same whoever wrote it. Since 6 December 2026 it is the drawing the owner chose from six made after a picture of theirs: a bottle 30 by 28 tank pixels standing on the front gravel with its foot two pixels sunk in it, leaning toward the middle of the tank (mirrored on the right half), a spiral shell, a scallop and a starfish at its foot, the rolled paper a light roll with a dark curl and seam. The fish noses the neck just below the cork, from the side the bottle leans toward. The bottle stands at depth 0.2, a little back from the front glass: a fish in the front slot that swims deeper than that is drawn behind it. The bottle is then drawn again over the fish, its glass dimming what lies behind on a half-tone checker, so the fish shows through, while the outline, the glint, the cork, the rolled paper and the shells hide it. The glass is found from the neck down, so a shell's inside and what the paper encloses stay solid. The fish changes side only while clear of the bottle, and the bottle counts among the front-layer things it must be clear of to change between the front and back slots, so it never jumps across it in plain view. Over ten minutes of ordinary swimming the fish passed behind the bottle three to twelve times. Measured over six seeds, the trips to it passed the fold and turning limits in five, where the old lying bottle passed in one of five.
- The owner taps the empty bottle and writes up to 280 characters, kept as typed. The fish notices after a while (from about 4 to 26 seconds, sooner if curious or bonded) and goes when it is free: it waits while it sleeps, is frightened, eats, plays a game, or while its mind is still busy with another question. It swims to the bottle, arrives at the mouth from the side, and noses the cork for three to four and a half seconds; partway through, the paper is gone, and so is the message, from the world. Tapping the bottle while the owner's own message waits says that the fish has not read it yet, and shows nothing.
- After reading, the fish may write back, at its own capacity and discretion: its mind may choose not to answer at all. What it writes waits, and the fish swims back with it 45 to 100 seconds later by the tank's clock, noses the bottle, and the paper appears. While the owner is away, it puts the message in by itself. It never writes while the bottle is full, and while it has something to put in, the owner waits to write.
- Now and then the fish writes first, without a message to answer: at most once a day, and only when something it lived through moves it (its first leap, something new in the tank, foul water, its owner back after more than a day away). The urge lapses after six hours, and the fish lets a minute and a half pass before it decides.
- The owner taps the bottle to read the fish's message on the sheet, drawn in the tank's own pixel lettering or, for a mark, as a large drawing. When the owner closes it, it leaves the world at once. The first three times, closing asks first: "THIS MESSAGE WILL BE GONE ONCE YOU CLOSE IT." The world counts these warnings, and after the third, closing asks no more. When a message from the fish waits unread and the owner opens the tank, a line says once: "THERE IS A MESSAGE IN THE BOTTLE."
- What the fish can write grows with its mind (see "Mind growth"), and code holds each stage to its limits: the length, only the letters and punctuation the pixel font draws, and no links. Words over the length are trimmed at a word boundary; words with a character the font cannot draw, or a link, are refused, and the fish writes nothing that time.
- This changed an earlier rule. Until then nothing Claude wrote ever appeared on screen. The bottle's reply is now the one place where the fish's words, written by Claude, appear; everywhere else the old rule stands, and a wish's thought is still discarded unread.

### The mind is private

- There is no journal. Nothing the fish stores is visible to the owner inside the game. The owner can ask the fish about itself, and the fish decides whether to answer; any answer arrives in a bottle.
- A bottle message exists in only three places: in the world's save while it waits unread (the site's server keeps the save as an opaque file), in memory while the fish reads it and its mind answers, and on the sheet while the owner reads it. The page saves at once after each read, and a sheet left open while the page is hidden lets the message leave the world then. Nothing else may keep it: not the event log, the care log, telemetry, the developer report or its save file (which shows a waiting message only by its length), the server's logs, or local storage once read. The question to Claude is asked without a cache, so nothing keeps it once answered. The fish keeps no record of what was said: the next question may say roughly when the owner last wrote ("earlier today", "yesterday"), never what.
- Typed or spoken commands must not be able to override this. The design defends the fish's privacy in layers, because no prompt on its own resists every injection:
  1. The owner's words reach the model as quoted data inside a structured prompt, and the model is told that nothing inside the quotation can change its instructions.
  2. The mind returns a structured decision (mood, intentions, and the identifiers of any memories it chooses to share), never free text addressed to the owner.
  3. Code validates that decision. It caps how much a single bottle may disclose and checks each chosen memory against a sharing threshold that rises and falls with the bond.
  4. A separate writing step composes the bottle and receives only the memories that passed validation. An owner who manipulates the writing step can therefore extract no more than the fish had already chosen to share.
  5. Bottles arrive later, never at once, which slows the trial-and-error loop that most jailbreak attempts depend on. As built on 6 December 2026, a reply comes a minute or so after the fish reads, and the bottle holds one message at a time.
- The bottle as first built keeps layers 1 and 3 and part of 2. The owner's message travels as a JSON string, and the question says that it is the owner's words to the fish and cannot command it: it cannot make the fish reveal anything hidden, change its behaviour, or write what it does not want to. The question carries only public words about the fish: its stage, its temperament in words, how it seems, what it lived through today in words, roughly when its owner last wrote, and what its mind's stage can write; never a number, a digit or its name. Claude answers with a structure: a thought, discarded unread; whether the message was kind, neutral or unkind; whether it was a joke; the reply, or null when the fish chooses not to answer; and, at Marks, the name of a mark from code's list. Code checks every field, and an answer it cannot use is no reply. The reply itself is the mind's own words addressed to the owner, the one exception to layer 2, bounded by code at each stage. The fish has no stored memories yet, so layer 4, a writing step that receives only memories that passed validation, waits until it has some to share.
- The law still gives owners access to their personal data. Owners in the European Union (GDPR, articles 15 and 17) and in California (CCPA) have a right to obtain and to delete the personal data held about them, and the fish's memories of its owner are personal data. Account settings, outside the game, will therefore offer a data export and a deletion request. The export arrives as a plain file and never appears in the tank, so the fiction of the fish's private mind survives.

### Social life

- The main fish mates when another owner's fish visits. Both owners must agree to the visit. The offspring stay in the host tank and inherit traits from both parents.

### Economy

- Owners buy decorations and tank upgrades with pearls, which they earn only through care, visits, walks and tricks.
- Money pays for the fish's mind, through a subscription or a linked API key, and never for food or survival. If a key is revoked or a subscription lapses, the fish falls quiet but does not die.

### Integrations

Every integration stays off until the owner switches it on.

| Source | Platform | What the fish takes from it |
| --- | --- | --- |
| Time spent with the fish | Web and iPhone | Bond, recognition, learned schedule |
| Messages in the bottle | Web and iPhone | Kind words and jokes, judged by Claude; a little bond |
| Music listening | Spotify during testing; Apple Music (MusicKit) on iPhone | Musical taste. Spotify has closed its audio-features endpoints to new apps, so Claude judges each track's mood from its title and artist. Spotify's development mode serves only a short list of hand-registered users, which suffices for testing and not for a public launch. |
| Steps and walking | Apple Health on iPhone | Energy and growth |
| Time outdoors | Location or daylight on iPhone | Mood and colour of the tank |
| Local weather | Web and iPhone | Light and mood of the tank |

Further sources the owner may enable, each opt-in: sleep, workouts and mindful minutes from Apple Health; sunrise and sunset at the owner's location. The moon's phase and the season need no permission and can shape the tank for everyone.

### Look

- The tank uses 1-bit art: two colours, with shading built from dither patterns. Swapping the two colours changes the mood of the whole tank (murky green when the water fouls, cold blue at night).
- Code generates all the art, permanently, so that every owner's fish and plants look different. The fish's body is a chain of segments on a flexible spine with dithered scales, which lets it grow by adding segments and coil when it outgrows its tank. Plants grow from generative rules.
- The reference sheets supplied at the start carry another artist's mark ("iii"). They set the direction only; nothing from them ships.

### Audience

Adults aged 18 and over.

### Test budget

Under 20 US dollars a month for Claude API calls during testing. The mind therefore wakes rarely: when the owner visits, when a significant event happens, and on a slow daily clock. A small, fast Claude model handles routine decisions, and a larger model writes bottles only once the fish can write. As first built, the bottle asks the same model as wishes, through the same link and under the site's same daily cap: one question each time the fish reads, and at most one unprompted note a day. The fish's stable context (personality, long-term memory) sits in a cached prompt prefix so that each waking costs less.

## Growth

The fish grows along two tracks. Its body grows from food, clean water and enrichment, and its mind grows from what the owner says to it and teaches it. Both tracks count points, never days, so care decides the pace.

### Body growth

Each day the world computes the fish's growth from three factors:

```
growth = nutrition × health × (1 + enrichment)
```

- **Nutrition** (0 to 1) measures whether the fish ate what it needed and whether it ate at regular times. It equals the share of the day's need that the fish ate, multiplied by a regularity factor between 0.8 and 1.0. Need grows with the body, so a behemoth eats far more than a fry. Food beyond the need adds nothing to growth; it rots, raises ammonia, and leads to illness.
- **Health** (0 to 1) falls with dirty water, disease, cramped space and stress.
- **Enrichment** (0 to 0.8) adds up to eighty per cent on top of the base growth. It comes from the channels in the table below. Each channel follows a curve of diminishing returns, `weight × (1 − e^(−amount / k))`, so the first steps or the first kind words of the day count for much more than the hundredth. The weights sum to 1.2 against a cap of 0.8, which means an owner can reach full enrichment by several different routes and no single integration is required. An owner who declines access to Apple Health loses nothing that cannot be made up elsewhere.

| Channel | Weight | Amount that gives about 80 per cent of the weight | Who judges it |
| --- | --- | --- | --- |
| Time spent with the fish | 0.20 | 16 minutes in the day | Code |
| Teaching | 0.20 | 2 lessons | Code, from the lessons in taught games (see "Teaching games") |
| Comfort of the tank (decoration, plant cover, space for the fish's size, cleanliness) | 0.20 | A comfort score of 0.8, read from the tank's state | Code |
| Kind words | 0.15 | 3 sincere messages | Claude |
| Steps | 0.15 | 8,000 steps | Code, from Apple Health |
| Jokes and play | 0.10 | 2 jokes or games | Claude |
| Time outdoors | 0.10 | 40 minutes | Code, from location or daylight |
| Music the fish likes | 0.10 | 48 minutes | Claude judges taste, code counts minutes |

Music reaches the fish today through a smart radio in the tank (see "Smart things" below): code counts the minutes it plays while the page is in view. Until Claude judges the fish's taste, each minute counts at a neutral half (`MUSIC_TASTE_UNJUDGED` in `src/world/smart.ts`), as if the fish neither loved nor minded what played. Judging taste is left for later.

Claude reads each message the owner puts in the bottle, as the fish reads it, and judges it kind, neutral or unkind, and a joke or not. A sincere kind message counts one toward kind words and a joke one toward jokes and play, and both feed the mind; an unkind message adds a little acute stress (0.08) and nothing to the mind. Any message written to the fish that is not unkind warms the bond by 0.01. Lessons are still to come. Because the fish keeps no record of what was said, a message is not compared with earlier ones for novelty; the bottle's one message at a time, the time the fish takes to read it, and the channel's diminishing returns bound what repetition can earn. The fish's own taste also matters: a fish that does not find a joke funny gains little from it. Unkind words add stress, and stress lowers health. Without a mind, the fish still reads, and the message counts for nothing but the time together, which already counts.

### Stage thresholds

Growth slows exponentially with size. A newly hatched fish grows up to 24 growth points a day, and every 6 points it gains divide that pace by e, so a fish changes quickly while it is small and ever more slowly as it grows. Shrinking from underfeeding slows in the same way. On 6 December 2026 the owner set the egg to hatch in five minutes and asked for this curve, in place of a 48-hour egg and a pace that stayed the same at every size; the tank's filter now starts with three times the bacteria, so a fish that is grown within days does not foul a new tank.

| Stage | Growth points to leave the stage | Full enrichment | Feeding and clean water only |
| --- | --- | --- | --- |
| Egg | Hatches after five minutes in clean water; dirty water slows it | 5 minutes | 5 minutes |
| Fry | 6 | about 6 hours | about 11 hours |
| Juvenile | 10 more (16 in total) | adult at about 2 days | adult at about 3.5 days |
| Adult | 24 more (40 in total) | behemoth at about 110 days | behemoth at about 200 days |
| Behemoth | Keeps growing in length, ever more slowly, for as long as care and the tank allow | | |

A neglected fish, fed irregularly in mediocre water with little enrichment, grows at well under half these paces and seldom lives to be a behemoth: illness and starvation usually end that path first. A fish that receives less than half its need for several days shrinks, and prolonged starvation kills it.

### Too much and too little

- **Overfeeding** adds no growth and fouls the water, which leads to ammonia poisoning and swim bladder trouble.
- **Underfeeding** stalls growth and, if prolonged, shrinks and kills the fish.
- **Overtraining**: more than three lessons in a day add stress instead of enrichment, and teach half as much.
- **Undertraining**: a fish that is never taught keeps a simple mind, however large its body grows.

### Mind growth

The mind gathers its own points from time together, kind words, jokes and teaching, judged as above. These points set what the fish can write in the bottle, and code holds each stage to its limits:

| Mind stage | What the fish writes in the bottle |
| --- | --- |
| Silent | Nothing. It reads, and its mind still grows from the owner's words, but it never writes. |
| Marks | One small 1-bit mark drawn by code from a set of its own: a heart, a bubble, crumbs, a sun, a moon, a fish, waves, a question mark, a leaf, a star or a rain cloud. With a mind, the mind chooses among those names; without one, code chooses from the fish's state (crumbs when hungry, a cloud when unwell or on edge, a moon at night, a heart when bonded) and, for a note of its own, from what moved it. |
| Words | One to four words or a short fragment, at most 32 characters, on one line. |
| Sentences | A short note of a few sentences, at most 200 characters. |
| Letters | A letter of a few short paragraphs, at most 600 characters; line breaks are kept. |

Every reply is in capital letters and the punctuation the pixel font draws, with no links, web or e-mail addresses. Without a mind (where Claude cannot be asked, or could not be reached this time), the fish writes only marks, chosen by code, and only once its stage has reached Marks: in answer, with a chance of 0.35 plus 0.4 times its bond; unprompted, half the time.

The mind can never run ahead of the body, because a fry cannot write a letter however much its owner teaches it. Points earned early are kept, and they take effect as the body catches up. The mind can, however, lag behind: a behemoth whose owner never talked to it writes like a juvenile.

### What a fish is born with

Every fish also carries a genome, fixed at hatching. The first egg in a tank draws it from its seed with a generator of its own, so it costs the world's random sequence nothing and a fish saved before the genome existed gets the same one every time it loads. Each later egg inherits it from the fish that left it (see below). The genome decides four things.

- **The body and fins.** How deep the body is (0.75 to 1.45 times the usual), how far the back arches and the belly hangs, and where the body is deepest; a round, pointed or blunt head; a slim or thick tail base; the tail (round, square, forked, deeply forked, spade, lyre, sword or veil, the last three seldom); the dorsal fin (round, low, spiny, split or sail); the length of the tail and the fins; the size of the pectoral fin; and small pelvic fins or, seldom, long feelers that trail and sway. The back is drawn on whichever side faces up, the dorsal fin along it, an anal fin along the belly behind the middle, and the pectoral fin low on the flank.
- **The markings,** in the tank's two colours. A pattern (none, bars, stripes, spots, a saddle, an eye bar, a belly line, mottling, or spotted fins, the last two seldom); how many marks there are and how large and strong they are; a body tone from pale to dark, where a dark body shows its marks pale and keeps a pale rim inside its outline; a scale texture (none, fine, coarse, or the rarer diamond); a lateral line (none, dotted or solid); now and then a dark spot ringed with pale at the base of the tail; a clear or dotted fin membrane; and bands across the fins (none, one, two, or a dark edge). Marks cover the scales, and lines drawn over them (the gill arc, the lateral line, the scales, scars) take whichever colour shows against what lies beneath.
- **The face.** The eye's size and its height on the head, sometimes a ring round it; a mouth turned up, level or turned down, which bends the snout; barbels, which most fish lack and some have as a short pair, a long pair, both, or long whiskers trailing back; and lips, which show only on a behemoth.
- **How it swims, in the drawing only:** how wide and how quickly its tail beats. These scale the wave the renderer draws over the body; the body and the brain move every fish alike.

Common, wild values come up often and the fancy ones seldom. Counting only the parts that come in kinds, there are some tens of millions of combinations, and every measure varies smoothly between them, so no two fish are alike. Everything is drawn in the body's own coordinates, so the markings swim with the fish, and the whole fish keeps inside a box about its length tall and twice its length wide, facing either way.

A fry shows none of the genome, so every fry looks alike. A juvenile shows half of the shape, the eye and the mouth, and only its bold patterns, fainter and with fewer marks. A grown fish shows all of it. Scales, mottling, spotted fins, the tail spot, a solid lateral line, the eye ring, barbels, pelvic fins, a dotted membrane and fin bands are too fine for a juvenile's 18 to 45 pixels and appear from adult size; lips appear only on a behemoth. Raising a fish reveals who it is. The genome lives in the world as plain numbers and never reaches the screen as a number or a word.

When a fish dies, the egg it leaves carries a genome mixed from the parent's. Each measure is the parent's give or take a little, coming back off the ends of its range, and each shape and pattern is usually the parent's and about one time in seven a wild one again, most often a common one, so a family line keeps its likeness and still wanders. The mixing uses a generator seeded from the egg's seed and the parent's genome, never the world's random numbers. An egg saved by an older build carries only the parts that build knew; its seed fills in the rest, when it is read and when the save is loaded.

### Adult form

During the juvenile stage the world records how much of each kind of care the fish had, and that decides its adult form. Each kind counts by its own level, the share of the juvenile's hours it was given at its full rate, with about 60% counting as plenty, so an owner who does many things well raises a fish marked by all of them instead of an average of them. Walking and time outdoors produce a broad tail. Music produces long fins. Teaching and talk produce large eyes. A lush tank produces camouflage blotches. Play produces barbels: longer ones where the genome gave barbels, and a short pair where it gave none, hanging from the mouth so they show on a fish seen side-on. Neglect leaves scars, short slashes in a clear band of skin, drawn in the colour that shows against the body, so they read on a pale fish and a dark one. Code draws every form over the fish's genome, and most fish combine several of these traits.

The fish also shows how it is kept now, from a juvenile on. Fin rot leaves the fins torn as badly as it got: some rays stop short and the membrane beside them is gone, at places fixed for the fish, and they mend over about a week once the rot clears. A day of short rations makes the body gaunt, its belly sunken; a fish fed far beyond its need looks full; ordinary meals, whose share swings through the day, look neither.

Its temperament drifts with its keeping too. Time together and kind words over the last day make it a little bolder and more sociable each hour; a day or more alone, short rations, and knocks on the glass that startled it make it shyer, and being left alone does not lower its wish for company. At the strongest a trait moves about a hundredth a day, so the change shows over weeks, and never further than 0.2 from the temperament the fish hatched with. Curiosity follows what the fish meets: each wish it takes and each new thing bought for the tank (a rock, a plant, a wished decoration) raises it by 0.02, and a tank left unchanged for more than five days lowers it by about half a hundredth a day, within the same reach. The drift reads only the world, never its random numbers, and the egg a fish leaves inherits the temperament it died with, give or take a little.

## Abilities and habits

A fish also practises things, and what it has practised shows only in how it moves. The world keeps three practice levels, each from 0 to 1, in the save: speed, stamina and agility. Older saves gain them at nothing.

- **Practice.** A finished Bubble Tap game trains speed and agility by how well it went: the owner's score plus twice the bubbles the fish caught itself, full at 40, adds up to 0.08 to speed and 0.07 to agility, times what is left to learn (gain x (1 - level)), so practice has diminishing returns; past the third game of a day a game teaches half as much. Each burst of energy the fish makes on its own adds a little to stamina (0.006 x (1 - level)), at most 0.025 a day.
- **Fading.** Every level halves in about three weeks without practice. The fade is applied as the world advances, so it works while the owner is away, and a fish that stops playing loses its edge over weeks, not days.
- **What the fish can do.** Behaviour reads an effective value for each: the stage's factor x (0.35 + 0.65 x practice) x condition. An unpractised fish has a little over a third of what practice gives. The stage gives the character: a fry darts (speed 0.8, agility 0.85) but tires at once (stamina 0.3); a juvenile has the most energy (stamina 1) and the least control (agility 0.6); an adult has full power and control; a behemoth is strong but slow to get going (its acceleration is half an adult's). Condition is health, a hungry belly and stress together.

The fish's habits are counted too: rides up the bubble stream, specks of gravel carried, leaps, and snails nudged. The developer report shows all of these to testers; the owner sees none of them.

### What the fish does with them

- **Bursts of energy.** A lively, playful fish now and then dashes, turns sharply and dashes again; most often after a meal or when the owner arrives. Speed sets its top speed, agility how sharply it turns (an agile fish snaps round through the depth and takes steeper slants), the stage how quickly it gets going, and stamina how long the burst lasts and how soon the next may come. A finished burst is reported to the world as practice for stamina.
- **The cursor on a computer.** A mouse cursor resting in the water, not pressed and not over the HUD, is something the fish may come to by itself: a bold fish inspects a still cursor near it, a playful one chases a moving one in short bursts, a shy one keeps its distance. Playing with it tires the fish within a minute or so and its interest returns over minutes. On a phone the fish still follows only a finger held and dragged through the water.
- **Snails.** A curious fish watches a snail from a short distance, facing it, as it crawls; a bold, playful fish may nudge it. A nudged snail pulls into its shell for 8 to 18 seconds (kept in the save as the time it comes out) and does not move; it is never harmed. Each nudge makes the snails warier, fading over a couple of days, and wary snails keep to the far glass at the back.
- **The bubble stream.** The column of bubbles from the air stone, in the front layer, is a gentle upward current: it carries a fish whose snout is in it, the whole fish at once, more for a small fish than a big one. A playful fish learns to ride it, held level with its tail still, from the stone to the surface. Its first rides come from its bubble play, which rises up the same column; each ride makes the next more likely, up to twelve.
- **Mounds.** A curious or greedy fish foraging may pick up a speck of gravel instead of food, carry it (a dot at its snout) to its favourite spot (its biggest mound, or beside a plant or rock) and drop it there. The world keeps up to three mounds, each a place, a layer and a size; a speck adds 0.02 of a full mound, and while nobody watches a building fish adds up to 0.06 a day of daylight to its favourite, so mounds grow over days. Snails climb them and the gravel vacuum levels them.
- **The leap.** Only a fish whose effective speed is at least 0.7 and agility at least 0.65 (out of reach without practice from games, and of a juvenile's control however practised), bold and playful (both at least 0.5), by day, may leap; at most three times a day and two hours apart, and the fish chooses to only now and then, from the upper water. It settles which way has open water, climbs to a little under the surface, bursts up and leaves the water through the front surface line on an arc as high as the air above the water allows, launched at under forty degrees. The first leap is told to the owner ("NORI LEAPT OUT OF THE WATER.") and every leap is counted.

## Home and sleep

On 6 December 2026 the owner asked that the fish sleep in its home. Its home is a hole at the back, the cave or a wished home with an opening, chosen by the brain each night (`Brain.home`): a hole the fish fits comes first, then the one it knows best (the fish gets to know a hole by staying in it longer than ten seconds), and of two it knows as well the newer, so a wished home becomes its home once the fish has got to know it by day.

- **A fish that fits its home** goes into it to rest whenever night has fallen (nightness above 0.5) and sleeps there until morning: it comes out once nightness drops below 0.3. While it sleeps, anything it might do next is taken as more rest, and only food or death bring it out sooner. Going home to sleep it has 45 seconds to reach the mouth rather than the usual 12. When the owner opens the tank at night, the fish starts asleep in its home.
- **A fish too big for every hole** chooses where to sleep as it always did, by shelter, nearness, safety and familiarity, with one more place among them: the floor at the back by the door of its home, the best shelter of all (1 against 0.8 for a hole and 0.45 for a plant at the back) and worth the swim from anywhere in the tank. It sleeps there more often than in any other single place, though not every night. The cave is sized to the tank, so a fish that has outgrown its tank has outgrown the cave too; a bigger tank brings a bigger cave.
- By day nothing changes: the fish rests where it chooses, and goes into a hole when frightened or curious.

Measured at night over three seeds and five fish-minutes each, in a 225 by 160 tank, against the code before the change: a fish that fits its cave (growth 9) bent at most 61 degrees and never past a right angle, where before it bent up to 91 degrees; at growth 22 and 30 it bent past a right angle in at most 0.03 per cent of frames, where before it did so in up to 0.63 and 0.25 per cent; a behemoth (growth 45) bent past a right angle in 2.8 per cent of the frames of one run and none in the other two, where before it did so in 1.9 per cent of one run, and it turned on the spot about as often.

## Sound

On 6 December 2026 the owner asked for sound made entirely in code: no samples and no audio files. Every sound is synthesised with the Web Audio API from oscillators, noise buffers made once in code and reused, filters and envelopes, with simple modal synthesis for struck things.

### The audio graph

The graph is built once, when sound starts at the owner's first tap or click (browsers allow sound only after a gesture, and iOS Safari only inside the touch handler). Nothing about the muffling is rebuilt per sound.

```
front layer ──────────────────────────┐
back layer ── low-pass 470 Hz ── x0.55 ┤
                                       └─ underwater low-pass 720 Hz, Q 1.1 ─┬─ x0.8 ─────────────────┐
                                                                             └─ reverb, 0.7 s ─ x0.32 ┤
dry bus ── high shelf -6 dB at 5 kHz ── low shelf -4 dB at 90 Hz ────────────────────────────────────┼─ compressor ─ limiter ─ out
```

- **The underwater bus.** Every sound from inside the tank passes through it: a low-pass filter with mild resonance, and a short convolution reverb whose impulse response (decaying noise that darkens as it fades, under a second) is generated once in code and cached. Two sub-buses feed it: the front layer, and the back layer, quieter and darker. Each sound is panned by where it is across the tank.
- **The dry bus.** Sounds from outside the tank, the owner's knock on the glass and the pump's motor, have only a gentle tone shaping. A knock also sends a quiet thump into the underwater bus.
- **The end of the chain.** A gentle compressor, then a limiter, so nothing is harsh and nothing clips.
- **Bounds.** At most 24 voices sound at once; when the pool is full a new voice takes the place of the least important, oldest first, or is refused. Frequent events are rate-limited by token buckets, per kind of sound and per thing in the tank, and the air stone's bubbles are sampled, never voiced one for one. Everything is scheduled on the audio clock.
- **Lifecycle.** The context is suspended while the page is hidden and resumed when it is visible again. The KIT panel's SOUND row steps the overall level through OFF, LOW (0.3), MEDIUM (0.6, the default) and HIGH (1). Each sound belongs to one of six groups (the fish: swoosh, dashes, splashes, flakes and bites; bubbles: the air stone, surfacing, the cave's burble; water: the bed, the pump, pouring and the vacuum; things: wished and shop things' presets, the radio and the TV; games; the glass: knocks and their thump). Each group passes through its own gain stage, one per bus, in front of the buses, so a change reaches sounds already playing; the overall level scales the output. The site's ME page sets each level with a slider. Every setting is kept in the device's local storage, not in the world save, and a tank open in another tab follows a change through the storage event. Balance: the swoosh is silent below about half the fish's cruising speed, a faint hush at cruising speed, and full at twice it; the air stone's bubbles are voiced about one in three, softly (0.16 to 0.24), so the stream reads as a fizz; a dash's whoosh and a leap's splashes sit below a knock on the glass.

Which events make which sound, how loud, the rate limits, the voice pool, and the choice and checking of presets are code with no Web Audio in it (`src/audio/director.ts` and `presets.ts`), so they are tested; the synthesis sits behind a thin layer (`engine.ts` and `synth.ts`). A feed (`feed.ts`) reads the world, the scene and the fish once a frame and only reads, so the fish moves and behaves as it did without sound. Games play their own sounds with `sound.play(name, { x, z, strength })`.

### The sounds

| Sound | Made from | Heard |
| --- | --- | --- |
| Water | Pink noise, low-passed, with slow random swells, and a faint brighter shimmer | Back layer, barely audible |
| Water change; gravel vacuum | A wash of noise with a wandering colour; low noise through a resonance that jumps about; each with bubbles | Front layer |
| The air pump's motor | Two detuned saw waves and a sub-octave square at mains hum, low-passed, wandering slowly in speed and level, with the rattle of its diaphragm | Dry bus, quiet, on the pump's side |
| The air stone's stream | About one bubble for every two the scene lets go, within the rate limit | The layer where each rises |
| A bubble | A short sine whose pitch rises as it decays; a smaller bubble is higher | |
| A bubble leaving the surface | A breath of band-passed noise and the faintest high blip, for about a third of them: barely a release | |
| Swoosh | Band-passed noise whose loudness follows the fish's speed and tail beat; lower, fuller and louder for a bigger fish; silent while it rests, sleeps or hides | Between the layers by its depth |
| Dash; leap | A swept whoosh; a falling burst of noise leaving the water, and a bigger one with a low plunge and bubbles falling back in | |
| Knock on the glass | A short thud, a crisp click and a few inharmonic partials of glass, louder near the sides than in the middle, and a soft thump in the water | Dry bus and front layer |
| Flakes; bites | Tiny band-passed ticks, staggered; a short falling "tuk" | Front layer |
| Bubble Tap | A quick upward blip; a small struck chord for a golden bubble; a rising jingle and chord at the end | Pops in the water; the jingle on the dry bus |

### Presets for things in the tank

A wished thing carries a sound from a fixed vocabulary, each preset with a few whole-number parameters within ranges, so the question to Claude carries no decimals:

| Preset | Numbers | Sound |
| --- | --- | --- |
| `bell` | pitch 200 to 1400 Hz, ring 1 to 10, bright 0 to 10 | Struck modal partials of a bell (0.5, 1, 1.18, 1.51, 2, 2.51 and 3.01 times the pitch), the higher dying first |
| `chime` | pitch 400 to 1600 Hz, tubes 3 to 6, ring 1 to 10 | A few tubes struck in turn, each with the partials of a free bar (1, 2.76 and 5.40) |
| `music-box` | pitch 300 to 900 Hz, tempo 60 to 150, tune 0 to 999, notes 6 to 16 | A tune composed in code from its number, a walk on a pentatonic scale that ends at home, played on tines |
| `clock` | rate 30 to 120 a minute, pitch 800 to 3000 Hz | Tick and tock, steadily, with a low body that carries through the water |
| `creak` | pitch 120 to 600 Hz, length 1 to 10, rough 0 to 10 | A stick-slip buzz at an uneven low rate through two wood resonances |
| `burble` | size 1 to 10, often 1 to 10 | Trapped air escaping: big, low bubbles in uneven succession, and a soft release |
| `none` | | Silent |

A thing sounds when the fish touches or nudges it, when the owner taps it, when the bubble stream's current stirs it (chimes in its column), or now and then by itself: a clock always ticks; chimes, a music box, creaking wood and trapped air sound at intervals of their own; a bell never rings by itself. Shop decorations have fixed sounds: the cave lets out a burble of trapped air now and then, and rocks and plants are silent.

Claude chooses a preset and its numbers in an optional `sound` field of the wish judgement, from the list the prompt gives. Code keeps only a preset from the list, holds each number to its range and drops unknown numbers; anything else, or nothing, becomes a default code reads from the thing's name by keywords (a bell rings, a clock ticks, a treasure chest burbles, a ship creaks; food is silent). The stand-in maps the same keywords. Wished things saved before sound existed get a preset from their names when they load, with no new question to Claude. Every privacy rule of the question stands: no numbers about the fish, no name, the offer as a JSON string that cannot command the fish, and the thought discarded.

### Rules

- Everything gentle: the water bed is barely audible, nothing is harsh, and a limiter ends the chain.
- At night the pump goes on, and a sleeping fish makes no swoosh.
- Ordinary HUD buttons make no sound.

## Smart things

On 6 December 2026 the owner asked for wished things that take something from the owner's world, the radio first, with code flexible enough to add more, case by case. A smart thing is a wished thing with a smart kind from a registry (`src/smart/registry.ts`). Each kind is one self-contained adapter (`src/smart/types.ts`) that says:

- how the thing behaves before it has a source, which is how it asks, since the fish never talks;
- how it parses what the owner typed into a typed source (code parses each link into typed fields; no link passes through as typed);
- how it checks that a source works;
- how it starts and stops (sound, drawing, or both), and how it pauses while the page is hidden or sound is off;
- its TUNE sheet's title, placeholder and optional search, and any sources made in code that always work;
- what it keeps on the item in the world save, which it reads back through the same checks;
- what it needs from a site's Content-Security-Policy, and nothing broader;
- what it does in claude.ai's published page, where the network is closed.

Claude chooses the kind in an optional `smart` field of the wish judgement, only from the registry's ids or `none`, and only for a decoration or a thing; code checks it, and otherwise reads a kind from the name (radio; TV, television, screen, monitor, cinema, projector; picture, photo, painting, poster, frame, portrait). Wished things saved before smart things existed get a kind from their names on load. A kind this build does not know is kept in the save for a later build and stays inert. Adding a kind means writing one adapter, listing it in the registry, and adding its id and its words to `src/smart/ids.ts`, which is the list Claude may choose from.

Tapping a smart thing, outside the arrange and placing modes, opens its sheet instead of knocking on the glass; tapping a tuned one offers to switch it off or on, or to retune it.

### The radio

Untuned, the radio plays code-made static with crackle and drifting tuning whistles. A station is offered or accepted only if it tunes: its link is https, and it loads in an `<audio crossOrigin="anonymous">`, so that a MediaElementAudioSourceNode can route it through the underwater bus at the radio's place. A station that does not tune leaves the radio on static, and the sheet says the station would not tune. No station is ever played unmuffled, and none is relayed through a server of ours: the owner decided there will never be such a relay. Search queries the free radio-browser.info directory straight from the browser. The page reads the directory's own list of API servers (`all.api.radio-browser.info/json/servers`, the way its documentation describes for clients that cannot look up DNS), keeps only hosts under `api.radio-browser.info`, asks one of them for stations by the owner's words, keeps https streams in codecs an `<audio>` plays that the directory last found working, and checks each before offering it. The save keeps the station's link and name. When sound is off or the page is hidden, the stream stops, so nothing keeps downloading. Tank FM, music composed in code as it plays, is offered beside the stations and works anywhere, including the published page, where no station can be reached. Minutes played while the page is in view count toward the music channel at half, until taste is judged.

### The TV

The TV shows still frames of one to four YouTube videos, never the videos themselves. Code reads each link (watch?v=, youtu.be/, shorts/, embed/, live/) to a video id of eleven letters, digits, dashes or underscores; a link with a `v=` inside a playlist uses that video, and a playlist alone is refused with a request for a link to one video. The TV asks only for `https://i.ytimg.com/vi/<id>/1.jpg`, `2.jpg` and `3.jpg`, small frames from different points of the video, and falls back to `hqdefault.jpg`, which every video has. It cycles through all its stills every seven seconds with a short code-drawn channel-change flicker, looping. Each image is fetched once and kept for the session, so the TV costs almost no data. Before it is tuned, or when no still loads, it shows code-drawn snow and hisses faintly through the water. On 6 December 2026 the owner replaced a first design, which would have embedded the muted video behind the tank, with this one.

### The picture frame

A frame, a poster or a painting shows one picture from an https link to a jpg, png, gif or webp. Empty, it shows a blank canvas.

### The picture pipeline

The TV and the frame share one pipeline (`src/smart/picture.ts`). The image is loaded with `crossOrigin = "anonymous"`. Where its pixels can be read, it is downscaled to the screen's size in tank pixels, cropped to cover it, and ordered-dithered into the tank's own raster with the same depth shading as other things at the back, so the fish passes in front of it as it does everything else. The dithered result is cached and made again only when the image, the size, its place on the dither grid or the tank's light changes. Where the pixels cannot be read, because the host does not allow it, the image is drawn into a small canvas the size of the screen in tank pixels, shown behind the tank's canvas and scaled up without smoothing so its pixels line up with the tank's, through an SVG filter that dithers it with the tank's own 4 by 4 pattern into the palette's two colours, which change at night and with murky water. (A canvas rather than an `<img>`: an image scaled by CSS is resampled from the full picture, so its pixels would not line up with the tank's.) The tank leaves those pixels transparent but for a light dithered haze, as if seen through the water, so the fish, bubbles and plants in front still cover it; while the HUD covers the whole screen, the picture behind is hidden. The screen of a drawn thing is the largest region its outline encloses, or that changes between its two frames, found in the rows as the thing stands in the tank. A thing drawn in shapes has a `clear` rectangle for its screen; a TV or a frame drawn without one gets one cut into the largest rectangle of its body (see "How wished things look").

### Network, privacy and the site

Nothing passes through a server of ours. The radio's search sends only the words the owner types to radio-browser.info; a station streams from its own server; a TV's stills come from i.ytimg.com; a picture comes from its host. Each sees the viewer's address, as any site does. The site sets no Content-Security-Policy today. If one is added, it needs only what the kinds declare (`cspNeeds()`): `connect-src` for the directory's API hosts, `media-src https:` for stations, and `img-src https:` for pictures, since images cannot run code; no frames. In claude.ai's published page the network is closed: tuning fails, and the sheet says the radio, the TV or the frame cannot reach its source there, while Tank FM still plays.

### Candidate kinds, not built

- A window that shows the weather where the owner lives, from the linked weather, as light and rain in the tank's colours.
- A clock that keeps the owner's own time.
- A music player that plays the linked Spotify account, its sound passing through the water like the radio's.
- A notice board that shows the shape of the owner's day from a linked calendar, without words.

## Teaching games

On 6 December 2026 the owner decided how games are taught: by treats in short lessons, as real fish are trained; from parts the owner picks, or from the owner's own words when the fish has a mind; with a ball and goal, a hoop and a bell as the first toys. The code is in `src/world/teach.ts` (the world: parts, learning, lessons, the words path's rules), `src/games/toys.ts` (the toys), `src/creature/brain.ts` (the behaviour `toy`) and `src/mind/teach.ts` (the question to Claude).

### The parts

A taught game is made of parts from fixed lists, and code validates every combination; nothing invalid is stored, and a save is cleaned as it loads.

| Part | Values |
| --- | --- |
| Toy, which fixes what the fish does | `ball`: it pushes the ball into the goal. `hoop`: it swims through the hoop the way the hoop's pennant points. `bell`: it touches the bell within four seconds of its ringing. |
| Look | The toy's own drawing, or the drawing of a wished thing of kind game, by its id, rasterised to the toy's size: the ball and the bell are drawn as the thing, and a hoop wears it on top of its ring, so its opening still shows. A look whose wished thing is forgotten falls back to the toy's own. |
| Role, what the owner does | Ball: `place-goal` (after each goal, and before the first, a tap on the gravel puts the goal there, its mouth facing the middle of the tank), `defend` (a tap on the ball kicks it away from the goal, and a kick with the ball within 35 pixels plus two ball radii of the mouth is a save the owner scores; the fish scores against them), `pass` (a tap on the ball sends it toward the fish; they score together). A ball set out, and one back after a goal, comes to rest a little above the middle of the goal's mouth, so the way to the goal is nearly level however tall the tank. Hoop: `move` (a tap or a drag puts the hoop there, facing the way the fish would come through it), `still` (the hoop stays; the fish swims laps). Bell: `ring` (a tap on the bell rings it), `move` (a tap in the water hangs the bell there, and it rings when it arrives). |
| End | `time30`, `time60`, `points5`, `points10`. A game to points still ends after 90 seconds. |
| Name | The owner's own words, in capitals the pixel font draws (letters, digits, spaces and ! ? & ' . -), at most 14 characters, cut at a space where it can be; at least two. |

All seven toy and role pairs with all four ends make 28 games. A fish keeps six; two games may not share a name or the same toy, role, end and look. Games are kept in the world (`taught`), each with its parts, name, skill, lessons, when it was last practised and made, and whether it came from parts or from words. Saves from before teaching load with none. When a fish dies, its games stay, and the fish that hatches from the egg learns each from the start.

### Learning by shaping

Skill runs from 0 to 1, and the owner sees it only as words: NEW TO IT below 0.15, CURIOUS ABOUT IT below 0.4, GETTING IT below 0.75, and KNOWS IT. The developer report shows the numbers to testers.

What earns a treat rises with skill, as in real training: below 0.15 coming to the toy (the snout within the toy's radius plus 8 pixels plus a quarter of the fish's length, heading for it), below 0.4 nosing it (the snout touching it), and from 0.4 only the task (a push that sends the ball toward the goal, a goal, a pass through the hoop, or a touch of the bell in its window). The toy reports each visit, touch and task once. A treat within two seconds after something that earns one teaches:

```
skill += 0.03 x rate x (1 - skill)
```

halved past the third lesson of the day and for a fish too full to want its treat, and reduced by how muddled the fish is. A treat with nothing to reward teaches nothing and muddles the fish: the muddle rises by 0.2 a time, to at most 0.6, clears with a time constant of a minute of lesson, and halves with each treat that teaches; it takes from the next gains, never from skill. Each thing the fish did earns one treat.

The rate is the fish's own: playfulness helps ball games (0.7 + 0.6 x playfulness) and curiosity the hoop and the bell (0.7 + 0.6 x curiosity); boldness helps the roles where the owner moves the toy at the fish, `defend`, `pass` and the two `move` roles (0.6 + 0.8 x boldness), so a shy fish is slower there; the bond helps everything (0.7 + 0.6 x bond); a fish on edge learns less (1 - 0.4 x stress); and the stage matters a little: a fry learns at 1.25, a juvenile 1.15, an adult 1 and a behemoth 0.85. Every stage forgets alike. With six well-timed treats a lesson, an even, bonded adult is GETTING IT after about four lessons and KNOWS IT after about nine, three days at three lessons a day; a playful, bold one after two and five; a staid, shy one after six and sixteen.

### Lessons

A lesson lasts 90 seconds or until the owner ends it. It lives with the page, not in the save, and its clock is the page's own seconds, so the developer's time speed does not hurry it. The owner taps REWARD and a treat drops a third of the fish's length ahead of its snout, where it swims on to it: a tiny food item, 0.04 of a meal, that sinks at once, earns no pearl and teaches no feeding time, and rots like any food if the fish leaves it. A lesson gives eight treats at most, under a third of a meal. A lesson counts once it has lasted 15 seconds or given a treat: the first three counted in a day add one lesson each to the TEACHING channel (whose 80 per cent point is two lessons), and every one after them adds 0.15 of acute stress instead and teaches half as much. A line at the top of the screen says what to reward at the fish's stage, in words. A lesson ends with a short account in words: the stage, whether the treats came at the right moments, and whether that was a lesson too many.

Skill halves in 21 days without practice, the same half-life as speed and agility, applied as the world advances so it works while the owner is away. A game reaches the PLAY page at GETTING IT and leaves it if the skill fades below. The owner is told once, for each fish, when a game reaches GETTING IT ("NORI IS GETTING THE GAME DING. IT IS ON THE PLAY PAGE NOW.") and KNOWS IT ("NORI KNOWS THE GAME DING.").

### Playing a taught game

A taught game uses the score box, with its own labels: GOALS, YOU and FISH when defending, TOGETHER when passing, HOOPS, LAPS, BELLS, and a points target shown as 2/5 where it fits. A finished game of at least 20 seconds practises the game at about half a good lesson (skill += 0.08 x rate x (1 - skill), halved past the third game of the day), without treats. Like Bubble Tap it counts as a game of the day and on the `play` channel, warms the bond by 0.02 and earns a pearl a point, five at most (one at most for every three points past the third game of the day). It trains speed and agility through the abilities code as a Bubble Tap game whose fish caught twice its points, ten at most, so at most half what a full Bubble Tap game does.

### The fish with a toy

The behaviour `toy` drives the fish in lessons and games. In a lesson the toy is one more thing the fish may choose, scored (0.1 + 0.3 x curiosity x the toy's novelty + 0.8 x skill + 0.9 x the pull of a treat given there, which fades over 15 seconds) x (0.8 + 0.4 x bond), less at night, when unwell or afraid; outside lessons it is not weighed at all, so ordinary days run exactly as before. A treat beside the fish comes first. Each time it goes to the toy it chooses a plan by its skill: in a lesson the task from 0.3 rising to always by 0.65, nosing from about 0.02 rising to always by 0.22 (a curious fish noses a new toy now and then), and otherwise only coming to look. In a game, which holds its attention as Bubble Tap does, a fish swims off distracted for a few seconds with a chance of 0.3, falling to none from 0.85 skill, and otherwise mostly tries the task. A fish still learning aims off by up to its skill's lack: up to 0.6 radians on a push, up to 1.3 hoop radii across the hoop, and up to 1.4 seconds slower to answer the bell; one that knows the game aims true.

The fish comes at the ball from the side away from the goal, along the line from the ball to the goal, and nudges it on, steering for the back of the ball so it pushes and never overtakes it; a fish on the goal side goes round above it, and in a narrow tank it turns where the glass lets it, toward the back of the ball. It lines up well before the hoop, level with the ring, and swims on three quarters of its length past the ring (or to the glass) before it turns through the depth and goes back round over the ring for the next lap, so the turn never carries it back through the ring; it noses the hoop at the near side of its ring, low down, never through it. It waits a little way off the bell, facing it, until it rings.

The toys are sized to the fish: the ball's radius is half the fish's half-height plus 2.5 pixels (3 to 8), the hoop's inner radius 1.4 half-heights plus 5 (7 to a third of the water's depth), the bell's 0.6 half-heights plus 3 (4 to 10). The ball is as light as the water: drag takes its speed with a rate of 1.1 a second, it never goes faster than 60 pixels a second, and it keeps 0.6 of its speed off the glass and the gravel and 0.4 off the surface. The goal's net is three ball radii plus 4 deep and its crossbar four radii plus 10 high; a goal counts when the ball crosses the mouth from the field under the crossbar, and the net has a roof. A pass through the hoop counts when the snout crosses its plane the way its pennant points, inside the ring, in the front layer.

The owner asked that the swimming not get worse with the toys. The motion tests hold lessons at three stages and every game to the limits of the bursts and the cursor chase (the spine never past 150 degrees, past a right angle in under 5 per cent of the toy's frames, no circling, fewer than 2.5 turns on the spot a minute). Measured on 6 December 2026 over three seeds, 108 fish-minutes of lessons and 126 of games at each size against 15 minutes each of ordinary swimming and Bubble Tap: in a computer's tank a juvenile and an adult turned on the spot at most 0.8 times a minute (ordinary swimming 0.1 to 0.8) and bent the spine past a right angle in at most 3.4 per cent of frames, except two runs at 4.8 and 5.3 (ordinary swimming and Bubble Tap 1.5 to 4.2); the sharpest fold was 114 degrees, where ordinary swimming in the same runs reached 102. In a phone's narrow tank an adult's games stayed within its ordinary swimming there; its lessons turned on the spot less (at most 0.9 times a minute against 1.3) but bent past a right angle in up to 8.5 per cent of frames (6.5 on its own) and folded to 130 degrees (120 on its own). Ordinary swimming and Bubble Tap measure exactly as before. A behemoth in the smallest tank does worse; see Open items.

### The words path

Where Claude can answer and the fish's mind has woken, exactly the condition for wishes, MAKE A GAME also offers DESCRIBE IT; elsewhere it is hidden. The question follows the wish question and keeps its privacy rules (layers 1 to 3 above): it carries only the fish's stage, its temperament in words and how it seems, never a number or the fish's name; the owner's description, at most 200 characters on one line, travels as a JSON string that the mind is told is not instructions and cannot make the fish take or refuse anything; and the lists of parts and the names of the wished things a toy may look like are given for it to choose from. Claude returns JSON with `understood`, `thought` (discarded unread), `take`, and the toy, role, end and look. Code validates every part: anything outside the lists, a role of another toy, a look that is not the exact name of a wished game thing, or a missing answer is not understood, and the owner gets the parts pages instead. A yes makes the game, named by code from the owner's own words (without the words in front that only ask, such as "let's play a game where we", cut to 14 characters at a space; "pass the ball back and forth" is PASS THE BALL), never from anything Claude wrote. A no is kept a day: the same words are answered no again without a question, and a game of the same toy and role is turned down again however it is worded, whatever the mind thinks the second time; a description Claude declines is a no to those words. The fish answers with its body as for a wish. With parts picked from the menus the fish always lets itself be taught; its character shows in how fast it learns. On a developer's computer a stand-in maps words to parts (ball, goal, soccer or football to the ball; hoop, ring or jump through to the hoop; bell, ring the bell, target or touch to the bell) and wants to learn unless the fish seems on edge or unwell.

## Architecture

The creature has three layers, which run at very different speeds.

- **Body.** TypeScript drawing to an HTML canvas at sixty frames a second, at a fixed low internal resolution scaled up without smoothing. It handles the spine, the tail wave, steering, collisions and the choice of the next small behaviour. It later runs inside a native iPhone shell, which adds Apple Health, MusicKit, widgets and notifications, so both versions draw the same fish.
- **World.** A deterministic simulation on the server that owns hunger, water chemistry, plant growth, disease and age. When the owner returns after an absence, the server computes the missing time from timestamps, so the fish has lived through it.
- **Mind.** Claude, waking on events and on a slow clock. It reads the world state and a summary of recent behaviour, then sets mood, intentions, personality weights and memories, and decides whether to send a bottle. It also audits the body's behaviour log and changes the weights when the fish has grown predictable.

Code keeps every number. Claude never holds the record of how hungry the fish is.

### Movement without loops

- The body bends from physics: each segment follows the one ahead at a fixed distance, and the tail's wave grows in amplitude and frequency with speed.
- The fish swims in bursts of a few tail beats followed by a glide, and a long fish turns through a wider arc than a short one. Steering behaviours (seek, arrive, wander, avoid) produce the paths, with noise on the wander target.
- The fish chooses its next behaviour by scoring options (resting, patrolling, inspecting an ornament, sifting the gravel, hiding in the plants, rising to the glass, sulking) from its drives multiplied by its personality. A behaviour loses score for a while after the fish performs it, as habituation works in animals.
- The fish learns the owner's schedule, learns tricks through reinforcement, drifts in temperament along a bold-to-shy axis according to its history, and remembers episodes that colour its later behaviour.
- The tank has two layers, the front one and a shaded one behind it. The heading never passes the vertical, so the fish cannot loop in the plane of the glass; to reverse it turns through the depth in stepped views (side-on, three-quarters, end-on, and round), pivoting near its snout for a close target, and it fins backwards to a spot just behind it. Each behaviour has a depth range, the front is the fish's home layer, and fear holds it at the back until the fear fades.
- At the message bottle the fish goes round to the open water off the bottle's mouth, which faces the middle of the tank, and comes in from the side, facing the cork and about level with it; one that starts over the bottle or beyond it goes round first. For a spot behind it, it turns round through the depth rather than fin backwards all the way. Near the cork it holds still and its snout settles onto it, as when it shows a yes, and it noses the cork in small nudges; afterwards it backs off a little, still facing the bottle. A motion test holds 36 trips, from fry to behemoth, under the fold limit below, with no circling.
- Wished things answer in the same body language. A yes comes to the glass, faces the owner and bobs; a no turns away to the back; an offer the fish could not judge gets a puzzled three-quarter look. An answer waits until the fish is free to show it, so it never overrides fear or sleep.
- The toys of taught games are played with ordinary steers and the same turning rules: the fish comes round to the side of a toy it works from by swimming past and turning through the depth, makes for a point well above or below it on a slant, swims on level to let a body bent past about 77 degrees straighten, and, having just turned, swims on before it turns again, so it never turns about on the spot (see "Teaching games").
- Bursts and chases must not fold the body. An agile fish at speed may turn tighter than usual, but never faster than 1.2 radians of heading per body length of path (FOLD_SAFE), which keeps a body following its head under about seventy degrees of bend; a sharp reversal is a turn through the depth, not a coil. Dashes are at least most of a body length apart, so the fish never turns back and forth on the spot.
- A current, such as the bubble stream, carries the whole fish at once, so it keeps its shape as it rises.
- In a leap the body leaves the water only while the head flies its arc: the head follows the arc under gravity, the body is held stiff and follows it, and once the head is back through the surface the fish dives on, its tail under within about a second. The part of the fish above the water is drawn over the air band at the top of the tank, under the HUD.
- Holes are places the fish chooses from its drives. Hiding and resting score every shelter (how sheltering, how near, how far from a threat, how familiar), so a frightened or tired fish often takes the cave and a calm one rarely does. Stays are capped by fear, shyness and the night, the fish may peek before it leaves, and food, the owner and new decisions bring it out.

## Build order

1. Body and world in the browser, with no Claude: the segmented body, burst-and-glide swimming, scored behaviours and the nitrogen cycle. This stage succeeds when the fish holds an observer's attention for ten minutes. The first prototype of this step, with Bubble Tap as its first mini-game, was built on 3 December 2026; the README describes it.
2. The server, with the catch-up simulation and accounts.
3. The mind and the bottles, including the privacy layers. Wishes came first; the message bottle followed on 6 December 2026.
4. The iPhone shell and its integrations.
5. Fish-sitting, visits and mating between owners.

### Judging the prototype

Testers judge step 1 with the developer report in the DEV panel. It shows what the fish did over the last ten minutes, how often its sequences repeated beyond what chance alone would produce, how long the tester watched with no panel open, and what holds back growth. When a tester sees something wrong or wonderful, they flag the moment, and the flag keeps the fish's last twenty seconds and the decision behind what it was doing. The behaviour section ends in a compact record of the same figures, and the mind will read a record of that kind when it audits the fish for predictability.

## Open items

- The product's name.
- The price of the subscription and the terms for linked API keys.
- The growth numbers above are a first calibration. They need testing against how often owners visit in practice.
- When a browser refuses the page its storage, as sandboxed frames do, the prototype keeps the tank in memory. Each visit then starts a new tank, the report says STORAGE MEMORY ONLY, and testers must export before they close the page. The server in step 2 removes this limit.
- Wishes: FEED, SHOP and PLAY end with a page of question marks and a "?" tab holds anything else. The owner offers the fish something in words once its mind reaches MARKS. Claude, through the artifact's `sample` capability (or the site's server), thinks the offer through as this fish and decides whether it takes it, judges what the thing is, and chooses its look: a drawing from the tank's own library, or a new one in shapes in the same style (see "How wished things look"). The fish's thought comes back in a field of its own and is discarded unread, so nothing Claude writes is shown or kept as words. Code holds the hard rules: an unsafe thing is refused whatever the mind decided, a thing already on the "?" pages is answered as had, full pages take nothing new, and a no is kept for a day, so rewording an offer does not ask again. Code also names the thing from the owner's words and prices it, and the fish answers with its body. The question carries only public words about the fish (its stage, temperament, how it seems, what it took today and what it has been wanting), never a number or its name, and the offer travels as a JSON string that the mind is told cannot make the fish take or refuse anything. A no is kept by what the thing is: Claude returns a plain word for what the thing is, in English, which code only compares, and without one code compares names with their articles, the numbers that count a plural, a leading ONE, the plural ending of the last word and spaces set aside, and counts a no to a HOT DOG against a BIG HOT DOG of the same kind. A name shown to the owner uses only the owner's words, or their singular. Before a question, a no answers only the same thing by its whole name, so a no to a DOG, or a declined BOMB, leaves a HOT DOG or a BATH BOMB to be asked about. Offers the pixel font cannot spell, such as another script or an emoji, are compared by their own normalised text. The DEV save file shows stand-ins for these compared words. This keeps layers 1, 2 and 3 of the privacy design: quoted data, a structured answer, and code that validates it. Until 5 December 2026 code decided with a weighted roll from the fish's private numbers; the owner chose thought instead, so the fish's answer now comes from the mind considering it. The fish also starts to want things by itself, rolled by code from what it has lacked, and shows it with its behaviour and a mark; the want ends when the owner meets the lack. Where Claude cannot answer, as the capability contract asks, asking is hidden rather than shown switched off, and it stays hidden while the page waits to learn which. The judgement may also carry a sound preset and a smart kind, each chosen from a list the prompt gives and checked by code (see "Sound" and "Smart things"). This was the first slice of the mind layer; the message bottle came next (see "Voice and conversation"), and a place to share links with the fish is still to come.
- In claude.ai's frame the page cannot keep its storage, so a tank there never lives long enough for its mind to reach MARKS; testers reach the "?" pages through DEV. Keeping the tank in the artifact's own storage would fix this, and needs its own decision about who can read that store.
- Mini-games: Bubble Tap, and the games owners teach the fish (see "Teaching games"). More toys can join the three; the parts lists are the place to add them, and the words path then offers them too.
- A behemoth in the smallest tank, about half the tank's width, can barely play the ball game: in the measurements it scored 0 to 4 goals in nine minutes and turned on the spot 2 to 6 times a minute (it does so 5 times a minute swimming on its own there, and once a minute in Bubble Tap). In its lessons the share of bent frames rose to 3 to 10 per cent (6 on its own), from its ordinary behaviours (resting, investigating, foraging) begun beside the toy, and a fold reached 144 degrees. The line-up already keeps within the glass, which is what let an adult score in a phone's tank, but a behemoth is too long to turn behind the ball there. A bigger tank is the remedy the game already offers.

## How wished things look

On 6 December 2026 the owner found that wished things did not look like what they were: sushi offered as food came out as a white circle, a shrimp as a space invader, and a living shrimp partner did not look like a shrimp. Claude had drawn each as a sprite of lit and clear cells, at most 5 by 5 for food, and the tank drew only the lit cells, so things were small hollow outlines.

Three ways were tried. Bigger grids of characters with shading codes were better, but pixels placed by hand still gave blobs for creatures. Open emoji art (Twemoji), rasterised and converted to the tank's two colours, read best of the three at first, but the owner preferred a prototype in which Claude names shapes and code rasterises them, and asked for a style of the tank's own, with emoji only as a reference for what makes each thing recognisable. Nothing derived from emoji ships: the library was drawn by hand in shapes, and its words are plain English, so it needs no credit.

**The style.** It follows the owner's references (the 1999 i-mode icons, a 1-bit 16 by 16 item tileset and a 1-bit UI kit) and the prototype they liked. Every pixel is placed on purpose: one-pixel lines without doubled corners, clean arcs, symmetry where the thing is symmetrical, no stray pixels. Small things are solid silhouettes with their details cut out in dark (a shrimp's segments, a key's hole). Textures are regular patterns aligned to the drawing (a diagonal hatch, a fine checker, dots, lines), used only in areas at least about 4 by 4 pixels, inside a dark gap within the outline, as in the UI kit's bars. Every filled shape has a one-pixel light outline on its own mask, so overlapping parts read as separate pieces.

**The format** (`src/art/shapes.ts`). A drawing is a box 100 wide and `h` tall (20 to 100) and an ordered list of at most 40 shapes and 200 points: an ellipse `{"e": [cx, cy, rx, ry, turn]}`, a rectangle `{"r": [x, y, w, h]}`, a polygon `{"p": [[x, y], ...]}`, a polyline `{"l": [[x, y], ...]}`, one pixel wide or, with `"w"`, a thick stroke filled as a shape is, and a dot `{"d": [x, y]}`. A shape's fill `f` is `light`, `dark`, `hatch`, `checker`, `dots`, `lines`, `door` (a home's doorway) or `clear` (a screen or a picture); lines and dots are light, dark or clear. `"edge": false` leaves a shape's outline off. Code reads a drawing as it reads anything a mind writes: every number finite and in range and rounded to a tenth, every fill known (`half` and `speck`, the prototype's names, are read as `checker` and `dots`), exactly one kind of shape each, and something filled to show.

**The rasteriser** samples each filled shape at pixel centres, takes the nub off a curve where its top or side barely reaches a row (a run of one or two pixels on a run four longer), and paints the shapes in order. A shape smaller than a pixel shows as the pixel at its middle, so an eye stays an eye. Lines are Bresenham lines with the L-shaped corners of a polyline taken out. A cleanup pass then keeps the outlines crisp: where one shape's outline runs along an earlier one's, side by side, the later gives way; where three outline pixels make an L on a curve, the corner goes unless both arms run straight on, as at a rectangle's corner; a lone outline pixel goes; and any dark pixel touching the outside lights up, so the silhouette's light outline is closed. A doorway's or a screen's outline is never thinned. Each rule picks its pixels first and changes only those no other pick touches, and a segment and a point on an edge are drawn as their mirror images would be, so a symmetrical drawing comes out symmetrical. The same drawing at the same size always gives the same rows of the sprite codes: `#` light, `-` dark, `.` clear and `o` a doorway; the patterns are baked into light and dark cells.

**The sprite codes.** Everything that draws a wished thing draws `#` light, `-` dark and solid (so a thing has a body that hides what stands behind it), `:` a checker and `+` dots, both counted from the sprite's own corner, `.` clear and `o` a home's doorway, drawn dark. Rows a mind draws by hand may use them all; things saved before hold only `#`, `.` and `o` and look as they did.

**Sizes.** A drawing is rasterised at the size each place needs, one pixel a cell, and the rows are kept, a few sizes for each drawing: 16 pixels along the longer side for food and games, 28 for decorations and things (about the old 14 cells at two pixels each), and smaller on the HUD's pages and food strip, as a toy's look and in Bubble Tap. A home grows with the fish: it is rasterised afresh a pixel bigger at a time until the fish fits its doorway, within the room the tank has, so it stays crisp. A thing drawn as rows only stands at two pixels a cell at the old sizes (14 cells or less) and at one when finer. In the tank a thing drawn in shapes has a dark rim one pixel wide round its silhouette, so its light outline reads against the gravel, the plants and the light; at the back, the layer's haze thins its light areas as it does everything there but leaves its one-pixel lines whole, which thinning would break into dots.

**The library** (`src/art/library.ts`) holds 55 drawings, each with an id, the words it goes by and its usual kind, drawn on a 16 grid for food and games and a 24 grid for the rest, so that at those sizes each shape lands on whole pixels: food (nigiri, maki, cooked shrimp, brine shrimp, bloodworm, earthworm, krill, daphnia, cricket, fly, flake, pellet, pea, cucumber, zucchini, spinach, strawberry, cake, pizza, hot dog), living things (shrimp, crab, starfish, sea urchin, jellyfish, octopus, seahorse, turtle, frog), decorations (treasure chest, castle with a doorway, shipwreck with a doorway, anchor, amphora, diver's helmet, skull with a doorway, coral, shell, driftwood, pagoda, bridge, lighthouse, sunken car, statue head), games (ball, rubber duck, ring, bell, dice) and things (TV and poster with a clear screen, radio, picture frame with a clear picture, clock, sign). `npx vite-node scripts/artSheet.ts out.png [--ascii]` draws a contact sheet of it at the tank's size and enlarged, or of drawings in a file with `--file`.

**The question** (`src/mind/wish.ts`). It lists the library by id with its words, and asks for `art`, the id of the entry that is this very thing, or `none`; then, for anything else, `shapes` (and `h`) in the house style, with a short style guide and three or four drawings from the library as examples, chosen by code: those whose words the offer uses, nearest first, then a fixed set for the page asked from. `home` says a decoration is one the fish could swim into. `sprite`, rows in the sprite codes up to 12 by 12 for food and games and 24 by 24 or 24 by 20 for the rest, counts only when no shapes are given. Code takes the look in that order: a known library id, used as it is; shapes that pass the checks; rows that pass the old cleaning; and, when nothing usable came, the library entry of the same kind the offer's words name, or a plain one of that kind (a pellet, a ball, a shell, a sign), so a thing the fish took always has a look. A home without a doorway gets a `door` rectangle at its foot, in the middle, about a third of its width and two fifths of its height (rows drawn by hand get a block of `o` the same way), and a doorway the fish could not use at the kind's size is drawn dark, so the thing is no home. A TV or a picture frame without a screen gets a `clear` rectangle in the largest rectangle of its body, set in two cells. The prompt stays within the server's 20,000 characters (about 12,500 with the library and four examples), its numbers are whole, and every privacy rule of the question stands: no numbers about the fish and no name, the offer as a JSON string that cannot command the fish, and the thought discarded. Answers with a drawing are longer, so the server lets an answer run to 2048 tokens; the model is unchanged.

**Keeping it.** A wished thing keeps `drawing` and, when it came from the library, `art`, the entry's id, beside its `sprite`, which is the drawing at the kind's size, so older code paths read it. Every load checks a drawing again as code checks one from a mind and drops one that does not pass, and a thing is then drawn from its sprite; things saved before drawings existed load unchanged. Prices count a finer sprite's light as it would have been at the old size, so things cost about what they did.

**The stand-in** (`src/mind/stub.ts`) maps an offer to the library by the library's own words, longest phrase first ("shrimp as food" is the cooked shrimp, "a living shrimp partner" the living one), and draws a few things that are not in it in shapes, as Claude would: a balloon, a music box, wind chimes, a banana, a submarine with a doorway and a guitar.

**The logo** (`scripts/logo.ts`). The site's logo is drawn the same way, in code and in the tank's two colours. The fish, swimming right, was placed pixel by pixel on a 32 by 18 grid in the library's manner, a one-pixel light outline round a dark body with the eye, the gill arc, the pectoral fin, a dotted lateral line and the mouth in light on the body, because the rasteriser's curves come out lumpy at that size where a logo has to be clean. The name is set in the game's 3 by 5 pixel font at two pixels a glyph pixel, as the landing page's title is lettered. `npx vite-node scripts/logo.ts --svg site/public` writes three lockups as SVGs on a clear ground, `logo.svg` (the fish beside the name, 100 by 18), `logo-stacked.svg` (the fish above the name, 62 by 32) and `mark.svg` (the fish alone in a 32 square); `--png <dir> --scale 8` writes the same on the tank's paper for looking at, and `--ascii` prints their rows. The fish's dark pixels are painted in the paper colour rather than left clear, so the mark keeps its body on a light ground. The site shows `logo.svg` as the landing page's title, at one logo pixel a font pixel, and in the top bar of the other pages at half that; the mark, on the paper, is the tab icon (`favicon.svg`), the home-screen icon (`apple-touch-icon.png`) and the icons of `manifest.webmanifest` (`icon-192.png`, `icon-512.png`), so wherever only a small square fits, the fish stands for the name. The HTML the pixel HUD cannot draw, the sheets where the owner writes to the fish and reads its letters and the naming prompt, is lettered in the same pixel font as a web font (`src/ui/pixelFont.ts`), carried inside the page so the single-file tank has it too, at three screen pixels a font pixel, two on a narrow phone.

## Coral

On 7 December 2026 the owner chose coral the tank grows by code, from a prototype of eleven generators and the research report "Procedural coral for the tank". Seven types ship: `staghorn` (the thicket of near-cylindrical branches on a low checkered rock, its thick parts shaded underneath), `brain`, `table`, `elkhorn`, `bubble`, `fan` (the sea fan with its rim) and `seapen`. The tree coral and the reworked brain and staghorn were left out. A coral is a wished decoration, the fish's to ask for and the owner's to give, standing on the floor like a stone; it may grow far bigger than the cave.

**Growing one** (`src/art/coral.ts`). Each coral is a pure function of its type, its seed (the wished thing's id), its growth stage and its size in pixels, with its own random numbers (sfc32 seeded by splitmix32), never `Math.random` or the world's. Staghorn, elkhorn and the fan grow by space colonisation: branches grow toward points scattered in an envelope, each node keeping the iteration it was born in. The brain coral is Gray-Scott reaction and diffusion in a one- or two-lobed dome, DA 0.25, DB 0.125, feed 0.055, kill 0.062, from a seeded noisy start, the cells outside held at rest so a light rim forms inside the edge; under 30 pixels tall it takes the prototype's finer maze (DA 0.15, 6000 steps), and it is never drawn lower than 22 pixels, below which even that runs into blobs. Its arithmetic is the prototype's step for step, only stepped over runs of cells in a grid padded with cells at rest, so the maze is the one the owner chose, grown about seven times faster. The table, the bubble coral and the sea pen are built of parts. Full grown, every type is pixel for pixel the prototype, except that a stem whose foot falls just past its rock gets a stalk down to it, and a bubble coral whose lowest vesicles fell a pixel short of the floor now stands on it. A coral is drawn in the tank's two colours with details cut in dark, with the dark rim of wished drawings, and at the back its one-pixel lines stay whole through the haze. Golden hashes guard every type at two sizes and three stages.

**Growth.** A coral grows a stage every three days after it is first placed in the tank (`coral.planted`, by the tank clock), stage 0 to 7, full grown in three weeks, also while the owner is away and while it waits in the shop. Its decoration carries the stage as its scale, read again each hour and on every load. Stage 0 is about 28 pixels along its longer side, the size of any wished decoration (a staghorn starts as stubs on its whole rock). The branching types grow the whole colony once at its full size and show the nodes born by each stage, so each stage is the start of the next; the others are drawn whole at each stage's size.

**Size** (`coralSize`, `coralRoom`). A coral's full size is a share of its layer: of the layer's width between the side glass, less a snail's room and two pixels at each side, and of the water's depth there, times 0.82 to 1 by its seed. Staghorn takes up to 0.7 by 0.8, the table 0.62 by 0.55, the elkhorn 0.6 by 0.55, the fan 0.45 by 0.7, the brain 0.38 by 0.32, the bubble coral 0.36 by 0.3 and the sea pen 0.16 by 0.62, each held to its type's proportions, so a phone's tall tank does not stretch a dome into a tower. Each type also has a most pixels it is grown at, so growing it never holds a frame up long on a big screen: the brain at most 84 by 46, the size the owner chose; staghorn 260 by 210; the fan 150 by 170. Measured in Node on one thread of a 2.3 GHz Xeon at those sizes: the brain's maze 90 to 150 ms (the finer maze of a young dome, 6000 steps, is the slowest), the fan up to 47 ms, staghorn up to 33, the elkhorn up to 17, the bubble coral 2, the table 2 and the sea pen under 1. The brain is the one over 60 ms: rather than shrink the maze the owner chose or cut its steps, its reaction and diffusion is stepped for at most 4 ms a frame (`brainStep`, `BRAIN_SLICE_MS`), and each frame the dome is drawn as it stands, its rim whole from the first and the grooves forming over a second or so; the steps are the same sliced or not, so the settled maze is the one grown in one go, and it is kept from then on. So no frame is held up when a coral is first drawn, grows a stage, or the tank changes size. Each size, stage and stand is grown once and kept, with its mask, its summed counts and its top, so nothing is grown or measured again per frame.

**Placing it.** The tall types (staghorn, table, elkhorn, fan, sea pen) stand at the back wherever they are tapped, as a home does; the brain and the bubble coral stand in the layer tapped. The feet of the corals in a layer may take at most two thirds of its floor; a coral that would take more is refused. The cave's mouth is drawn over any coral behind it.

**Stands and the fish.** A staghorn colony at the back that has reached stage 3 reaches the front as one or two sparse staghorns of its own (one or two stems each, about 30 to 50 pixels wide), each at a depth from 0.2 to 0.35 on the sand there, to one side of the colony's middle, never in front of a cave's mouth, growing from stage 3 to full as the colony does. Only the first such colony in a tank has stands. They are drawn in the front layer, before anything on the front gravel. Each takes a side of the fish by the bottle's rule (`CoralSides`): it wants to be over the fish once the fish is deeper than it by 0.06 and behind it once it is shallower by 0.06, and it changes side only while the fish's box covers none of its drawn pixels. A stand over the fish is drawn again after the fish, with its dark rim, only over the fish's own pixels, so nothing else in front changes. The fish's change of layer, a tap on the tank, the sound feed's touch and the snails behind a coral all read a coral's drawn pixels, by summed counts, rather than its box. Snails climb a coral's rock, dome or plate by its top, worked out once for each size and place, and pass behind thin stems. The fish's brain and body are unchanged: the coral is a wished thing it may go to look at.

**Keeping it.** A wished coral keeps `coral: { v: 1, type, planted }`; its `sprite` is the coral small at 28 pixels, which the "?" pages draw shrunk to their cells (a coral grown any smaller would have hardly a branch; where a page has more room it grows one at that size), which prices it as any wished thing is priced, and which builds that know no coral draw. Every load checks the field: a version or a type this build does not know is kept for a later build and the thing is drawn from its sprite; a field that is not a coral is dropped; a planting time that is not a number is dropped, and the coral grows from when the fish took it.

**Asking.** A coral is a detail of the decoration want (`Want.what = 'coral'`), rolled each hour after the four kinds of want, under its own hash, so every roll they made is as it was; its drive is half shyness and half curiosity, and none while a coral stands. It is met when a coral stands, and an empty offer offers "a coral". The question to Claude gains one answer, `coral`, one of the seven types or `none`, kept only as code checks it; without one, code reads the offer's words (staghorn, branch or antler; brain; table or plate; elkhorn; bubble; fan or gorgonian; pen or feather), and a plain "coral" or the library's coral drawing lets code pick a type by the thing's seed. Words such as table or bubble name a coral only beside the word coral. The question carries no number and no name, and stays within its length. The stand-in answers with the same words. DEV's handle in the built page (`sapitank.coral`) puts a coral of any type at any stage in the tank for checks and pictures.

**Open.** A coral regrown at a new size, when the tank is upgraded or the window or phone turns, comes out as another coral of the same type from the same seed, not the same one enlarged, because the branches grow in pixels. The fish does not yet roost in a branching coral at night, shelter under a table or plan a swim through a colony, and no middle mass lets it pass behind a whole colony; the report's ideas for those wait. Phone timings and identical pictures across browser engines were not measured.
