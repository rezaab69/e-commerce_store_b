// What the pages share for one request: the language in the address, the settings of the
// environment and the API's answers.
import { cache } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';

import { createSiteApi, remembered } from './api.ts';
import { type WebEnv, webEnv } from './env.ts';
import { type Translator, translatorFor } from './i18n.ts';
import { isLocale, type Locale, LOCALES, localPath } from './locales.ts';
import { logEvent } from './log.ts';

export interface PageProps<Params extends object = object> {
  readonly params: Promise<Params & { readonly locale: string }>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}

export interface Page {
  readonly locale: Locale;
  readonly t: Translator;
  readonly env: WebEnv;
}

/** The page's language and settings; an unknown language is a page that does not exist. */
export async function pageOf(params: Promise<{ readonly locale: string }>): Promise<Page> {
  // One image serves every environment, so nothing is rendered while it is built.
  await connection();
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return { locale, t: translatorFor(locale), env: webEnv() };
}

/** Title, description, and the address of the page in each language, for search engines. */
export function metadataOf(
  { env, locale, t }: Page,
  path: string,
  { title, description }: { readonly title: string; readonly description: string },
): Metadata {
  const address = (each: Locale): string => new URL(localPath(each, path), env.WEB_URL).href;
  return {
    title,
    description,
    alternates: {
      canonical: address(locale),
      languages: {
        ...Object.fromEntries(LOCALES.map((each) => [each, address(each)])),
        'x-default': new URL(path, env.WEB_URL).href,
      },
    },
    openGraph: {
      title,
      description,
      url: address(locale),
      siteName: t('site.name'),
      locale,
      type: 'website',
    },
  };
}

const api = cache(() => createSiteApi(webEnv().API_URL));

/** How long a page waits for the API. */
const TIMEOUT_MS = 3_000;

const failed =
  (what: string) =>
  (error: unknown): void => {
    logEvent('warn', 'api.failed', { what }, error);
  };

const now = (): number => performance.now();

export const plansOnOffer = remembered(
  () => api().listPublicPlans(undefined, { signal: AbortSignal.timeout(TIMEOUT_MS) }),
  now,
  failed('plans'),
);

const themesIn = new Map(
  LOCALES.map((locale) => [
    locale,
    remembered(
      () =>
        api().listPublicThemes({ query: { locale } }, { signal: AbortSignal.timeout(TIMEOUT_MS) }),
      now,
      failed('themes'),
    ),
  ]),
);

export const themesOnOffer = (
  locale: Locale,
): ReturnType<NonNullable<ReturnType<(typeof themesIn)['get']>>> =>
  themesIn.get(locale)?.() ?? Promise.resolve(null);
