import { defineConfig } from 'vitest/config';
// The manifest is the single source of truth for the version.
import manifest from '../custom_components/roborock_dashboard/manifest.json' with { type: 'json' };

export default defineConfig(({ command }) => ({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  define: {
    __CARD_VERSION__: JSON.stringify(manifest.version),
    ...(command === 'build' ? { 'process.env.NODE_ENV': JSON.stringify('production') } : {}),
  },
  build: {
    // The integration serves the bundle built into this folder (git-ignored;
    // CI and the release workflow build it).
    outDir: '../custom_components/roborock_dashboard/frontend',
    emptyOutDir: false,
    // The licences of the bundled packages ask for their notices in every copy;
    // this file ships with the bundle (checked by check-licenses.mjs).
    license: { fileName: 'roborock-dashboard-card.licenses.md' },
    lib: {
      entry: 'src/main.tsx',
      name: 'RoborockDashboardCard',
      fileName: () => 'roborock-dashboard-card.js',
      formats: ['es'],
    },
    rolldownOptions: {
      // Library mode keeps whitespace in ES output; Home Assistant loads this file
      // directly, so minify it fully.
      output: { codeSplitting: false, minify: true },
    },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    globals: true,
    setupFiles: ['src/testing/setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/globals.d.ts'],
      reporter: ['text'],
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 },
    },
  },
}));
