// A store's checkout (P4-WP7; `src/shopper/checkout.ts`). The proxy rewrites `/checkout` and what
// is under it on a store's host here, so `store` is the store of the request's host.
import { checkoutRoute } from '../../../../../shopper/request.ts';

export const dynamic = 'force-dynamic';

export const GET = checkoutRoute;
export const POST = checkoutRoute;
