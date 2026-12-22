// The cart's endpoints as Next.js calls them (P4.2.4): the store of the request's host, its
// language, and the process's settings, for `cart.ts`.
import { CART_LINE_QUANTITY_MAX } from '@sb/contracts';
import { parseKeyRing } from '@sb/contracts/signed-token';
import { systemClock } from '@sb/core';
import { createFormatters } from '@sb/i18n';
import { PREVIEW_PARAMETER } from '@sb/theme-sdk/runtime';

import { createCartApi } from '../data/cart-api.ts';
import { env } from '../env.ts';
import { translatorFor } from '../i18n.ts';
import { logEvent } from '../log.ts';
import { storeSnapshot } from '../render/request.ts';
import { type CartAction, cartResponse } from './cart.ts';

const keys = parseKeyRing(env.STOREFRONT_SERVICE_KEYS);

interface ShopperRouteContext {
  readonly params: Promise<{ readonly store: string }>;
}

export type ShopperRoute = (request: Request, context: ShopperRouteContext) => Promise<Response>;

/** The route of `action`; the proxy rewrites it from the store's own host. */
export function cartRoute(action: CartAction): ShopperRoute {
  return async (request, { params }) => {
    const { store: storeId } = await params;
    // The live store, in a preview too: a cart holds what is for sale, not a draft.
    const load = await storeSnapshot(storeId, null);
    if (load.kind === 'preview-refused') return new Response(null, { status: 404 });
    const { store } = load.snapshot;
    const preview = new URL(request.url).searchParams.get(PREVIEW_PARAMETER);
    return cartResponse(
      {
        request,
        api: (cartToken) =>
          createCartApi({ baseUrl: env.API_URL, keys, storeId, cartToken, clock: systemClock }),
        currency: store.currencyCode,
        text: {
          formatters: createFormatters({ locale: store.defaultLocale, timeZone: store.timezone }),
          t: translatorFor(store.defaultLocale),
          previewToken: preview === '' ? null : preview,
          lineMax: CART_LINE_QUANTITY_MAX,
        },
        clock: systemClock,
        secure: env.STORES_SCHEME === 'https',
        onFailure: (error) => {
          logEvent('error', 'cart.failed', { storeId, action }, error);
        },
      },
      action,
    );
  };
}
