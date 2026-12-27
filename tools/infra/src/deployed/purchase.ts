// The synthetic purchase after a deployment (infrastructure §6.2; P0.8.2): a shopper without
// JavaScript buys a product with cash on delivery, through the same pages, forms and cookies as
// anyone, so it passes the edge, the storefront, the API, the database and the queues.
import { randomUUID } from 'node:crypto';

export const CHECK_STORE_HANDLE = 'staging-check';
const PRODUCT = 'check-lamp';
/** The email is a job of the worker's: starting, it may take a while to come to it. */
const MAIL_PATIENCE_MS = 60_000;
const TIMEOUT_MS = 30_000;

export interface CheckStoreOptions {
  readonly adminUrl: string;
  /** Mailpit, which catches the email with the link that confirms the account. */
  readonly mailUrl: string;
  readonly email: string;
  readonly password: string;
  readonly fetch: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface CheckStore {
  readonly handle: string;
  readonly created: boolean;
}

type Json = Readonly<Record<string, unknown>>;

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** The store the check buys from, made on the first deployment as a merchant would make it. */
export async function ensureCheckStore(options: CheckStoreOptions): Promise<CheckStore> {
  const { adminUrl, email, password } = options;
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown, refusals: number[] = []) => {
    const response = await options.fetch(`${adminUrl}/api${path}`, {
      method,
      headers: {
        origin: adminUrl,
        'x-requested-with': 'staging-check',
        'idempotency-key': randomUUID(),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(cookie === '' ? {} : { cookie }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    if (!response.ok && !refusals.includes(response.status)) {
      throw new Error(
        `${method} ${path} answered ${String(response.status)}: ${text.slice(0, 300)}`,
      );
    }
    return { response, body: (text === '' ? {} : JSON.parse(text)) as Json };
  };
  const signIn = async (refusals: number[]): Promise<boolean> => {
    const { response } = await call('POST', '/auth/v1/login', { email, password }, refusals);
    if (!response.ok) return false;
    cookie = (response.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    return true;
  };

  if (!(await signIn([401, 403, 422]))) {
    await call('POST', '/auth/v1/signup', { email, password, name: 'Staging Check' });
    const token = await emailedToken(options);
    await call('POST', '/auth/v1/verify-email', { token });
    await signIn([]);
  }
  const [organization] = (await call('GET', '/admin/v1/organizations')).body.data as Json[];
  if (organization === undefined) throw new Error('The account of the check has no organization');
  const known = ((await call('GET', '/admin/v1/stores')).body.data as Json[]).find(
    ({ handle }) => handle === CHECK_STORE_HANDLE,
  );
  const id = String(
    (
      known ??
      (
        await call('POST', `/admin/v1/organizations/${String(organization.id)}/stores`, {
          name: 'Staging check',
          handle: CHECK_STORE_HANDLE,
          defaultLocale: 'en',
          countryCode: 'DE',
          currencyCode: 'EUR',
          timezone: 'Europe/Berlin',
        })
      ).body
    ).id,
  );
  // Each part on its own: a check that stopped half way is finished by the next.
  const store = `/admin/v1/stores/${id}`;
  const listed = async (path: string): Promise<Json[]> =>
    ((await call('GET', `${store}${path}`)).body.data ?? []) as Json[];
  let made = known === undefined;
  const missing = async (path: string, make: () => Promise<unknown>): Promise<void> => {
    if ((await listed(path)).length > 0) return;
    await make();
    made = true;
  };
  await missing('/shipping/zones', async () => {
    const zone = await call('POST', `${store}/shipping/zones`, {
      name: 'Germany',
      countries: [{ countryCode: 'DE' }],
    });
    await call('POST', `${store}/shipping/zones/${String(zone.body.id)}/rates`, {
      name: 'Standard',
      kind: 'flat',
      price: { amount: 490 },
    });
  });
  await missing('/payments/providers', () =>
    call('POST', `${store}/payments/providers`, {
      provider: 'cash_on_delivery',
      displayName: 'Cash on delivery',
      instructions: '',
      enabled: true,
    }),
  );
  await missing('/products', () =>
    call('POST', `${store}/products`, {
      title: 'Check lamp',
      handle: PRODUCT,
      status: 'active',
      variants: [{ price: { amount: 1_500 }, inventoryTracked: false }],
    }),
  );
  return { handle: CHECK_STORE_HANDLE, created: made };
}

async function emailedToken({
  mailUrl,
  email,
  fetch: fetchFn,
  sleep = pause,
}: CheckStoreOptions): Promise<string> {
  const read = async (path: string): Promise<Json> =>
    (await (await fetchFn(`${mailUrl}${path}`)).json()) as Json;
  for (let waited = 0; waited <= MAIL_PATIENCE_MS; waited += 1_000) {
    const found = await read(`/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    for (const { ID } of (found.messages ?? []) as Json[]) {
      const { Text } = await read(`/api/v1/message/${String(ID)}`);
      const linked = /\/verify-email#token=([^\s"<>]+)/.exec(String(Text))?.[1];
      if (linked !== undefined) return decodeURIComponent(linked);
    }
    await sleep(1_000);
  }
  throw new Error(
    'No email to confirm the account of the check arrived in Mailpit: does the worker run, and is SMTP_URL unset?',
  );
}

type Visit = (path: string, form?: Readonly<Record<string, string>>) => Promise<Page>;

/** Goes through a store as a browser without JavaScript does. */
function browse(storeUrl: string, fetchFn: typeof fetch): Visit {
  const cookies = new Map<string, string>();
  // A page, after the redirects that lead to it, with the cookies a browser would keep.
  return async (path, form) => {
    let url = new URL(path, storeUrl);
    let body = form === undefined ? undefined : new URLSearchParams(form);
    for (let hops = 0; hops < 6; hops += 1) {
      const response = await fetchFn(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          accept: 'text/html',
          origin: storeUrl,
          'sec-fetch-site': 'same-origin',
          cookie: [...cookies].map((pair) => pair.join('=')).join('; '),
        },
        ...(body === undefined ? {} : { body }),
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      for (const line of response.headers.getSetCookie()) {
        const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
        if (value === '') cookies.delete(name);
        else cookies.set(name, value);
      }
      const location = response.headers.get('location');
      const html = await response.text();
      if (location === null) {
        if (!response.ok) {
          throw new Error(
            `${path} led to ${url.pathname}, which answered ${String(response.status)}`,
          );
        }
        return { path: url.pathname, html, headers: response.headers };
      }
      url = new URL(location, url);
      body = undefined;
    }
    throw new Error(`${path} redirects without end`);
  };
}

const INFORMATION = {
  email: 'shopper@example.test',
  'shipping.firstName': 'Ada',
  'shipping.lastName': 'Lovelace',
  'shipping.address1': 'Hauptstraße 1',
  'shipping.city': 'Berlin',
  'shipping.postalCode': '10115',
  'shipping.countryCode': 'DE',
  billingSame: 'on',
  save: '1',
};

/** With the product in the cart and an address: the step that offers the shipping. */
async function reachCheckout(visit: Visit): Promise<Page> {
  const product = await visit(`/products/${PRODUCT}`);
  const variant = valueOf(product, 'shown') ?? valueOf(product, 'id');
  if (variant === undefined) throw new Error('The product page offers no variant');
  await visit('/cart/add', { id: variant, quantity: '1' });
  return visit('/checkout/information', INFORMATION);
}

/** The checkout as a shopper sees it, without buying anything. */
export async function checkoutPage(storeUrl: string, fetchFn: typeof fetch): Promise<Page> {
  return reachCheckout(browse(storeUrl, fetchFn));
}

/** Buys the product of the check's store; answers what the order's page calls the order. */
export async function purchase(storeUrl: string, fetchFn: typeof fetch): Promise<string> {
  const visit = browse(storeUrl, fetchFn);
  const shipping = await reachCheckout(visit);
  const rate = valueOf(shipping, 'rate');
  if (rate === undefined) throw new Error('The checkout offers no shipping after the address');
  const payment = await visit('/checkout/shipping', { rate });
  const method = valueOf(payment, 'method');
  const total = valueOf(payment, 'total');
  if (method === undefined || total === undefined) {
    throw new Error('The checkout offers no payment after the shipping');
  }
  const order = await visit('/checkout/pay', { method, total, terms: 'on' });
  if (!order.path.startsWith('/orders/')) {
    throw new Error(`The purchase ended at ${order.path}, not at an order`);
  }
  return /#\d+/.exec(order.html)?.[0] ?? 'an order';
}

export interface Page {
  readonly path: string;
  readonly html: string;
  readonly headers: Headers;
}

/** The value of the first form field of this name. */
function valueOf({ html }: Page, name: string): string | undefined {
  const input = new RegExp(`<input[^>]*\\bname="${name}"[^>]*>`).exec(html)?.[0] ?? '';
  return /\bvalue="([^"]*)"/.exec(input)?.[1];
}
