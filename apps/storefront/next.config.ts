import { fileURLToPath } from 'node:url';

import type { NextConfig } from 'next';

const config: NextConfig = {
  // Workspace packages publish TypeScript source; Next.js compiles them (engineering standards §3).
  transpilePackages: [
    '@sb/api-client',
    '@sb/config',
    '@sb/contracts',
    '@sb/core',
    '@sb/i18n',
    '@sb/telemetry',
    '@sb/theme-atelier',
    '@sb/theme-base',
    '@sb/theme-bazaar',
    '@sb/theme-boutique',
    '@sb/theme-sdk',
  ],
  // The Valkey client of the shared cache (P3-WP9) runs as Node.js loads it, not bundled.
  serverExternalPackages: ['ioredis'],
  poweredByHeader: false,
  // The curated fonts' files are named after their content (P3.8.5): an address never changes.
  headers: () =>
    Promise.resolve([
      {
        source: '/fonts/:file*',
        headers: [{ key: 'cache-control', value: 'public, max-age=31536000, immutable' }],
      },
    ]),
  reactStrictMode: true,
  // The container image (apps/storefront/Dockerfile) runs the self-contained server that
  // `output: 'standalone'` writes to .next/standalone. Other builds skip it: on Windows it needs
  // the right to create symbolic links. Tracing starts at the repository root, so the workspace
  // packages are included.
  ...(process.env.STOREFRONT_OUTPUT === 'standalone' ? { output: 'standalone' as const } : {}),
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
};

export default config;
