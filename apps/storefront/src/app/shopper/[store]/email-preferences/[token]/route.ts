// The page behind the link of a marketing email (MKT-003; `src/shopper/email-preferences.ts`), on
// its store's host only.
import { preferencesRoute } from '../../../../../shopper/request.ts';

export const dynamic = 'force-dynamic';

export const GET = preferencesRoute;
export const POST = preferencesRoute;
