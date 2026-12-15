// Every page of a store in draft mode: the draft theme the preview token names, never cached.
import type { JSX } from 'react';

import { StorePage, storeParams } from '../../../../../render/store-page.tsx';

export const dynamic = 'force-dynamic';

export default async function DraftPage({
  params,
  searchParams,
}: PageProps<'/draft/[store]/[token]/[[...path]]'>): Promise<JSX.Element | null> {
  const { store, token, path } = await params;
  return (
    <StorePage {...storeParams(store, token)} segments={path} searchParams={await searchParams} />
  );
}
