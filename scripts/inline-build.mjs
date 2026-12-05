// Inlines the built script into dist/single/index.html, so the tank runs as
// one self-contained file (for sandboxed viewers and for sharing by file).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// Arguments: the build folder and the file to write (dist and dist/single/index.html by default).
const [from = 'dist', to = 'dist/single/index.html'] = process.argv.slice(2);
const html = readFileSync(`${from}/index.html`, 'utf8');
const tag = html.match(/<script type="module" crossorigin src="\.\/assets\/([^"]+)"><\/script>/);
if (!tag) throw new Error('The built page has no module script tag to inline.');
const js = readFileSync(`${from}/assets/${tag[1]}`, 'utf8').replace(/<\/script/gi, '<\\/script');
// Replacer functions, so a '$&' or '$1' in the code is not read as a replacement pattern.
const out = html.replace(tag[0], () => '').replace('</body>', () => `<script type="module">\n${js}\n</script>\n  </body>`);
mkdirSync(dirname(to), { recursive: true });
writeFileSync(to, out);
console.log(`${to}: ${(out.length / 1024).toFixed(1)} KB`);
