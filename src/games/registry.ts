import { BubbleTap } from './bubbleTap';
import type { GameInfo } from './types';

/**
 * What the PLAY page offers besides the games taught to the fish: Bubble Tap, and the page where
 * the owner makes games and teaches them (src/world/teach.ts, src/games/toys.ts). A taught game
 * joins the PLAY page itself once the fish is getting it.
 */
export const GAMES: GameInfo[] = [
  {
    id: 'bubble-tap',
    title: 'BUBBLE TAP',
    blurb: 'POP THE BUBBLES BEFORE THEY REACH THE SURFACE. YOUR FISH PLAYS TOO.',
    available: true,
    create: (_g, playfulness, skin) => new BubbleTap(playfulness, skin ?? null),
  },
  {
    id: 'taught',
    title: 'TEACH A GAME',
    blurb: 'MAKE A GAME WITH A BALL, A HOOP OR A BELL, AND TEACH IT TO YOUR FISH WITH TREATS IN SHORT LESSONS.',
    available: true,
    page: true,
  },
];
