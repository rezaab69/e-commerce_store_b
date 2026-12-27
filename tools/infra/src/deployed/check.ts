// The tasks of a deployment that need more than a shell (P0-WP8, ADR-023): infra/staging runs them
// in the API's image, on the server's private network, through cli.ts.
import { bootstrapSearch } from '../search.ts';
import { bootstrapStorage, type StorageClient } from '../storage.ts';
import type { DeployedEnv } from './env.ts';
import { checkoutProblems } from './checkout-page.ts';
import { CHECK_STORE_HANDLE, checkoutPage, ensureCheckStore, purchase } from './purchase.ts';

/** The media bucket, open to uploads from the admin alone, and the search engine's application key. */
export async function prepare(
  settings: DeployedEnv,
  storage: StorageClient,
  fetchFn: typeof fetch,
): Promise<string[]> {
  const bucket = await bootstrapStorage(storage, {
    SB_STORAGE_BUCKET: settings.STORAGE_BUCKET,
    SB_STORAGE_CORS_ORIGINS: [`https://admin.${settings.PLATFORM_DOMAIN}`],
  });
  const { outcome } = await bootstrapSearch(
    fetchFn,
    settings.MEILISEARCH_URL,
    settings.MEILISEARCH_MASTER_KEY,
  );
  // The key itself stays out of the log.
  return [`storage: ${bucket}`, `meilisearch: application key ${outcome}`];
}

/** Whether the live checkout is the page we made; buys nothing. */
export async function checkCheckoutPage(
  settings: DeployedEnv,
  fetchFn: typeof fetch,
  print: (line: string) => void,
): Promise<void> {
  const store = `https://${CHECK_STORE_HANDLE}.${settings.STORES_DOMAIN}`;
  const problems = checkoutProblems(await checkoutPage(store, fetchFn));
  if (problems.length > 0) throw new Error(`The checkout changed: ${problems.join('; ')}`);
  print('ok  the checkout has its own scripts and headers, and no others');
}

/** The live release as a browser, a headless client and a shopper find it. */
export async function checkRelease(
  settings: DeployedEnv,
  commit: string,
  fetchFn: typeof fetch,
  print: (line: string) => void,
): Promise<void> {
  const admin = `https://admin.${settings.PLATFORM_DOMAIN}`;
  const text = async (url: string): Promise<string> => {
    const response = await fetchFn(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`${url} answered ${String(response.status)}`);
    return response.text();
  };
  const expected = async (what: string, url: string, part: string): Promise<void> => {
    if (!(await text(url)).includes(part)) throw new Error(`${url} does not say ${part}`);
    print(`ok  ${what}`);
  };
  await expected('the API is this release', `${admin}/api/version`, `"commit":"${commit}"`);
  await expected(
    'the API and what it needs are ready',
    `https://api.${settings.PLATFORM_DOMAIN}/readyz`,
    '"status":"ready"',
  );
  await expected('the admin answers', `${admin}/`, '<div id="root">');
  await expected(
    "the admin has this environment's settings",
    `${admin}/config.js`,
    `"${settings.STORES_DOMAIN}"`,
  );
  const store = await ensureCheckStore({
    adminUrl: admin,
    mailUrl: settings.MAIL_URL,
    email: `staging-check@${settings.PLATFORM_DOMAIN}`,
    password: settings.CHECK_PASSWORD,
    fetch: fetchFn,
  });
  if (store.created) print('ok  a store for this check was made');
  await checkCheckoutPage(settings, fetchFn, print);
  const order = await purchase(`https://${store.handle}.${settings.STORES_DOMAIN}`, fetchFn);
  print(`ok  a shopper bought something: ${order}`);
}
