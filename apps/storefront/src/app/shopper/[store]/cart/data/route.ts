// The shopper's cart (P4.2.4; `src/shopper/cart.ts`). The proxy
// rewrites `/cart/data` on a store's host here, so `store` is the store of the request's host.
import { cartRoute } from '../../../../../shopper/request.ts';

export const dynamic = 'force-dynamic';

export const GET = cartRoute('read');
