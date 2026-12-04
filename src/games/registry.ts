import { BubbleTap } from './bubbleTap';
import type { GameInfo } from './types';

/**
 * The games the owner can start. Taught games will join this list once the
 * fish's mind can learn them; their entries are shown as locked until then.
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
    blurb: 'LATER, YOU WILL TEACH YOUR FISH GAMES OF YOUR OWN.',
    available: false,
    create: () => {
      throw new Error('Taught games arrive with the mind layer.');
    },
  },
];
