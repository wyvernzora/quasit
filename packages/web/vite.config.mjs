import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// The page calls the API on the server's own origin, so the development server forwards those paths to a local one.
const api = 'http://127.0.0.1:8081';
const proxied = ['/runs', '/files', '/check', '/contracts', '/commit', '/settings', '/tasks'];

export default defineConfig({
  root: 'src',
  base: '/ui/',
  plugins: [tailwindcss()],
  // One bundle, mostly CodeMirror's languages, served from the same machine.
  build: { outDir: '../dist/page', emptyOutDir: true, chunkSizeWarningLimit: 1024 },
  server: { proxy: Object.fromEntries(proxied.map((path) => [path, api])) },
});
