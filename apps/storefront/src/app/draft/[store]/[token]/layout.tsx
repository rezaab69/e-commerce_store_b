// The root layout of a store's pages in draft mode (storefront §11): the proxy rewrites a request
// with a preview token to `/draft/<store>/<token>/<path>`. The API checks the token; the proxy
// keeps drafts out of caches and search engines, and lets only the admin frame them.
import type { Metadata } from 'next';
import type { JSX } from 'react';

import { PreviewBridge } from '../../../../editor/preview-bridge.tsx';
import { env } from '../../../../env.ts';
import { storeSnapshot } from '../../../../render/request.ts';
import {
  type RouteLayoutProps,
  StoreDocument,
  storeMetadata,
  storeParams,
} from '../../../../render/store-page.tsx';
import { styleSettings } from '../../../../render/style-variables.ts';

interface DraftParams {
  readonly store: string;
  readonly token: string;
}

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: RouteLayoutProps<DraftParams>): Promise<Metadata> {
  const { store, token } = await params;
  return storeMetadata(storeParams(store, token));
}

export default async function DraftLayout({
  params,
  children,
}: RouteLayoutProps<DraftParams>): Promise<JSX.Element> {
  const { store, token } = await params;
  const load = await storeSnapshot(store, token);
  return (
    <StoreDocument {...storeParams(store, token)}>
      {children}
      <PreviewBridge
        adminOrigin={new URL(env.ADMIN_URL).origin}
        schema={
          load.kind === 'ready' ? styleSettings(load.snapshot.definition.manifest.settings) : {}
        }
      />
    </StoreDocument>
  );
}
