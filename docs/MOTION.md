# How the fish's movement has changed

This is the record of every change to the way the fish moves and is drawn moving, from the first playable build on 3 December 2026 to 8 December 2026. The body is a chain of forty joints that follows the head; the brain chooses what the head does; the view model decides how the chain is drawn. Each entry names the commit, says what we saw, what we changed and, where we measured it, what the measurement showed.

## Version 0: the first prototype (3 December, 8901ffe)

The fish had a forty-joint spine with a springy body that relaxed each joint toward the segment before it, burst-and-glide swimming, and wall avoidance. Behaviour was chosen by score from drives and personality, with habituation so that no act dominated: cruise, rest, investigate, forage, eat, beg at learned feeding times, hide, greet, follow, ride bubbles, pace the glass, sulk, surface and startle. The fish swam in one plane in front of the glass, and reversed by looping round in front of it.

## Depth and the flip turn (4 December, 3f81bbd)

We gave the tank a shaded back layer the fish could swim into, and replaced the loop with a turn through the depth: the fish shrinks through stepped views to end-on, mirrors its body about a pivot, and comes out facing the other way. It could also fin backwards to a spot just behind it. The first rock became a cave at the back, which the fish chose from its drives and turned into.

## Turns that stay in the glass (4 December, 0da7606, 0c07ffe, a985f5a, 68ddc8b)

A fish leaving its hole jumped when its first move needed a turn, and flip turns hopped sideways at the back and near the side glass. We fixed the jump, and then rebuilt how a big fish picks its pivot at a side glass: it forecasts its own body as it will be when end-on, the way it makes to the turn's middle and the bend it shakes out, and picks the first pivot about which that body fits inside the glass, so the turned body sits just inside the glass it turned at and the snout lands as far from the other glass as it can. Behemoth glass bumps on the 225-pixel tank fell from 368 to 284 over fifteen seeded runs.

Holding still to show the owner something became a way of moving in its own right: the fins brake the fish where it is, it levels out and straightens behind its snout while side-on, and it keeps its shape once it faces you, so the end-on fish no longer glided. A yes stops side-on, faces you and bobs through two dips of two to four pixels, and a dip goes no lower than the floor lets the snout.

The forecast of a turn's end-on body stepped by the frame's dt, and the first frame of a page can last no time at all, so a fish that began a turn on it looped forever and froze the tab. The forecast now steps at least 1/120 of a second and at most 480 times.

## The curling problem (4 December, 56132d0, 666225e)

An adult was folded back past ninety degrees for about twenty-four seconds in every minute, and doubled on itself for twelve; a resting fish was folded in nine frames of ten. We found two causes. The spine relaxed each joint toward the segment before it after that segment had already moved, which passed the bend down the body instead of taking it out, so a still body stayed coiled. And a head that moved back into its body, as when the fish finned backwards, pushed the spine like a rope and buckled it.

The first fix uncoiled a slow fish from the snout, which swung the body round a fixed head. The second, which stands today, is the snake model. Swimming, the body follows the path its head takes. The head turns only as it goes, along a curve no tighter than about a third of its length, so it cannot spin where it is and drag the body into coils. Come to a halt, the fish straightens about its middle, head and tail both moving, briskly when small and slowly when big, and levels out as a whole; a body folded past a right angle straightens even while it moves. A head moving back carries the whole body with it. Once turned round, a fish keeps its way until it has gone most of a body length.

Snout-to-tail bend for a juvenile and an adult went from a median of 40 and 112 degrees, often 180, to a median of 15 and 25, never over 120. Reversals before moving half a body length fell to 0.3 and 0.9 a minute, and the spiral check found no circles at any stage. These two numbers, the fold and the turn on the spot, became the limits every later behaviour is held to.

## Bursts, the cursor, snails, the bubble stream and gravel (6 December, 5022dd8, a1d6606, ebed305, 3719307, 11c63c8)

A lively, playful fish dashes, turns sharply and dashes again, most often after a meal or when the owner arrives. Its practised speed sets how fast it goes and its agility how sharply it turns, and the turn at speed never exceeds a bound set by speed over length, which keeps a body following its head under about seventy degrees of bend. Measured over forced bursts at every stage, the fold stayed within what ordinary swimming shows.

On a computer the fish responds to a mouse cursor resting in the water: a bold fish comes up to a still cursor and looks at it, a playful one chases a moving one in short bursts, a shy one backs off and watches from the back. A curious fish goes to watch a snail from a short distance, arriving on its own side so that it faces the snail without turning or backing, and a bold, playful one nudges it. The bubble stream became a current that lifts a fish whose snout is in it, carrying the whole fish so that its shape does not change, and a playful fish learns to ride it to the surface. A foraging fish carries specks of gravel to its favourite spot and builds mounds there. Every one of these moves is an ordinary steer under the turning rules of the snake model.

## The leap (6 December, 0792af0)

A practised, bold, playful fish may leap, by day, at most three times a day. It climbs on a slant to a little under the surface, bursts up at it, and leaves the water on an arc launched at under forty degrees, so that a long body bends by no more than a right angle over it. In the air the body is held stiff and follows its head; back through the surface it dives on and away.

## Toys and the bottle (6 December, 6641654, 94d560c, f451f90, f86d29a, c0b6ff3, 165929e)

The toy behaviour drives the fish in lessons and games. It comes at the ball from the side away from the goal and nudges it on without overtaking it; it lines up well before the hoop, meets it level, and goes round over the ring for the next lap; it waits a little way off the bell, facing it. It reaches a toy behind it by swimming on and coming round through the depth, and one that has just turned swims on before turning again, so that it never turns on the spot.

Four fixes followed from watching it. A fish far below a toy was asked for a point almost straight above it and hung there; it now climbs on a slant and turns for the point near its height, and a body bent past about seventy-seven degrees swims on level first and lets the body straighten behind it. A treat drops a third of the fish's length ahead, where it swims on to it instead of lunging, and the hoop is nosed low on the near side of its ring. A fish that turned just past the hoop was carried back through the ring by the turn itself; it now swims on three quarters of its length past the ring before turning. On a phone's narrow tank the ball rested far above the goal and the line-up point lay beyond the glass; the ball now rests a little above the goal's mouth and the fish lines up only as far back as the glass allows.

The fish goes to the bottle round the open water off its mouth and comes in from the side, facing the cork, turning through the depth rather than finning backwards a long way; near the cork it holds still and its snout settles onto it. Over thirty-six visits from fry to behemoth, none folded past the limit, and under one frame in a hundred passed a right angle.

## Sleep and the bottle's glass (6 December, 41a51c4, 101d0d9)

A fish that fits its home goes into it to rest whenever night falls and sleeps there until morning. Measured at night, a fish that fits bent less than before, and a behemoth stayed within its range. A fish in the front water that swims deeper than the bottle is drawn behind it, showing through its glass, and it changes side only while clear of the bottle, so that it never jumps across it in plain view.

## Where the fish is when the page opens (7 December, af8d665, 2c69b5b)

Coming back to the tank from another page, the owner sometimes found the fish under the gravel. The page lays itself out over its first frames and the tank's geometry changes with it, and the fish had kept a pixel position given under the earlier geometry. When the geometry changes the fish now keeps its place in the water as a share of it, joints and all, and a fish found under the floor or beyond the glass by half its length is carried back whole.

A fish created on return had been placed at the gravel facing straight up, so its body was laid down into the gravel and it stood on its head until it swam off. It is now created level, facing the nearer glass, in the upper two thirds of the water; at night, or on edge, it is found asleep in its home; a hatchling still starts where its egg lay.

## The floor rule, in the drawing only (7 December, 5771dee, 388a26a)

The body is laid behind the head along its heading, so a fish pitching up from the floor had its trunk and tail laid through the gravel: in a run of an adult some part of it lay under the floor in 23 per cent of frames, by up to 63 pixels. We tried fixing this in the simulation first, by bending and by lifting, and both broke the swimming: the bend put the fold past a right angle in a quarter of frames, and the lift brought back turns on the spot. The fix that stands is in the drawing. The snout may lie on the gravel; behind it the limit climbs a segment a joint, and any joint that would lie under turns the rest of the body up about the joint before it, by at most 0.3 radians a joint. No drawn joint is under the floor over the same runs, and the body the brain steers is untouched, so every swimming measure is as it was.

The rule then bent the body up joint by joint until a fish under the floor stood vertical on its head. It may now turn the body up only until it lies 0.7 radians from level, counted from the pitch the body already has, and whatever is still under the floor is lifted whole. With the same change the screen's shorter side shows at least three body lengths, in steps of thirty tank pixels, so the view draws back from a grown fish as it grows.

## The view model (7 December, 6b08ef0, dad92b2, 6f476ce, 1645647, ce94bac, c9c3a08, 4923d24)

A change of layer had read as a step in size behind a flat three-quarter view, and a turn on a slant was squeezed along the screen's x axis. The view model foreshortens the drawn spine along the body's own heading about the pivot, reads an approach angle from the body's depth speed against its planar speed, composes it with the turn's stepped views, and tilts the end-on drawing with the heading. The drawn size keeps its three steps with no lag, so the body's mirror pivot and every swimming metric are unchanged frame for frame. A lab page draws one fish large through the real renderer with every parameter on a slider.

A fish coming toward you was drawn with the same body as one going away. The view gained perspective along the body: each joint is drawn larger as it comes nearer, held between 0.55 and 1.6, so the head and eye grow coming toward you and the tail grows going away. A crossing to the front then looked squashed, because the body was flattened by the full cosine of the yaw while the head widened, so each direction got its own set of parameters, and the front's set takes less foreshortening and less perspective. The body had been foreshortened about its pivot a third of the way back, so when the view stepped back to side-on at the end of a crossing the head lurched forward; while the approach leads the view the projection is now anchored at the head, which is the end that has arrived. The owner tuned the front set by hand in the lab, and those values are the defaults.

We also built and measured a turn through five views instead of four. It made a full-grown fish fold worse, 23 per cent of frames past a right angle against 12.7, so it was not shipped.

## The end-on drawing (7 December, 6d4a70f, 49ab2f2)

Seen end-on, the fish is tilted with its heading only while it moves or turns; at rest in its home, or holding still to show the owner something, it hangs straight. From the front the eyes are two small half-moon bumps standing just proud of the head's outline, and the head is drawn open, a thin rim with a few dots inside and the pectoral fins spread in proportion to it. From behind the tail fin shows edge-on as one thin line standing up the screen, swaying left and right with the tail's beat.

## Posture (8 December, 241959b)

A big fish in a small tank steers almost without pause, and the body followed the path the head had taken, so after every rise or dive the rear still lay along the old line and hung toward the gravel. Stiffening the simulated spine did little, because new bends are laid at the head every frame. From the adult length the body is now drawn arcing from the line of its heading, each segment allowed at most its share of a small cap off that line and the rest of the body turned about the joint before it when it would hang further. The posture is let go as a turn through the depth begins, the body flexing into the turn so that the mirrored fish does not hop, and taken up again once the fish swims on. The rear third's angle off the heading at the ninetieth percentile fell from 61 to 22 degrees for an adult and from 81 to 22 for a behemoth, with the simulated body untouched.

## The measures we hold every change to

Three gitignored scripts under `scripts/review-tmp/life` run seeded minutes of swimming without a browser. `metrics.ts` reports the fold (the largest bend of the spine from the snout's heading), the share of frames past a right angle, reversals a minute and reversals before the middle has moved half a body length. `floor.ts` reports drawn joints under the floor and drawn kinks past sixty degrees. `posture.ts` reports the rear third's angle off the heading and the drawn pivot's hop from frame to frame. The motion tests in `tests/motion.test.ts` and `tests/teachMotion.test.ts` hold every behaviour that drives the fish, from bursts to lessons to the bottle, to the fold and turn-on-the-spot limits that the snake model set.
