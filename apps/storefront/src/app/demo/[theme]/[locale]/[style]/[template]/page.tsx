// A theme's demo (THM-001; P5.8.4): one of its default templates with the sample store, for the
// admin's theme catalog. See `src/playground/demo.tsx`.
import { notFound } from 'next/navigation';
import type { JSX } from 'react';

import { type DemoParams, loadDemo } from '../../../../../../playground/demo.tsx';
import { PlaygroundTemplate } from '../../../../../../playground/playground.tsx';
import type { RoutePageProps } from '../../../../../../render/store-page.tsx';

export const dynamic = 'force-dynamic';

export default async function DemoPage({
  params,
}: RoutePageProps<DemoParams>): Promise<JSX.Element> {
  const demo = await loadDemo(await params);
  if (demo === null) notFound();
  return (
    // To look at and to scroll: the sample store has no other pages for its links to lead to.
    <div inert>
      <PlaygroundTemplate
        playground={demo.playground}
        templateKey={demo.templateKey}
        empty={false}
      />
    </div>
  );
}
