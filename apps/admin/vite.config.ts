import { envUrl, validateEnv } from '@sb/config/env';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { z } from 'zod';

import { onlyAdminTexts } from './admin-texts.ts';
import { contractProse } from './contract-prose.ts';

/** Settings of the development server, not of the app: see .env.example. */
const devServerEnv = z.object({
  API_PROXY_TARGET: envUrl({ protocols: ['http', 'https'] }).default('http://127.0.0.1:4000'),
});

export default defineConfig(({ mode }) => {
  // The shell's variables take precedence over apps/admin/.env.
  const { API_PROXY_TARGET } = validateEnv(devServerEnv, loadEnv(mode, import.meta.dirname, ''));
  // The admin reaches the API at /api on its own origin; the server forwards such requests.
  const proxy = {
    '/api': {
      target: API_PROXY_TARGET,
      rewrite: (path: string) => path.replace(/^\/api(?=\/|$)/, ''),
    },
  };

  return {
    plugins: [
      // Must run before the React plugin: it generates src/routeTree.gen.ts and splits each
      // route into its own chunk (engineering standards §7.1).
      tanstackRouter({
        target: 'react',
        autoCodeSplitting: true,
        quoteStyle: 'single',
        semicolons: true,
      }),
      react(),
      tailwindcss(),
      contractProse(),
      onlyAdminTexts(),
    ],
    server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
    preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy },
    // The manifest (dist/.vite/manifest.json) lists the chunks each entry loads; the pipeline
    // measures the initial JavaScript from it (`pnpm check:budgets`, NFR-PERF-05).
    build: { sourcemap: true, manifest: true },
  };
});
