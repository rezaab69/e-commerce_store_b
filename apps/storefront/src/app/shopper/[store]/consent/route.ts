// The visitor's choice about being measured (SFR-011; P6.5.1), see `src/shopper/tracking.ts`. The proxy
// rewrites `/consent` on a store's host here, so `store` is the store of the request's host.
import { consentRoute } from '../../../../shopper/request.ts';

export const dynamic = 'force-dynamic';

export const POST = consentRoute;
