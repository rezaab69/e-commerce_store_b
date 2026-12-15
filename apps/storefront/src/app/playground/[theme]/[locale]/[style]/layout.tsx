// The theme playground's document (storefront §16; P3.5.7): `<html>` in the playground's language
// and direction, the style preset's settings as custom properties, the theme's stylesheet. Only in
// development and test; the proxy lets only the stores domain itself reach it.
import { textDirection } from '@sb/i18n';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { JSX } from 'react';

import { PLAYGROUND_ENABLED } from '../../../../../env.ts';
import { loadPlayground } from '../../../../../playground/playground.tsx';
import { cssVariables } from '../../../../../render/css-variables.ts';
import { type RouteLayoutProps, ThemeStyles } from '../../../../../render/store-page.tsx';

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
  return (
    <html
      lang={playground.locale}
      dir={textDirection(playground.locale)}
      style={cssVariables(playground.theme.manifest.settings, playground.settings)}
    >
      <body>
        <ThemeStyles theme={playground.theme} />
        {children}
      </body>
    </html>
  );
}
