// The soak test (P7.7.1, `soak.k6.js`): `pnpm load:soak [minutes] [requests a second] [orders a
// minute]`, against the API and the storefront on this machine or, with SB_E2E_*, on another. What
// grows shows in the numbers of the machine meanwhile: memory, connections, queues.
import { writeFileSync } from 'node:fs';

import { API_URL, STORES_PORT } from '../support/urls.ts';
import { REPORTS, runK6 } from './k6.ts';
import { type LoadStore, loadMerchant, openShop, PLENTY } from './stores.ts';

const [minutes = '120', pages = '5', orders = '20'] = process.argv.slice(2);

// A trial has three stores at most.
const stores: LoadStore[] = [];
for (let account = 0; account < 2; account += 1) {
  const merchant = await loadMerchant();
  for (let n = 1; n <= 3; n += 1) {
    stores.push(await openShop(merchant, `soak-${String(account * 3 + n)}`, PLENTY));
  }
}
writeFileSync(
  `${REPORTS}/soak-stores.json`,
  JSON.stringify({ api: API_URL, storesPort: STORES_PORT, stores }),
);

process.exit(runK6('soak.k6.js', { MINUTES: minutes, PAGES: pages, ORDERS: orders }));
