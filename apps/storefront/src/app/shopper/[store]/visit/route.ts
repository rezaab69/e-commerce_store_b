// A page view of the store's own pages (ANL-003; P6.4.1), see `src/shopper/tracking.ts`. The proxy
// rewrites `/visit` on a store's host here, so `store` is the store of the request's host.
import { visitRoute } from '../../../../shopper/request.ts';

export const dynamic = 'force-dynamic';

export const POST = visitRoute;
