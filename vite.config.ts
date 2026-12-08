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

// LAB=1 builds the fish lab (fishlab.html, a developer's page for the fish's view model) into
// dist/fishlab, as its own build after the tank's: a second input in one build would split the
// code they share into a chunk, which the single-file tank cannot inline, so the lab is built
// apart and nothing of it reaches the game's bundle (npm run build:lab; npm run build runs both).
const lab = process.env.LAB === '1';
// THEATRE=1 builds the movement scenario page (theatre.html) into dist/theatre the same way.
const theatre = process.env.THEATRE === '1';

export default defineConfig({
  // Relative asset paths, so the built tank runs from any folder or static host.
  base: './',
  build: lab
    ? { outDir: 'dist/fishlab', rollupOptions: { input: fileURLToPath(new URL('./fishlab.html', import.meta.url)) } }
    : theatre
      ? { outDir: 'dist/theatre', rollupOptions: { input: fileURLToPath(new URL('./theatre.html', import.meta.url)) } }
      : {},
  // Build identifiers for the developer report.
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_ID__: JSON.stringify(commit),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    // SANDBOX=1 builds the sandbox: a tank whose fish is already grown (npm run build:sandbox).
    __SANDBOX__: JSON.stringify(process.env.SANDBOX === '1'),
  },
  server: { host: true, port: 5173 },
  // Only the project's own tests; reviews keep scratch copies of older code under scripts/.
  test: { globals: true, environment: 'node', include: ['tests/**/*.test.ts'] },
});
