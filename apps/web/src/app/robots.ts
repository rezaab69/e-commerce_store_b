import type { MetadataRoute } from 'next';
import { connection } from 'next/server';

import { webEnv } from '../env.ts';

export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  const { APP_ENV, WEB_URL } = webEnv();
  if (APP_ENV !== 'production') return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: { userAgent: '*', allow: '/', disallow: '/arrivals' },
    sitemap: new URL('/sitemap.xml', WEB_URL).href,
  };
}
