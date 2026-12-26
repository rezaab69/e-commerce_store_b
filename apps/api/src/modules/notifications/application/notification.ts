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

interface PricedLine {
  readonly title: string;
  readonly variantTitle: string;
  readonly quantity: number;
  readonly total: Money;
}

export type Notification =
  | (AboutOrder & {
      readonly type: 'order_confirmation' | 'staff_new_order' | 'staff_capture_reminder';
    })
  | (AboutOrder & {
      readonly type: 'shipping_confirmation' | 'shipping_update' | 'ready_for_pickup';
      readonly shipment: Shipment;
    })
  | (AboutOrder & { readonly type: 'order_cancelled'; readonly reason: string })
  | (AboutOrder & {
      readonly type: 'order_refunded';
      readonly refund: { readonly amount: Money; readonly method: 'provider' | 'manual' };
    })
  | ({ readonly type: 'staff_contact_message' } & ContactMessage)
  | { readonly type: 'sign_in_code'; readonly code: string }
  | {
      /** The link to pay an order that staff prepared (ORD-008). */
      readonly type: 'order_invoice';
      readonly name: string;
      readonly lines: readonly PricedLine[];
      readonly total: Money;
      /** Of staff, for this customer; may be empty. */
      readonly message: string;
      readonly url: string;
    }
  | {
      /** What runs out (INV-005), the least left first. */
      readonly type: 'staff_low_stock';
      readonly items: readonly {
        readonly title: string;
        readonly variantTitle: string;
        readonly available: number;
      }[];
      /** With those that are not listed. */
      readonly count: number;
      readonly url: string;
    }
  | {
      readonly type: 'review_request';
      readonly orderName: string;
      readonly customerName: string;
      readonly products: readonly string[];
      /** Where they write, which proves that they bought it. */
      readonly url: string;
      readonly unsubscribeUrl: string;
    }
  | {
      readonly type: 'abandoned_checkout';
      readonly lines: readonly PricedLine[];
      /** Of the lines, before discounts and costs. */
      readonly value: Money;
      readonly discountCode: string | null;
      /** Opens the cart again. */
      readonly url: string;
      readonly unsubscribeUrl: string;
    };
