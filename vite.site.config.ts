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
import { mkdirSync, writeFileSync } from 'node:fs';
import tank from './vite.config';
import { pixelFont } from './scripts/pixelFont';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** In development, /tank and /account are the built pages' addresses, as the server serves them. */
const pageRoutes: Plugin = {
  name: 'sapitank-page-routes',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const path = (req.url ?? '').split('?')[0];
      if (['/tank', '/account', '/passkey', '/privacy', '/support'].includes(path)) req.url = req.url!.replace(path, `${path}.html`);
      next();
    });
  },
};

// The pages are lettered in the game's own pixel font, made fresh from its glyphs on every build.
mkdirSync(at('./site/public/fonts'), { recursive: true });
writeFileSync(at('./site/public/fonts/pixel.otf'), Buffer.from(pixelFont()));

const API = 'http://localhost:8787';

export default defineConfig({
  root: at('./site'),
  base: '/',
  define: tank.define,
  plugins: [pageRoutes],
  build: {
    outDir: at('./dist/site'),
    emptyOutDir: true,
    rollupOptions: { input: { index: at('./site/index.html'), tank: at('./site/tank.html'), account: at('./site/account.html'), signin: at('./site/signin.html'), passkey: at('./site/passkey.html'), privacy: at('./site/privacy.html'), support: at('./site/support.html') } },
  },
  server: {
    port: 5174,
    host: true,
    fs: { allow: [at('.')] },
    proxy: { '/api': API, '/auth': API },
  },
});
