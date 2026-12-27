// The noisy neighbour (P7.7.2, `noisy.k6.js`): `pnpm load:noisy`, against the API on this machine.
// One store is asked far more than its limits allow; the other must hardly notice (NFR-SCAL-04).
import { writeFileSync } from 'node:fs';

import { API_URL } from '../support/urls.ts';
import { REPORTS, runK6 } from './k6.ts';
import { loadMerchant, openShop, PLENTY } from './stores.ts';

const merchant = await loadMerchant();
const loud = await openShop(merchant, 'loud', PLENTY);
const calm = await openShop(merchant, 'calm', PLENTY);
writeFileSync(`${REPORTS}/noisy-stores.json`, JSON.stringify({ api: API_URL, loud, calm }));

process.exit(runK6('noisy.k6.js', { LOUD_RATE: process.argv[2] ?? '300' }));
