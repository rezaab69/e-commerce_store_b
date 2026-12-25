// Takes the password of a store that is not open yet (TEN-007; `src/shopper/access.ts`). The proxy
// rewrites `/password/open` on a store's host here.
import { doorRoute } from '../../../../../shopper/request.ts';

export const dynamic = 'force-dynamic';

export const POST = doorRoute();
