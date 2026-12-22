// Applies or removes a discount code (P4.5.4; `src/shopper/cart.ts`). The proxy
// rewrites `/cart/discount` on a store's host here, so `store` is the store of the request's host.
import { cartRoute } from '../../../../../shopper/request.ts';

export const dynamic = 'force-dynamic';

export const POST = cartRoute('discount');
