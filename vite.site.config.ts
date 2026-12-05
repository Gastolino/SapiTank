/**
 * Builds the site: the landing page, the tank and the account page, served by
 * the server (npm run build:site, then npm start). In development, run the
 * server (npm run dev:server) and this (npm run dev:site), and open
 * http://localhost:5174 with BASE_URL=http://localhost:5174 set for the server
 * so sign-in links come back here.
 */
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import tank from './vite.config';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** In development, /tank and /account are the built pages' addresses, as the server serves them. */
const pageRoutes: Plugin = {
  name: 'sapitank-page-routes',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const path = (req.url ?? '').split('?')[0];
      if (path === '/tank' || path === '/account') req.url = req.url!.replace(path, `${path}.html`);
      next();
    });
  },
};

const API = 'http://localhost:8787';

export default defineConfig({
  root: at('./site'),
  base: '/',
  define: tank.define,
  plugins: [pageRoutes],
  build: {
    outDir: at('./dist/site'),
    emptyOutDir: true,
    rollupOptions: { input: { index: at('./site/index.html'), tank: at('./site/tank.html'), account: at('./site/account.html') } },
  },
  server: {
    port: 5174,
    host: true,
    fs: { allow: [at('.')] },
    proxy: { '/api': API, '/auth': API },
  },
});
