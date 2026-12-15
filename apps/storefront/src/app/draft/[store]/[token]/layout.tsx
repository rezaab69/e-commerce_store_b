// The root layout of a store's pages in draft mode (storefront §11): the proxy rewrites a request
// with a preview token to `/draft/<store>/<token>/<path>`. The API checks the token; the proxy
// keeps drafts out of caches and search engines, and lets only the admin frame them.
import type { Metadata } from 'next';
import type { JSX } from 'react';

import { StoreDocument, storeMetadata, storeParams } from '../../../../render/store-page.tsx';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: LayoutProps<'/draft/[store]/[token]'>): Promise<Metadata> {
  const { store, token } = await params;
  return storeMetadata(storeParams(store, token));
}

export default async function DraftLayout({
  params,
  children,
}: LayoutProps<'/draft/[store]/[token]'>): Promise<JSX.Element> {
  const { store, token } = await params;
  return <StoreDocument {...storeParams(store, token)}>{children}</StoreDocument>;
}
