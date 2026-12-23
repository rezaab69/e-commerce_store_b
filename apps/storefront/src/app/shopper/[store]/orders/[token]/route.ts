// The page of an order (P4.7.6; `src/shopper/checkout.ts`), on its store's host only.
import { orderRoute } from '../../../../../shopper/request.ts';

export const dynamic = 'force-dynamic';

export const GET = orderRoute;
