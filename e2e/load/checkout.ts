// Checkouts under load (P4.12.1, `checkout.k6.js`): `pnpm load:checkout [checkouts a minute]`, against the API on this
// machine, in stores it makes. Afterwards the stock says whether any unit was sold twice. The
// result is kept in docs/operations/load-baseline.md.
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

import {
  createStore,
  type KeyedStore,
  type Merchant,
  openWithKey,
  signedUpMerchant,
  stockOf,
} from '../support/merchant.ts';
import { API_URL } from '../support/urls.ts';
import { REPORTS, runK6 } from './k6.ts';

/** NFR-SCAL-02, or what the first argument says, for a machine that cannot. */
const SALE_PER_MINUTE = Number(process.argv[2] ?? '500');
/** Fewer than the shoppers of the sale, which lasts a minute. */
const SALE_UNITS = Math.floor(SALE_PER_MINUTE * 0.9);
const PLENTY = 100_000;

interface Part {
  readonly placed: number;
  readonly shoppingMs: Readonly<Record<string, number>>;
  readonly completionMs: Readonly<Record<string, number>>;
}

type Report = Readonly<Record<'quiet' | 'beside' | 'sale' | 'throughput', Part>> & {
  readonly throughputSeconds: number;
};

async function shop(
  merchant: Merchant,
  name: string,
  onHand: number,
): Promise<KeyedStore & { readonly id: string }> {
  const handle = `load-${name}-${randomUUID().slice(0, 8)}`;
  const { id } = await createStore(merchant, { name: `Load ${name}`, handle, defaultLocale: 'en' });
  return { id, ...(await openWithKey(merchant, id, onHand)) };
}

// A trial has three stores at most: two accounts for six of them.
const account = () => signedUpMerchant(`load-${randomUUID().slice(0, 8)}@example.test`);
const merchant = await account();
const flash = await shop(merchant, 'flash', SALE_UNITS);
const other = await shop(merchant, 'other', PLENTY);
const many = [await shop(merchant, 'many-1', PLENTY)];
const second = await account();
for (let n = 2; n <= 4; n += 1) many.push(await shop(second, `many-${String(n)}`, PLENTY));
writeFileSync(
  `${REPORTS}/checkout-stores.json`,
  JSON.stringify({ api: API_URL, flash, other, many, salePerMinute: SALE_PER_MINUTE }),
);

const code = runK6('checkout.k6.js', {});
const report = JSON.parse(readFileSync(`${REPORTS}/checkout-load.json`, 'utf8')) as Report;
const sold = () => stockOf(merchant, flash.id, flash.variantId);
// The connection kept from before the run may be closed by now.
const stock = await sold().catch(sold);
const isExact =
  report.sale.placed === SALE_UNITS && stock.committed === SALE_UNITS && stock.reserved === 0;
const change = (of: (part: Part) => number | undefined) => {
  const before = of(report.quiet) ?? 0;
  return `${String(Math.round((((of(report.beside) ?? 0) - before) / before) * 100))} %`;
};

process.stdout.write(
  [
    `Sale: ${String(report.sale.placed)} orders for ${String(SALE_UNITS)} units; the stock says ` +
      `${String(stock.committed)} sold, ${String(stock.reserved)} reserved: ${isExact ? 'exact' : 'WRONG'}`,
    `The other store's p95 during the sale: ${change(({ completionMs }) => completionMs['p(95)'])} on ` +
      `the order, ${change(({ shoppingMs }) => shoppingMs['p(95)'])} on the calls before it`,
    `Throughput: ${(report.throughput.placed / report.throughputSeconds).toFixed(1)} orders/s over ` +
      `${String(many.length)} stores`,
    '',
  ].join('\n'),
);
process.exit(isExact ? code : 1);
