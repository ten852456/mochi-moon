import { defineConfig, loadEnv } from 'vite';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { siteFacts } from './src/web/landing/siteFacts';
import { wikiFacts } from './src/web/wiki/wikiFacts';
import { expandMedia } from './src/web/app/breakpoints';
import { withKeyedRpc } from './src/shared/chainRpc';

/** the game version (package.json) for the client: release notes and the "new version" banner */
const VERSION = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')).version as string;

const page = (p: string) => resolve(import.meta.dirname, 'src/web', p);

export default defineConfig({
  root: 'src/web',
  // __SITE__: what the landing page quotes from the game code (its browser bundle has no sim in it)
  // __WIKI__: the same for the wiki page (/wiki): every rule number and the game's own rule texts
  define: { __APP_VERSION__: JSON.stringify(VERSION), __SITE__: JSON.stringify(siteFacts()), __WIKI__: JSON.stringify(wikiFacts()) },
  // the media tokens of src/web/app/breakpoints.ts: `@media (--upright) and (--w-xl)` becomes the real query
  css: {
    postcss: {
      plugins: [{ postcssPlugin: 'mochi-media', AtRule: { media: (at) => void (at.params = expandMedia(at.params, at.source?.input.file)) } }],
    },
  },
  plugins: [
    {
      // /pick is the pick-and-place prototype (src/web/pick): dev only, not one of the built pages
      // dev only: /play, /admin, /wiki and /playtest (no trailing slash, query kept) are their pages, as the production server does;
      // without this Vite serves the landing page there (and the landing page sends /play?… back to /play)
      name: 'page-dirs',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url) req.url = req.url.replace(/^\/(play|admin|wiki|playtest|pick)(?=$|\?|#)/, '/$1/');
          next();
        });
      },
    },
    {
      // dev only: /chain.json with the keyed Solana RPC (SOLANA_RPC in .env.local, git-ignored), as the server does
      name: 'chain-rpc',
      configureServer(server) {
        const env = { ...loadEnv('development', import.meta.dirname, 'SOLANA_'), ...process.env };
        if (!env.SOLANA_RPC) return;
        server.middlewares.use((req, res, next) => {
          if (req.method !== 'GET' || req.url?.split('?')[0] !== '/chain.json') return next();
          res.setHeader('content-type', 'application/json');
          res.setHeader('cache-control', 'no-store');
          res.end(withKeyedRpc(readFileSync(page('public/chain.json'), 'utf8'), env));
        });
      },
    },
  ],
  server: {
    port: 5173,
    // note the trailing slash: '/api' alone would also capture the client's own /api.ts module
    proxy: {
      '/api/': `http://localhost:${process.env.API_PORT ?? 8787}`,
      // on-chain mode (tee): the MagicBlock TEE RPC through our origin (no CORS), same ?token= query
      '/tee': { target: 'https://devnet-tee.magicblock.app', changeOrigin: true, rewrite: (p) => p.replace(/^\/tee\/?/, '/') },
    },
  },
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    // five pages: the landing page (/), the game (/play), the back office (/admin), the wiki (/wiki) and the
    // playtest guide (/playtest)
    rollupOptions: {
      input: { main: page('index.html'), play: page('play/index.html'), admin: page('admin/index.html'), wiki: page('wiki/index.html'), playtest: page('playtest/index.html') },
      // perf pass: Phaser (~1.2 MB) in its own file, so a deploy only re-downloads the game's own code
      output: { manualChunks: (id) => (id.includes('node_modules/phaser') ? 'phaser' : undefined) },
    },
    chunkSizeWarningLimit: 1600,
  },
});
