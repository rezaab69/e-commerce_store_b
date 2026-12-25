// The theme playground's document (`src/playground/document.tsx`). Only in development and test; the
// proxy lets only the stores domain itself reach it.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { JSX } from 'react';

import { PLAYGROUND_ENABLED } from '../../../../../env.ts';
import { PlaygroundDocument } from '../../../../../playground/document.tsx';
import { loadPlayground } from '../../../../../playground/playground.tsx';
import type { RouteLayoutProps } from '../../../../../render/store-page.tsx';

interface PlaygroundParams {
  readonly theme: string;
  readonly locale: string;
  readonly style: string;
}

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Theme playground',
  robots: { index: false, follow: false },
};

export default async function PlaygroundLayout({
  params,
  children,
}: RouteLayoutProps<PlaygroundParams>): Promise<JSX.Element> {
  const { theme, locale, style } = await params;
  const playground = PLAYGROUND_ENABLED ? await loadPlayground(theme, locale, style) : null;
  if (playground === null) notFound();
  return <PlaygroundDocument playground={playground}>{children}</PlaygroundDocument>;
}
