import type { NextConfig } from 'next';

const config: NextConfig = {
  // Workspace packages publish TypeScript source; Next.js compiles them (engineering standards §3).
  transpilePackages: ['@sb/config', '@sb/core', '@sb/i18n', '@sb/ui'],
  poweredByHeader: false,
  reactStrictMode: true,
};

export default config;
