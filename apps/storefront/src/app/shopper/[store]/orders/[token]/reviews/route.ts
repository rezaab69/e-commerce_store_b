// The page on which a shopper reviews what they bought (CAT-011; `src/shopper/reviews.ts`), on its
// store's host only.
import { reviewsRoute } from '../../../../../../shopper/request.ts';

export const dynamic = 'force-dynamic';

export const GET = reviewsRoute;
export const POST = reviewsRoute;
