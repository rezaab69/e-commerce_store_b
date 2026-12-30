// Contract tests (testing strategy §2; P1.6.6): every response an integration test receives from the
// API is checked against the contract of the route that answered, so a handler cannot answer what
// its contract does not document. A request to no route is not checked.
import { checkResponse, findRouteContract, ROUTE_CONTRACTS } from '@sb/contracts';

import { BROWSER_HEADERS, CONSOLE_HEADERS } from './browser.ts';

/** Throws, failing the test, when the response does not match its route's contract. */
export function assertContract(
  method: string,
  url: string,
  response: { readonly status: number; readonly headers: Headers },
  text: string,
): void {
  const route = findRouteContract(ROUTE_CONTRACTS, method, new URL(url).pathname);
  if (route === undefined) return;
  const problems = checkResponse(route, {
    status: response.status,
    contentType: response.headers.get('content-type'),
    etag: response.headers.get('etag'),
    body: text === '' ? undefined : (JSON.parse(text) as unknown),
  });
  if (problems.length > 0) {
    throw new Error(`The response breaks its contract:\n  ${problems.join('\n  ')}`);
  }
}

/**
 * `fetch` as the browser of the admin, or of the platform console, calls the API: a change carries
 * its origin and the request-forgery header (unless the caller set its own). Every response is
 * checked against its contract before it is returned, unread.
 */
export async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (method !== 'GET' && method !== 'HEAD') {
    const isConsole = new URL(url).pathname.startsWith('/platform/');
    for (const [name, value] of Object.entries(isConsole ? CONSOLE_HEADERS : BROWSER_HEADERS)) {
      if (!headers.has(name)) headers.set(name, value);
    }
  }
  const response = await fetch(url, { ...init, headers });
  assertContract(method, url, response, await response.clone().text());
  return response;
}
