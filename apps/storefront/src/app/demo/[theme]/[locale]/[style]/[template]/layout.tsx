// The document of a theme's demo (P5.8.4): the playground's, in every environment. The proxy lets
// only the stores domain itself reach it, and only the admin frame it.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { JSX } from 'react';

import { PlaygroundDocument } from '../../../../../../playground/document.tsx';
import { type DemoParams, loadDemo } from '../../../../../../playground/demo.tsx';
import type { RouteLayoutProps } from '../../../../../../render/store-page.tsx';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Theme demo',
  robots: { index: false, follow: false },
};

export default async function DemoLayout({
  params,
  children,
}: RouteLayoutProps<DemoParams>): Promise<JSX.Element> {
  const demo = await loadDemo(await params);
  if (demo === null) notFound();
  return <PlaygroundDocument playground={demo.playground}>{children}</PlaygroundDocument>;
}
