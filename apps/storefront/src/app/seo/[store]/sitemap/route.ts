// A store's sitemap index, `/sitemap.xml` on its host (P3.8.3; `render/sitemaps.ts`).
import { crawlerResponse } from '../../../../render/request.ts';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { readonly params: Promise<{ readonly store: string }> },
): Promise<Response> {
  const { store } = await params;
  return crawlerResponse(store, { kind: 'index' });
}
