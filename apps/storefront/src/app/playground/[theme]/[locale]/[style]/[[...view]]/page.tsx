// The theme playground's views (storefront §16; P3.5.7):
// - `/playground/<theme>/<locale>/<style>`: every section with each of its presets;
// - `/playground/<theme>/<locale>/<style>/templates/<key>`: one of the theme's default templates.
// `?data=empty` renders them as when their data is missing. See apps/storefront/README.md.
import { isTemplateKey, templateTypeOf } from '@sb/theme-sdk/document';
import { notFound } from 'next/navigation';
import type { JSX } from 'react';

import { PLAYGROUND_ENABLED } from '../../../../../../env.ts';
import {
  loadPlayground,
  PlaygroundSections,
  PlaygroundTemplate,
} from '../../../../../../playground/playground.tsx';
import type { RoutePageProps } from '../../../../../../render/store-page.tsx';

interface PlaygroundParams {
  readonly theme: string;
  readonly locale: string;
  readonly style: string;
  readonly view?: string[];
}

export const dynamic = 'force-dynamic';

export default async function PlaygroundPage({
  params,
  searchParams,
}: RoutePageProps<PlaygroundParams>): Promise<JSX.Element> {
  const { theme, locale, style, view = [] } = await params;
  const playground = PLAYGROUND_ENABLED ? await loadPlayground(theme, locale, style) : null;
  if (playground === null) notFound();
  const empty = (await searchParams).data === 'empty';
  const [kind, key, ...rest] = view;
  if (kind === undefined) return <PlaygroundSections playground={playground} empty={empty} />;
  if (
    kind !== 'templates' ||
    key === undefined ||
    rest.length > 0 ||
    !isTemplateKey(key) ||
    templateTypeOf(key)?.startsWith('group.') !== false
  ) {
    notFound();
  }
  return <PlaygroundTemplate playground={playground} templateKey={key} empty={empty} />;
}
