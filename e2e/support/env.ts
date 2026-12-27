// Where the tests find the servers, when not at the local addresses of infrastructure §3: a machine
// where those ports are taken runs the servers elsewhere and says where.

function given(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value === '' ? undefined : value;
}

export const E2E_ENV = Object.freeze({
  /** The API, such as `http://127.0.0.1:4100`. */
  apiUrl: given('SB_E2E_API_URL'),
  /** The admin, such as `http://localhost:5183`. */
  adminUrl: given('SB_E2E_ADMIN_URL'),
  /** The console, such as `http://localhost:5184`: the API's `CONSOLE_URL`. */
  consoleUrl: given('SB_E2E_CONSOLE_URL'),
  /** The platform's own site, such as `http://localhost:3101`. */
  webUrl: given('SB_E2E_WEB_URL'),
  /** The storefront's port, on every store's host. */
  storesPort: given('SB_E2E_STORES_PORT'),
});
