// Where a sampled shopper's browser sends its Core Web Vitals, on the store's own host (P3.10.5):
// recorded as metrics, answered with nothing to keep (`render/web-vitals-server.ts`).
import { webVitalsMetrics } from '../../../../data/web-vitals-metrics.ts';
import { webVitalsResponse } from '../../../../render/web-vitals-server.ts';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { readonly params: Promise<{ readonly store: string }> },
): Promise<Response> {
  const { store } = await params;
  return webVitalsResponse(store, request, webVitalsMetrics);
}
