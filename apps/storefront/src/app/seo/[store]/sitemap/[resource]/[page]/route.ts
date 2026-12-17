// A page of a store's products or collections, `/sitemap/products-1.xml` (P3.8.3). The proxy
// rewrites only addresses `sitemapFileAt` reads, so the segments are already checked; they are read
// again here, since this route trusts no address.
import { sitemapFileAt } from '../../../../../../render/sitemaps.ts';
import { crawlerResponse } from '../../../../../../render/request.ts';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  {
    params,
  }: {
    readonly params: Promise<{
      readonly store: string;
      readonly resource: string;
      readonly page: string;
    }>;
  },
): Promise<Response> {
  const { store, resource, page } = await params;
  const file = sitemapFileAt(`/sitemap/${resource}-${page}.xml`);
  if (file === null) return new Response('Not found', { status: 404 });
  return crawlerResponse(store, file);
}
