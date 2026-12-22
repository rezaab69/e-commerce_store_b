// A shopper's account (P4-WP3; `src/shopper/account.ts`). The proxy rewrites `/account` and what
// is under it on a store's host here, so `store` is the store of the request's host.
import { accountRoute } from '../../../../../shopper/request.ts';

export const dynamic = 'force-dynamic';

export const GET = accountRoute;
export const POST = accountRoute;
