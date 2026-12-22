// The shopper's endpoints as Next.js calls them (P4.2.4, P4-WP3): the store of the request's host,
// its language and look, and the process's settings, for `cart.ts` and `account.ts`.
import { CART_LINE_QUANTITY_MAX } from '@sb/contracts';
import { parseKeyRing } from '@sb/contracts/signed-token';
import { systemClock } from '@sb/core';
import { createFormatters } from '@sb/i18n';
import { PREVIEW_PARAMETER } from '@sb/theme-sdk/runtime';

import { createCartApi } from '../data/cart-api.ts';
import { createCustomerApi } from '../data/customer-api.ts';
import { env } from '../env.ts';
import { fontFaceCss, fontsInUse, scriptOf } from '../fonts/faces.ts';
import { translatorFor } from '../i18n.ts';
import { logEvent } from '../log.ts';
import { cssVariables, fontSettings } from '../render/css-variables.ts';
import { storeLayout, storeRequest, storeSnapshot } from '../render/request.ts';
import { accountResponse } from './account.ts';
import { type CartAction, cartResponse } from './cart.ts';
import { shopperIp } from './shopper-ip.ts';

const keys = parseKeyRing(env.STOREFRONT_SERVICE_KEYS);

interface ShopperRouteContext {
  readonly params: Promise<{ readonly store: string }>;
}

export type ShopperRoute = (request: Request, context: ShopperRouteContext) => Promise<Response>;

/** The account routes of the API for the shopper who sent `request`. */
function customerApiFor(request: Request, storeId: string) {
  const { headers } = request;
  const shopper = {
    ip: shopperIp(headers, env.TRUST_PROXY_HOPS),
    userAgent: headers.get('user-agent'),
  };
  return (customerToken: string | null) =>
    createCustomerApi({
      baseUrl: env.API_URL,
      keys,
      storeId,
      customerToken,
      shopper,
      clock: systemClock,
    });
}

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
        product: (id) => storeRequest(storeId, null).storefront.products.get({ id }),
        customer: customerApiFor(request, storeId),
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

interface AccountRouteContext {
  readonly params: Promise<{ readonly store: string; readonly path?: string[] }>;
}

/** Every address under `/account` on a store's host, in the look of its published theme. */
export async function accountRoute(
  request: Request,
  { params }: AccountRouteContext,
): Promise<Response> {
  const { store: storeId, path = [] } = await params;
  const load = await storeSnapshot(storeId, null);
  if (load.kind === 'preview-refused' || !load.snapshot.store.customerAccounts) {
    return new Response(null, { status: 404 });
  }
  const { snapshot } = load;
  const { store } = snapshot;
  const { settings } = await storeLayout(storeId, null, snapshot);
  const schema = snapshot.definition.manifest.settings;
  const script = scriptOf(store.defaultLocale);
  return accountResponse({
    request,
    path,
    api: customerApiFor(request, storeId),
    look: {
      storeName: store.name,
      countryCode: store.countryCode,
      locale: store.defaultLocale,
      t: translatorFor(store.defaultLocale),
      variables: cssVariables(schema, settings, script),
      fontFaces: fontFaceCss(fontsInUse(fontSettings(schema, settings), script)),
    },
    clock: systemClock,
    secure: env.STORES_SCHEME === 'https',
    onFailure: (error) => {
      logEvent('error', 'account.failed', { storeId }, error);
    },
  });
}
