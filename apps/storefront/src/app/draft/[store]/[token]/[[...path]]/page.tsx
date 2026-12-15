// Every page of a store in draft mode: the draft theme the preview token names, never cached.
import type { JSX } from 'react';

import { type RoutePageProps, StorePage, storeParams } from '../../../../../render/store-page.tsx';

interface DraftParams {
  readonly store: string;
  readonly token: string;
  readonly path?: string[];
}

export const dynamic = 'force-dynamic';

export default async function DraftPage({
  params,
  searchParams,
}: RoutePageProps<DraftParams>): Promise<JSX.Element | null> {
  const { store, token, path } = await params;
  return (
    <StorePage {...storeParams(store, token)} segments={path} searchParams={await searchParams} />
  );
}
