// The stores the load tests make in the API they test, each with a product that can be ordered.
import { randomUUID } from 'node:crypto';

import {
  createStore,
  type KeyedStore,
  type Merchant,
  openWithKey,
  signedUpMerchant,
} from '../support/merchant.ts';

export type LoadStore = KeyedStore & { readonly id: string; readonly handle: string };

/** More units than any run sells. */
export const PLENTY = 1_000_000;

export function loadMerchant(): Promise<Merchant> {
  return signedUpMerchant(`load-${randomUUID().slice(0, 8)}@example.test`);
}

export async function openShop(
  merchant: Merchant,
  name: string,
  onHand: number,
): Promise<LoadStore> {
  const handle = `load-${name}-${randomUUID().slice(0, 8)}`;
  const { id } = await createStore(merchant, { name: `Load ${name}`, handle, defaultLocale: 'en' });
  return { id, handle, ...(await openWithKey(merchant, id, onHand)) };
}
