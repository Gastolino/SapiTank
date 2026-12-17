import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
const commit = (() => {
  try {
    // "-dirty" marks a build made from uncommitted changes, so a report names the code that ran.
    return execSync('git describe --always --dirty', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'unknown';
  }
})();

// BENCH=1 builds the movement bench (bench.html: versions of the fish overlaid, with the live fish's
// settings) into dist/bench, apart from the tank's build, so nothing of it reaches the game.
const bench = process.env.BENCH === '1';

export default defineConfig({
  // Relative asset paths, so the built tank runs from any folder or static host.
  base: './',
  build: bench ? { outDir: 'dist/bench', rollupOptions: { input: fileURLToPath(new URL('./bench.html', import.meta.url)) } } : {},
  // Build identifiers for the developer report.
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_ID__: JSON.stringify(commit),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    // SANDBOX=1 builds the sandbox: a tank whose fish is already grown (npm run build:sandbox).
    __SANDBOX__: JSON.stringify(process.env.SANDBOX === '1'),
    // MODS=1 turns on mods, wished things that do more than look (see src/world/mods.ts): the prototype, not the site.
    __MODS__: JSON.stringify(process.env.MODS === '1'),
  },
  server: { host: true, port: 5173 },
  // Only the project's own tests; reviews keep scratch copies of older code under scripts/.
  test: { globals: true, environment: 'node', include: ['tests/**/*.test.ts'] },
});
