// The shopper's endpoints as Next.js calls them (P4.2.4, P4-WP3): the store of the request's host,
// its language and look, and the process's settings, for `cart.ts`, `account.ts` and
// `checkout.ts`.
import { CART_LINE_QUANTITY_MAX, StorefrontImage } from '@sb/contracts';
import { parseKeyRing } from '@sb/contracts/signed-token';
import { systemClock } from '@sb/core';
import { createFormatters } from '@sb/i18n';
import { PREVIEW_PARAMETER, type ShopperFormName } from '@sb/theme-sdk/runtime';

import { createCartApi } from '../data/cart-api.ts';
import { createCheckoutApi } from '../data/checkout-api.ts';
import { createFormsApi } from '../data/forms-api.ts';
import { createCustomerApi } from '../data/customer-api.ts';
import { env, storeOrigin } from '../env.ts';
import { fontFaceCss, fontsInUse, scriptOf } from '../fonts/faces.ts';
import { translatorFor } from '../i18n.ts';
import { logEvent } from '../log.ts';
import { cssVariables, fontSettings } from '../render/css-variables.ts';
import { storeLayout, storeRequest, storeSnapshot } from '../render/request.ts';
import { doorResponse } from './access.ts';
import { accountResponse } from './account.ts';
import { type CartAction, cartResponse } from './cart.ts';
import { checkoutResponse, orderResponse } from './checkout.ts';
import type { CheckoutLook, CheckoutRules } from './checkout-pages.ts';
import { formResponse } from './forms.ts';
import type { PageLogo, PageLook } from './page-parts.ts';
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
          createCartApi({
            baseUrl: env.API_URL,
            keys,
            storeId,
            cartToken,
            shopperIp: shopperIp(request.headers, env.TRUST_PROXY_HOPS),
            clock: systemClock,
          }),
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

/** The route of a form of the store (CNT-006); the proxy rewrites it from the store's own host. */
export function formRoute(form: ShopperFormName): ShopperRoute {
  return async (request, { params }) => {
    const { store: storeId } = await params;
    return formResponse(
      {
        request,
        api: createFormsApi({
          baseUrl: env.API_URL,
          keys,
          storeId,
          shopperIp: shopperIp(request.headers, env.TRUST_PROXY_HOPS),
          clock: systemClock,
        }),
        look: async () => (await storePages(storeId))?.look ?? null,
        onFailure: (error) => {
          logEvent('error', 'form.failed', { storeId, form }, error);
        },
      },
      form,
    );
  };
}

/** The route that takes the password of a store that is not open yet (TEN-007). */
export function doorRoute(): ShopperRoute {
  return async (request, { params }) => {
    const { store: storeId } = await params;
    return doorResponse({
      request,
      api: createFormsApi({
        baseUrl: env.API_URL,
        keys,
        storeId,
        shopperIp: shopperIp(request.headers, env.TRUST_PROXY_HOPS),
        clock: systemClock,
      }),
      now: systemClock.now(),
      secure: env.STORES_SCHEME === 'https',
      onFailure: (error) => {
        logEvent('error', 'door.failed', { storeId }, error);
      },
    });
  };
}

interface PageRouteContext {
  readonly params: Promise<{ readonly store: string; readonly path?: string[] }>;
}

/**
 * The store with the look its first-party pages take from the published theme; `null` for a store
 * without one.
 */
async function storePages(storeId: string) {
  const load = await storeSnapshot(storeId, null);
  if (load.kind === 'preview-refused') return null;
  const { snapshot } = load;
  const { store } = snapshot;
  const { settings, header } = await storeLayout(storeId, null, snapshot);
  const schema = snapshot.definition.manifest.settings;
  const script = scriptOf(store.defaultLocale);
  const look: PageLook = {
    storeName: store.name,
    countryCode: store.countryCode,
    locale: store.defaultLocale,
    t: translatorFor(store.defaultLocale),
    formatters: createFormatters({ locale: store.defaultLocale, timeZone: store.timezone }),
    policies: store.policies ?? [],
    variables: cssVariables(schema, settings, script),
    fontFaces: fontFaceCss(fontsInUse(fontSettings(schema, settings), script)),
  };
  return { store, look, header, settings };
}

type StorePages = NonNullable<Awaited<ReturnType<typeof storePages>>>;

/** The width the logo is shown at, at most: two pixels of the picture for one of the page. */
const LOGO_WIDTH = 400;

/** The logo of the theme's header, or of its global settings (CHK-008). */
function logoOf({ header, settings }: StorePages): PageLogo | null {
  const logos = [
    ...(header?.sections ?? []).map((section) => section.settings.logo),
    settings.logo,
  ];
  for (const logo of logos) {
    const image = StorefrontImage.safeParse(logo);
    if (!image.success) continue;
    const { url, width, height, sizes } = image.data;
    const fitting = [...sizes]
      .sort((a, b) => a.width - b.width)
      .find((size) => size.width >= LOGO_WIDTH);
    const shown = fitting?.width ?? width;
    return {
      url: fitting?.url ?? url,
      width: shown,
      height: Math.max(1, Math.round((height * shown) / width)),
    };
  }
  return null;
}

/** Every address under `/account` on a store's host, in the look of its published theme. */
export async function accountRoute(
  request: Request,
  { params }: PageRouteContext,
): Promise<Response> {
  const { store: storeId, path = [] } = await params;
  const pages = await storePages(storeId);
  if (!pages?.store.customerAccounts) return new Response(null, { status: 404 });
  return accountResponse({
    request,
    path,
    api: customerApiFor(request, storeId),
    look: pages.look,
    clock: systemClock,
    secure: env.STORES_SCHEME === 'https',
    onFailure: (error) => {
      logEvent('error', 'account.failed', { storeId }, error);
    },
  });
}

/** For a store whose answer was kept from before it said what its checkout asks for. */
const UNKNOWN_RULES: CheckoutRules = {
  phone: 'optional',
  company: 'hidden',
  orderNotes: false,
  marketingOptIn: false,
  termsRequired: false,
};

function checkoutLook(pages: StorePages): CheckoutLook {
  const { store, look } = pages;
  return {
    ...look,
    logo: logoOf(pages),
    rules: store.checkout ?? UNKNOWN_RULES,
  };
}

const checkoutApiFor = (request: Request, storeId: string) => (cartToken: string | null) =>
  createCheckoutApi({
    baseUrl: env.API_URL,
    keys,
    storeId,
    cartToken,
    shopperIp: shopperIp(request.headers, env.TRUST_PROXY_HOPS),
    clock: systemClock,
  });

/** Every address under `/checkout` on a store's host (P4.7.5). */
export async function checkoutRoute(
  request: Request,
  { params }: PageRouteContext,
): Promise<Response> {
  const { store: storeId, path = [] } = await params;
  const pages = await storePages(storeId);
  if (pages === null) return new Response(null, { status: 404 });
  const { store } = pages;
  return checkoutResponse({
    request,
    path,
    api: checkoutApiFor(request, storeId),
    customer: store.customerAccounts ? customerApiFor(request, storeId) : null,
    look: checkoutLook(pages),
    origin: storeOrigin(store.primaryDomain),
    secure: env.STORES_SCHEME === 'https',
    onFailure: (error) => {
      logEvent('error', 'checkout.failed', { storeId, step: path[0] ?? '' }, error);
    },
  });
}

interface OrderRouteContext {
  readonly params: Promise<{ readonly store: string; readonly token: string }>;
}

/** The page of an order, by its token (P4.7.6). */
export async function orderRoute(
  request: Request,
  { params }: OrderRouteContext,
): Promise<Response> {
  const { store: storeId, token } = await params;
  const pages = await storePages(storeId);
  if (pages === null) return new Response(null, { status: 404 });
  return orderResponse(
    {
      api: checkoutApiFor(request, storeId),
      look: checkoutLook(pages),
      onFailure: (error) => {
        // Without the token, which opens the order.
        logEvent('error', 'order.failed', { storeId }, error);
      },
    },
    token,
  );
}
