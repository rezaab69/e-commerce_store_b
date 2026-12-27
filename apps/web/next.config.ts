import { fileURLToPath } from 'node:url';

import type { NextConfig } from 'next';

const config: NextConfig = {
  // Workspace packages publish TypeScript source; Next.js compiles them (engineering standards §3).
  transpilePackages: ['@sb/api-client', '@sb/config', '@sb/contracts', '@sb/core', '@sb/i18n'],
  poweredByHeader: false,
  reactStrictMode: true,
  // The container image (apps/web/Dockerfile) runs the self-contained server; see the storefront's.
  ...(process.env.WEB_OUTPUT === 'standalone' ? { output: 'standalone' as const } : {}),
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  // The help center's articles are read when a page is asked for.
  outputFileTracingIncludes: { '/*': ['./content/**/*'] },
};

export default config;
