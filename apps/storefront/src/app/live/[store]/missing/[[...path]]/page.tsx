// A live page that does not exist: the proxy rewrites it here, with status 404, once it knows no
// route serves the path or shoppers cannot see what it names (`stores/live-page.ts`). The theme's
// 404 template renders on the server, so it reads without JavaScript (NFR-COMP-02).
import type { Metadata } from 'next';
import type { JSX } from 'react';

import {
  type RoutePageProps,
  StoreMissingPage,
  storeMissingMetadata,
  storeParams,
} from '../../../../../render/store-page.tsx';

interface MissingParams {
  readonly store: string;
  readonly path?: string[];
}

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: RoutePageProps<MissingParams>): Promise<Metadata> {
  const { store } = await params;
  return storeMissingMetadata(storeParams(store).storeId);
}

export default async function MissingPage({
  params,
}: RoutePageProps<MissingParams>): Promise<JSX.Element | null> {
  const { store, path } = await params;
  return <StoreMissingPage storeId={storeParams(store).storeId} segments={path} />;
}
