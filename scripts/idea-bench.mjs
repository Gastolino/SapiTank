// Builds the idea bench (src/lab/ideaBench.*) into one HTML file, dist/idea-bench/index.html,
// with the game's own code bundled in and the pixel font inlined. Run `npm run build:site` first:
// the font is generated there.
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const out = await build({ entryPoints: ['src/lab/ideaBench.ts'], bundle: true, format: 'iife', minify: true, write: false, target: 'es2020' });
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const font = readFileSync('site/public/fonts/pixel.otf').toString('base64');
const html = readFileSync('src/lab/ideaBench.html', 'utf8').replace('__FONT__', () => font).replace('__BUNDLE__', () => js);
mkdirSync('dist/idea-bench', { recursive: true });
writeFileSync('dist/idea-bench/index.html', html);
console.log(`dist/idea-bench/index.html, ${Math.round(html.length / 1024)} KB`);
