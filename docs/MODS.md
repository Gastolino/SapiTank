# Mods: what an owner may ask for, and what the tank can do with it

A mod is what a wished decoration or thing does in the tank besides how it looks. When the owner offers something, Claude, as the fish's mind, describes its behaviour in a fixed vocabulary of data; code checks every word, holds every number to its range and drops anything it does not know. Nothing Claude writes is run as code. Mods are on only in a build made with `MODS=1`, which is the prototype; the site and its server never turn them on.

This record sets out the vocabulary as it stands, the limits that keep a mod from harming the fish or the game, a catalogue of the kinds of thing owners are likely to offer with what each becomes, and what lies outside the vocabulary today.

## The vocabulary

| Part | What it does | Range |
|---|---|---|
| `motion` | The thing moves by itself: `bob`, `sway`, `spin`, `pulse`, `drift` (to and fro along its layer) | speed 0 to 1 |
| `glow` | A soft dithered light round it, brighter by night | 0 to 1 |
| `bubbles` | Bubbles rising from its top | 0 to 1, up to three a second |
| `current` | It moves the water, carrying the fish and the food near it: `up`, `down`, `left`, `right`, `away`, `toward` | strength 0 to 1 |
| `particles` | Specks in the water: `snow` or `rain` falling from the surface about it, `sparkle` twinkling round it | amount 0 to 1 |
| `feeds` | Lets out a crumb of food every so many minutes | 10 to 240 minutes |
| `appeal` | Below 0 the fish keeps away from it; above 0 it calls the fish over now and then | -1 to 1 |
| `calm` | Near it the fish grows calmer, or uneasy | -1 to 1 |
| `cleans` | It keeps the water clean, as a filter does | 0 to 1 |
| `grows` | It feeds the plants, as a fertiliser does | 0 to 1 |
| `rules` | Up to four rules: when something happens, it does something for a few seconds | see below |

A rule has a `when`, a `then` and how many `seconds` the effect lasts, 1 to 20; after it fires it rests for its seconds and three more, so nothing flickers.

- **When:** `near` (the fish comes near it), `touch` (the fish touches it), `tap` (the owner taps it), `night` (the light goes out), `day` (the light comes on), `feeding` (food falls), `every` (on a clock, every 10 to 600 seconds).
- **Then:** `glow`, `bubbles`, `spin`, `jump`, `flash`, `sparkle`, `snow`, `sound` (its own sound preset), `dim` (the tank darkens for a moment), `feed` (a crumb), `pearl` (a pearl for the owner), `clean` (a quick freshening of the water), `call` (the fish comes to look), `scare` (the fish darts off).

## The limits

- **Food:** crumbs from all modded things together are capped at six a day, so a feeder cannot overfeed the fish or foul the water.
- **Pearls:** one a day from all modded things together, so a treasure chest cannot break the game's economy.
- **Cleaning:** a continuous clean counts as one filter at most however many things clean, and one-off cleans are capped at three a day, so the owner still has to change the water.
- **The fish:** a scare is a startle the fish already knows, a call is the curious look it already gives a tap, and calm moves stress by at most a tenth an hour. A fish asleep, eating, playing or in its hole is left alone.
- **Privacy:** Claude describes the thing from the owner's words alone; the fish's private numbers are never sent and a mod cannot read them.
- **Safety:** Claude already refuses offers that are cruel, harmful or frightening, so a "poison bottle" or a "fish hook" never becomes a thing at all.

## What owners are likely to ask for

The catalogue below groups the offers by what the owner wants from the thing, and gives the mod a sensible mind would describe. Each row is expressible with the vocabulary above.

### Light and atmosphere

| Offer | Mod |
|---|---|
| lava lamp | glow, slow sway, calm |
| lighthouse | glow; flashes at nightfall; glows when the fish comes near |
| fairy lights, string of lights | sparkle, glow; flashes when tapped |
| moon, night light | glow by night; dims the tank when tapped |
| disco ball | spin, sparkle; flashes every minute |
| candle, lantern | glow, gentle sway |
| glowing mushroom | glow; pulses when the fish touches it |

### Moving water

| Offer | Mod |
|---|---|
| volcano, geyser | bubbles, current up; bubbles when tapped |
| fan, propeller, wave maker | spin, current sideways |
| whirlpool | spin, current toward |
| air pump, bubbler | bubbles, current up |
| waterfall | particles rain, current down |
| octopus, kraken | sway, current away |

### Food and care

| Offer | Mod |
|---|---|
| automatic feeder, food dispenser | feeds every 30 to 60 minutes; feeds when tapped; draws the fish |
| clam, oyster | lets out a crumb when tapped; jumps |
| filter, cleaner, sponge | cleans |
| cleaner shrimp ornament | cleans a little; bobs |
| fertiliser, driftwood, plant food | grows |
| UV lamp | cleans (keeps algae down), glow |

### Play and surprise

| Offer | Mod |
|---|---|
| treasure chest | sparkles; bubbles and gives a pearl when the fish touches it; jumps when tapped |
| jack in the box | jumps when tapped; scares the fish when tapped |
| spinning top, windmill, pinwheel | spin |
| trampoline, spring | jumps when the fish touches it |
| piñata | jumps and lets out a crumb when the fish touches it |
| magic hat | sparkles when tapped; bubbles |
| snow globe | snow when tapped |
| bell, gong | calls the fish when tapped; sounds when tapped |
| cuckoo clock | jumps and sounds every few minutes |

### Calm and company

| Offer | Mod |
|---|---|
| zen garden, pagoda, buddha statue | calm, faint sparkle |
| hammock, bed | calm; draws the fish |
| friend fish ornament, mirror | draws the fish; sways |
| music box | sounds when tapped; spins while it plays |
| wind chime | sounds every few minutes; sways |

### Weather and seasons

| Offer | Mod |
|---|---|
| snow machine, winter | snow |
| rain cloud | rain; dims the tank every few minutes |
| sun | glow; gives a pearl at daybreak |
| christmas tree | sparkle, glow at night |
| fireworks | sparkle and flash every minute; flashes at nightfall |
| pumpkin, jack o lantern | glow at night; scares the fish when tapped |

### Fright and challenge

| Offer | Mod |
|---|---|
| shark ornament, monster, skull | keeps the fish off; unsettles it; scares it when it comes near |
| scarecrow | keeps the fish off |
| haunted ship | glow at night; scares the fish now and then |

A fright is the owner's choice and the fish's to dislike: Claude's judgement still decides whether the fish takes a frightening thing at all, and a shy fish usually turns it down.

## Beyond the vocabulary

Some requests are natural and cannot be expressed today. Each would need a new part of the vocabulary, with its own limits, before Claude could describe it.

| Owner asks for | What it would need |
|---|---|
| a portal, a teleporter | A second linked thing, and a way to move the fish between them without breaking its body; the movement rules make this the hardest. |
| a friend fish that lives | A second fish is a second animal with the fish's whole body and mind; the companions below are the small animals the tank can hold. |
| paint the fish, make it faster, give it a hat | Changing the fish itself; its look comes from its genome and its care by design, so this would cut against how the fish grows. |
| a heater, a thermometer | The water's temperature exists but the simulation does not act on it yet; a heater would be decoration until it does. |
| a game: a racetrack, a maze, a ball pit | Games are their own kind with their own parts (the teaching games); a mod could hand over to them, but the game parts would have to grow first. |
| a radio that plays my playlist, a screen with my photos | The smart things already do this outside mods, and a mod can sit on top of them; anything that reaches the owner's own accounts goes through the smart things, never a mod. |
| change the day length, make it always night | World rules shared by every tank and by the server's catch-up; a mod could dim the light for a moment, but changing the clock would change the fish's sleep and the owner's care. |
| something that grows over days | A mod with stages, as the corals have; the vocabulary has no memory of age yet. |

## Companions and live food

Beside mods, an offer may now bring a small animal to live in the tank, or a food that is alive. Claude chooses from a fixed list; code checks it as it checks a mod.

| Part | What it is | Range |
|---|---|---|
| `companion` on a decor | `animal`: `crab` (scuttles sideways along the gravel; a bold one raises its claws at the fish), `shrimp` (picks at the gravel, hops off when startled), `starfish` (creeps slowly over the floor and the glass), `beetle` (a diving beetle: swims, and goes up for air now and then), `strider` (a water strider skating in darts on the surface), `seahorse` (drifts upright and clings to the plants); `temper` shy, bold or busy; `diet` algae, leftovers or none; `count` 1 to 3 | |
| `live` on a food | `worm` (sinks wriggling, then wriggles on the gravel), `larva` (wriggles up to the surface and down again), `flea` (hops about as it sinks, as daphnia), `fly` (floats twitching on the surface) | |

- **Releasing:** a companion is let into the tank from its "?" page, not placed; it goes where it likes. The owner pays its price the first time; one that has died can be let in again for nothing.
- **Room:** companions share the snails' room for small creatures, so the first tank holds six in all, snails included, and a bigger tank more.
- **Living:** each eats by its diet, starves after four days without it and dies, and the owner is told; one that eats nothing lives on as long as the tank does. Their lives run in the world's own code, so they go on while the owner is away.
- **The fish:** a curious fish watches companions as it watches snails, a bold one nudges them, and they dart off, or a bold crab stands its ground. A companion is a friend and is never eaten.
- **Live food:** it dodges the fish's snout in short jerks, so the fish hunts it, and is eaten as food is; what is not eaten burrows into the gravel, hatches or flies away, and never fouls the water as flakes do.

## How to read a mod in the sandbox

In the prototype, the owner offers a thing on a "?" page; when it is placed, a line says what it does ("THE TREASURE CHEST SPARKLES, BUBBLES WHEN THE FISH TOUCHES IT, GIVES A PEARL WHEN THE FISH TOUCHES IT, JUMPS WHEN YOU TAP IT"). Where Claude cannot be reached, the offline stand-in gives library things plausible mods by their names, so the sandbox can be tried without it.
