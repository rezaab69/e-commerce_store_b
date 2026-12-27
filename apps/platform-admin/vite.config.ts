import { envUrl, validateEnv } from '@sb/config/env';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { z } from 'zod';

/** A setting of the development server, not of the app: see .env.example. */
const devServerEnv = z.object({
  API_PROXY_TARGET: envUrl({ protocols: ['http', 'https'] }).default('http://127.0.0.1:4000'),
});

export default defineConfig(({ mode }) => {
  const { API_PROXY_TARGET } = validateEnv(devServerEnv, loadEnv(mode, import.meta.dirname, ''));
  // The console reaches the API at /api on its own origin, as in every deployment.
  const proxy = {
    '/api': {
      target: API_PROXY_TARGET,
      rewrite: (path: string) => path.replace(/^\/api(?=\/|$)/, ''),
    },
  };
  return {
    plugins: [
      // Must run before the React plugin: it generates src/routeTree.gen.ts.
      tanstackRouter({
        target: 'react',
        autoCodeSplitting: true,
        quoteStyle: 'single',
        semicolons: true,
      }),
      react(),
      tailwindcss(),
    ],
    server: { host: '127.0.0.1', port: 5174, strictPort: true, proxy },
    preview: { host: '127.0.0.1', port: 4174, strictPort: true, proxy },
    build: { sourcemap: true },
  };
});
