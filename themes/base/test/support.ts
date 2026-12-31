// What the theme's tests render with: the render context the storefront registers, over the
// English catalog and real formatters, and a section rendered as the runtime renders it — its
// stored settings resolved against the manifest, its loader run against the sample store.
import { createFormatters } from '@sb/i18n';
import {
  blockAttributes,
  type MessageTree,
  type RouteContext,
  type StorefrontClient,
  type ThemeDefinition,
} from '@sb/theme-sdk';
import { resolveTemplate, type SectionInstanceDocument } from '@sb/theme-sdk/document';
import {
  configureRenderContext,
  loadSection,
  type RenderContext,
  SAMPLE,
  sampleStorefront,
} from '@sb/theme-sdk/runtime';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator } from 'use-intl/core';

import en from '../locales/en.json' with { type: 'json' };
import { theme as baseTheme } from '../src/theme.tsx';

export function configureEnglish(
  overrides: Partial<RenderContext> = {},
  messages: MessageTree = en,
): void {
  const translate = createTranslator({ locale: 'en', messages, timeZone: 'UTC' });
  const context: RenderContext = {
    locale: 'en-US',
    direction: 'ltr',
    formatters: createFormatters({ locale: 'en-US', timeZone: 'UTC' }),
    // The sample store's prices are in dollars.
    currency: 'USD',
    mode: 'live',
    previewToken: null,
    labels: {
      salePrice: 'Sale price',
      regularPrice: 'Regular price',
      priceFrom: (price) => `From ${price}`,
    },
    text: (key, values) => (translate as (k: string, v?: object) => string)(key, values),
    store: {
      name: 'Lamp Works',
      customerAccounts: false,
      policies: [],
      appBlocks: SAMPLE.appBlocks,
    },
    settings: {},
    ...overrides,
  };
  configureRenderContext(() => context);
}

export function route(overrides: Partial<RouteContext> = {}): RouteContext {
  return {
    templateKey: 'index',
    path: '/',
    resource: null,
    searchParams: {},
    query: {},
    ...overrides,
  };
}

/** A route at `path` of `templateKey`, with `query` as an address gives it. */
export function routeWithQuery(
  base: RouteContext,
  query: Readonly<Record<string, string | readonly string[]>>,
): RouteContext {
  const all = Object.fromEntries(
    Object.entries(query).map(([name, value]) => [
      name,
      typeof value === 'string' ? [value] : value,
    ]),
  );
  return {
    ...base,
    query: all,
    searchParams: Object.fromEntries(
      Object.entries(all).flatMap(([name, values]) =>
        values[0] === undefined ? [] : [[name, values[0]]],
      ),
    ),
  };
}

/**
 * The markup of one section: `instance` resolved against the theme's manifest (defaults, image
 * references), its loader run on `storefront`, its component rendered on the server.
 */
export async function renderSection(
  instance: SectionInstanceDocument,
  {
    at = route(),
    storefront = sampleStorefront(),
    images = new Map(),
    withData = true,
    theme = baseTheme,
  }: {
    readonly at?: RouteContext;
    readonly storefront?: StorefrontClient;
    readonly images?: ReadonlyMap<string, never> | ReadonlyMap<string, unknown>;
    /** `false` renders the section as when its loader failed. */
    readonly withData?: boolean;
    readonly theme?: ThemeDefinition;
  } = {},
): Promise<string> {
  const resolved = resolveTemplate(
    { schemaVersion: 1, sections: { s: instance }, order: ['s'] },
    theme.manifest,
    { images: images as never, links: new Map() },
  );
  const [section] = resolved.sections;
  const definition = theme.sections[instance.type];
  if (section === undefined || definition === undefined) {
    throw new Error(`No section ${instance.type}`);
  }
  const outcome = await loadSection(definition, {
    settings: section.settings,
    blocks: section.blocks,
    storefront,
    route: at,
  });
  const data = withData && outcome.status === 'loaded' ? outcome.data : null;
  const Component = definition.Component as (props: object) => ReactNode | Promise<ReactNode>;
  const node = await Component({
    section: { id: section.id, type: section.type },
    route: at,
    settings: section.settings,
    blocks: section.blocks.map((block) => ({ ...block, attributes: blockAttributes(block) })),
    data,
  });
  return renderToStaticMarkup(node);
}
