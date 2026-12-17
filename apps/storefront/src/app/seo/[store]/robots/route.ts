// A store's robots.txt (P3.8.3). The proxy rewrites `/robots.txt` on a store's host here, so
// `store` is the store of the request's host; no other address reaches this tree.
import { crawlerResponse } from '../../../../render/request.ts';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { readonly params: Promise<{ readonly store: string }> },
): Promise<Response> {
  const { store } = await params;
  return crawlerResponse(store, { kind: 'robots' });
}
