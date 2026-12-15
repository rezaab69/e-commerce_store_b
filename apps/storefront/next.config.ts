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
    '@sb/theme-base',
    '@sb/theme-sdk',
  ],
  poweredByHeader: false,
  reactStrictMode: true,
  // The container image (apps/storefront/Dockerfile) runs the self-contained server that
  // `output: 'standalone'` writes to .next/standalone. Other builds skip it: on Windows it needs
  // the right to create symbolic links. Tracing starts at the repository root, so the workspace
  // packages are included.
  ...(process.env.STOREFRONT_OUTPUT === 'standalone' ? { output: 'standalone' as const } : {}),
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
};

export default config;
