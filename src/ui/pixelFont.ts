/**
 * The game's 3x5 pixel font as a web font, for the HTML the pixel HUD cannot
 * draw (the sheets and the naming prompt), so they are lettered like the
 * menus. The font is made from the glyphs in src/render/font.ts by
 * scripts/pixelFont.ts and carried inside the page, so the single-file tank
 * and the sandbox have it with no file to fetch.
 */
import fontUrl from '../../site/public/fonts/pixel.otf?inline';

export const pixelFontCss = `@font-face { font-family: 'Aquarimo Pixel'; src: url(${fontUrl}) format('opentype'); font-display: block; }\n`;
