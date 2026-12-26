// The purchase for the pixels of an order's page (SFR-012; P6.5.2), once, by the cookie the checkout
// left (`src/shopper/tracking.ts`).
import { purchaseRoute } from '../../../../../shopper/request.ts';

export const dynamic = 'force-dynamic';

export const POST = purchaseRoute;
