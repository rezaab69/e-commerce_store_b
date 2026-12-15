// The root layout of a store's live pages. The proxy rewrites each shopper's request to
// `/live/<store>/<path>`, so `store` is the store of the request's host, never one a shopper picks.
import type { Metadata } from 'next';
import type { JSX } from 'react';

import {
  type RouteLayoutProps,
  StoreDocument,
  storeMetadata,
  storeParams,
} from '../../../render/store-page.tsx';

interface LiveParams {
  readonly store: string;
}

// Rendered for each request until P3-WP9 caches pages: what they show changes without a deploy.
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: RouteLayoutProps<LiveParams>): Promise<Metadata> {
  const { store } = await params;
  return storeMetadata(storeParams(store));
}

export default async function LiveLayout({
  params,
  children,
}: RouteLayoutProps<LiveParams>): Promise<JSX.Element> {
  const { store } = await params;
  return <StoreDocument {...storeParams(store)}>{children}</StoreDocument>;
}
