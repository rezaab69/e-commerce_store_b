// Every live page of a store: the route table picks the template (UX §8).
import type { JSX } from 'react';

import { type RoutePageProps, StorePage, storeParams } from '../../../../render/store-page.tsx';

interface LiveParams {
  readonly store: string;
  readonly path?: string[];
}

export const dynamic = 'force-dynamic';

export default async function LivePage({
  params,
  searchParams,
}: RoutePageProps<LiveParams>): Promise<JSX.Element | null> {
  const { store, path } = await params;
  return <StorePage {...storeParams(store)} segments={path} searchParams={await searchParams} />;
}
