// The frame of an order's page that tells pixels of the purchase (`tracking/order-pixels.tsx`).
import type { Metadata } from 'next';
import type { JSX } from 'react';

import { storeSnapshot } from '../../../../render/request.ts';
import type { RoutePageProps } from '../../../../render/store-page.tsx';
import { OrderPixels } from '../../../../tracking/order-pixels.tsx';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function PixelsPage({
  params,
}: Pick<RoutePageProps<{ readonly store: string }>, 'params'>): Promise<JSX.Element | null> {
  const load = await storeSnapshot((await params).store, null);
  const tracking = load.kind === 'ready' ? load.snapshot.store.tracking : undefined;
  return tracking === undefined ? null : <OrderPixels tracking={tracking} />;
}
