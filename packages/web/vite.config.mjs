import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// The page calls the API on the server's own origin, so the development server forwards those paths to a local one.
const api = 'http://127.0.0.1:8081';
const proxied = [
  '/runs',
  '/files',
  '/check',
  '/contracts',
  '/commit',
  '/draft',
  '/history',
  '/settings',
  '/tasks',
  '/workflows',
  '/server',
  '/secrets',
  '/v2',
];

// The fonts are under the SIL Open Font License, whose text goes with every copy of them.
const fonts = ['hanken-grotesk', 'jetbrains-mono'];
const fontLicenses = {
  name: 'font-licenses',
  generateBundle() {
    for (const font of fonts) {
      const path = fileURLToPath(import.meta.resolve(`@fontsource-variable/${font}/LICENSE`));
      this.emitFile({
        type: 'asset',
        fileName: `assets/${font}-LICENSE.txt`,
        source: readFileSync(path),
      });
    }
  },
};

export default defineConfig({
  root: 'src',
  base: '/ui/',
  plugins: [tailwindcss(), fontLicenses],
  // One bundle, mostly CodeMirror's languages, served from the same machine.
  build: { outDir: '../dist/page', emptyOutDir: true, chunkSizeWarningLimit: 1024 },
  server: { proxy: Object.fromEntries(proxied.map((path) => [path, api])) },
});
