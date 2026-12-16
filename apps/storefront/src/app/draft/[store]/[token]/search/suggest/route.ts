// Predictive search's suggestions in a preview (P3.7.3; `render/suggest.ts`): the proxy rewrites
// `/search/suggest?preview=…` here, with the token in the route.
import { storeSuggestions } from '../../../../../../render/request.ts';
import { storeParams } from '../../../../../../render/store-page.tsx';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { readonly params: Promise<{ readonly store: string; readonly token: string }> },
): Promise<Response> {
  const { store, token } = await params;
  const { storeId, previewToken } = storeParams(store, token);
  return storeSuggestions(storeId, previewToken, new URL(request.url).searchParams);
}
