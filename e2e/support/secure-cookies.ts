// The session cookie is `Secure`, and the local admin is plain HTTP on `localhost`. Chromium and
// Firefox trust that origin; WebKit keeps no such cookie. For it, the cookies of the admin's own API
// are carried here, by hand, as `merchant.ts` carries them. Deployed, the admin is always HTTPS.
import type { BrowserContext } from '@playwright/test';

import { ADMIN_URL } from './urls.ts';

export async function carryCookies(context: BrowserContext): Promise<void> {
  const jar = new Map<string, string>();
  await context.route(`${ADMIN_URL}/api/**`, async (route) => {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    const headers = { ...route.request().headers(), ...(cookie === '' ? {} : { cookie }) };
    const response = await route.fetch({ headers });
    for (const { name, value } of response.headersArray()) {
      if (name.toLowerCase() !== 'set-cookie') continue;
      const [pair = ''] = value.split(';');
      const split = pair.indexOf('=');
      const kept = pair.slice(split + 1);
      if (kept === '' || /;\s*max-age=0(?:;|$)/iu.test(value)) jar.delete(pair.slice(0, split));
      else jar.set(pair.slice(0, split), kept);
    }
    await route.fulfill({ response });
  });
}
