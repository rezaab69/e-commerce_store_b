// Predictive search's suggestions on a store's host (P3.7.3; `render/suggest.ts`). The proxy
// rewrites `/search/suggest` here, so `store` is the store of the request's host.
import { storeSuggestions } from '../../../../../render/request.ts';
import { storeParams } from '../../../../../render/store-page.tsx';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { readonly params: Promise<{ readonly store: string }> },
): Promise<Response> {
  const { store } = await params;
  const { storeId, previewToken } = storeParams(store);
  return storeSuggestions(storeId, previewToken, new URL(request.url).searchParams);
}
