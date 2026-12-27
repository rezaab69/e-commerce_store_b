import type { MetadataRoute } from 'next';
import { connection } from 'next/server';

import { webEnv } from '../env.ts';
import { LOCALES, localPath } from '../locales.ts';
import { PATHS } from '../paths.ts';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const { WEB_URL } = webEnv();
  return PATHS.flatMap((path) =>
    LOCALES.map((locale) => ({
      url: new URL(localPath(locale, path), WEB_URL).href,
      alternates: {
        languages: Object.fromEntries(
          LOCALES.map((each) => [each, new URL(localPath(each, path), WEB_URL).href]),
        ),
      },
    })),
  );
}
