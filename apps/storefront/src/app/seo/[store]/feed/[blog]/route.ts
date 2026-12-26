// A blog's feed, `/blogs/<blog>/feed.xml` (CNT-003; `src/render/feed.ts`). The proxy rewrites it here.
import { crawlerResponse } from '../../../../../render/request.ts';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { readonly params: Promise<{ readonly store: string; readonly blog: string }> },
): Promise<Response> {
  const { store, blog } = await params;
  return crawlerResponse(store, { kind: 'feed', blog });
}
