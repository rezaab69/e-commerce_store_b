import '@fontsource-variable/inter';
import '@fontsource-variable/vazirmatn';
import '../../styles.css';

import type { Metadata, Viewport } from 'next';
import type { JSX, ReactNode } from 'react';

import { Arrival } from '../../components/arrival.tsx';
import { Frame } from '../../components/frame.tsx';
import { directionOf } from '../../locales.ts';
import { pageOf } from '../../request.ts';

interface LayoutProps {
  readonly params: Promise<{ readonly locale: string }>;
  readonly children: ReactNode;
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export async function generateMetadata({ params }: LayoutProps): Promise<Metadata> {
  const { env, t } = await pageOf(params);
  const name = t('site.name');
  return {
    metadataBase: new URL(env.WEB_URL),
    title: { default: name, template: `%s | ${name}` },
    // A staging site is nobody's search result.
    ...(env.APP_ENV === 'production' ? {} : { robots: { index: false, follow: false } }),
  };
}

export default async function SiteLayout({ params, children }: LayoutProps): Promise<JSX.Element> {
  const page = await pageOf(params);
  return (
    <html lang={page.locale} dir={directionOf(page.locale)}>
      <body>
        <Frame page={page}>{children}</Frame>
        <Arrival />
      </body>
    </html>
  );
}
