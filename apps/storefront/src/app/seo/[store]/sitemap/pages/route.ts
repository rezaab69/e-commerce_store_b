// The map of a store's pages that name no resource, `/sitemap/pages.xml` (P3.8.3).
import { crawlerResponse } from '../../../../../render/request.ts';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { readonly params: Promise<{ readonly store: string }> },
): Promise<Response> {
  const { store } = await params;
  return crawlerResponse(store, { kind: 'pages' });
}
