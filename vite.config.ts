import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths, so the built tank runs from any folder or static host.
  base: './',
  server: { host: true, port: 5173 },
  test: { globals: true, environment: 'node' },
});
