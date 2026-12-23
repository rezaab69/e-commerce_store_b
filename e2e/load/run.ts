// The storefront's load baseline (P3.10.4, `storefront.k6.js`), against the storefront listening on
// this machine: `pnpm load:storefront [store handle]`, `demo-large` by default. The full k6 summary
// goes to `.quality/load/storefront-load.json`; the baseline is kept in
// docs/operations/load-baseline.md.
import { STORES_PORT } from '../support/urls.ts';
import { runK6 } from './k6.ts';

process.exit(
  runK6('storefront.k6.js', { STORE_HANDLE: process.argv[2] ?? 'demo-large', STORES_PORT }),
);
