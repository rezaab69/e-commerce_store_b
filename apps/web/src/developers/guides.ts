// The guides for developers (API-007; P8.1.2), read from content/developers/. They are in English
// alone, as the names in the APIs are; the pages around them are in the visitor's language.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { WEBHOOK_EVENTS } from '@sb/contracts';

import { type Article, parseArticle } from '../help/markdown.ts';

export const GUIDES = [
  'getting-started',
  'authentication',
  'requests',
  'errors',
  'rate-limits',
  'webhooks',
  'apps',
  'themes',
  'versioning',
  'sdk',
  'storefront-api',
  'changelog',
] as const;
export type Guide = (typeof GUIDES)[number];

export const isGuide = (value: string): value is Guide => GUIDES.some((slug) => slug === value);

/** Stands in the guides for the address of the API, which every environment has its own of. */
const API_ADDRESS = '{API_URL}';
/** And for that of the admin, where an app sends people to be let in. */
const ADMIN_ADDRESS = '{ADMIN_URL}';

/** Stands for the topic catalog of webhooks, which the contracts know. */
const TOPICS = '{WEBHOOK_TOPICS}';

const topicList = WEBHOOK_EVENTS.map(
  ({ type, data }) =>
    `- \`${type}\`: ${Object.keys(data.shape)
      .map((field) => `\`${field}\``)
      .join(', ')}`,
).join('\n');

let reading: Promise<ReadonlyMap<Guide, string>> | undefined;

async function read(): Promise<ReadonlyMap<Guide, string>> {
  // The server is started in the site's own folder, also from its image.
  const folder = path.join(process.cwd(), 'content', 'developers');
  return new Map(
    await Promise.all(
      GUIDES.map(
        async (slug) => [slug, await readFile(path.join(folder, `${slug}.md`), 'utf8')] as const,
      ),
    ),
  );
}

/** Neither address has a slash at its end (`apiAddressOf`). */
export async function guides(
  apiUrl: string,
  adminUrl: string,
): Promise<ReadonlyMap<Guide, Article>> {
  reading ??= read();
  return new Map(
    [...(await reading)].map(([slug, text]) => [
      slug,
      parseArticle(
        text
          .replaceAll(API_ADDRESS, apiUrl)
          .replaceAll(ADMIN_ADDRESS, adminUrl)
          .replace(TOPICS, topicList),
      ),
    ]),
  );
}
