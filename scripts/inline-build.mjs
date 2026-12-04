// Inlines the built script into dist/single/index.html, so the tank runs as
// one self-contained file (for sandboxed viewers and for sharing by file).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const html = readFileSync('dist/index.html', 'utf8');
const tag = html.match(/<script type="module" crossorigin src="\.\/assets\/([^"]+)"><\/script>/);
if (!tag) throw new Error('The built page has no module script tag to inline.');
const js = readFileSync(`dist/assets/${tag[1]}`, 'utf8').replace(/<\/script/gi, '<\\/script');
// Replacer functions, so a '$&' or '$1' in the code is not read as a replacement pattern.
const out = html.replace(tag[0], () => '').replace('</body>', () => `<script type="module">\n${js}\n</script>\n  </body>`);
mkdirSync('dist/single', { recursive: true });
writeFileSync('dist/single/index.html', out);
console.log(`dist/single/index.html: ${(out.length / 1024).toFixed(1)} KB`);
