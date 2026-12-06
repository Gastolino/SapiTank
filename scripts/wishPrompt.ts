/**
 * Prints the question a wish puts to Claude for an offer, and its length, for
 * checking what Claude is shown: the library, the style guide and the examples
 * chosen for the offer.
 * Usage: npx vite-node scripts/wishPrompt.ts "a sushi" [food|decor|game|thing]
 */
import { buildWishPrompt } from '../src/mind/wish';
import type { WishKind } from '../src/world/types';

const words = process.argv[2] ?? 'a sushi';
const page = (process.argv[3] as WishKind | undefined) ?? null;
const prompt = buildWishPrompt({ words, page, fish: { stage: 'juvenile', temperament: ['curious'], now: [], today: 'it has taken nothing new today' }, owned: [], wanted: null });
console.log(prompt);
console.log(`\n${prompt.length} characters`);
