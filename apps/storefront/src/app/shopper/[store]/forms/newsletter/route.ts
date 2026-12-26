// Takes the store's newsletter form (CNT-006; `src/shopper/forms.ts`). The proxy rewrites
// `/forms/newsletter` on a store's host here.
import { formRoute } from '../../../../../shopper/request.ts';

export const dynamic = 'force-dynamic';

export const POST = formRoute('newsletter');
