// The demo page of the card (demo/), a developer tool. It builds nothing: the
// card bundle comes from vite.config.ts alone.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import manifest from '../custom_components/roborock_dashboard/manifest.json' with { type: 'json' };

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  root: path('demo'),
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  define: { __CARD_VERSION__: JSON.stringify(manifest.version) },
  server: {
    host: '127.0.0.1',
    port: 5180,
    strictPort: true,
    // The card sources and the shared websocket examples, and nothing else.
    fs: { allow: [path('.'), path('../tests/fixtures/websocket')] },
  },
});
