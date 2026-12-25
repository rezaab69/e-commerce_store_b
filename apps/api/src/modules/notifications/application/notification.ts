// What each email of a store needs to be written (NTF-001). No email carries more than its
// recipient may know. The order is the one of the shopper's own page, as the contract has it, which
// is why this is no domain code (engineering standards §4).
import type { StorefrontOrder } from '@sb/contracts';
import type { Money } from '@sb/core';
import type { z } from 'zod';

import type { ContactMessage } from '../../content/index.ts';

type OrderView = z.output<typeof StorefrontOrder>;
export type Shipment = OrderView['fulfillments'][number];

/** An order, and where its recipient sees it. */
interface AboutOrder {
  readonly order: OrderView;
  readonly url: string;
}

export type Notification =
  | (AboutOrder & { readonly type: 'order_confirmation' | 'staff_new_order' })
  | (AboutOrder & {
      readonly type: 'shipping_confirmation' | 'shipping_update';
      readonly shipment: Shipment;
    })
  | (AboutOrder & { readonly type: 'order_cancelled'; readonly reason: string })
  | (AboutOrder & {
      readonly type: 'order_refunded';
      readonly refund: { readonly amount: Money; readonly method: 'provider' | 'manual' };
    })
  | ({ readonly type: 'staff_contact_message' } & ContactMessage)
  | { readonly type: 'sign_in_code'; readonly code: string };
