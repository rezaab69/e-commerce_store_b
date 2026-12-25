// The emails of a store (NTF-001; commerce flows §13): which there are, whom each is for,
// and the look they share.

/** The same list as the contract's (`@sb/contracts` notifications), with the audience of each. */
export const NOTIFICATIONS = Object.freeze({
  order_confirmation: 'shopper',
  shipping_confirmation: 'shopper',
  shipping_update: 'shopper',
  order_cancelled: 'shopper',
  order_refunded: 'shopper',
  sign_in_code: 'shopper',
  staff_new_order: 'staff',
  staff_contact_message: 'staff',
  abandoned_checkout: 'shopper',
  order_invoice: 'shopper',
  ready_for_pickup: 'shopper',
  staff_capture_reminder: 'staff',
  staff_low_stock: 'staff',
  review_request: 'shopper',
} as const);

export type NotificationType = keyof typeof NOTIFICATIONS;

/** How a store's emails look, whoever they are for. */
export interface StoreLook {
  readonly storeName: string;
  /** The storefront's home page. */
  readonly url: string;
  /** Of the store: shoppers without a language of their own are written to in it. */
  readonly locale: string;
  readonly timeZone: string;
  readonly currencyCode: string;
  readonly logo: { readonly url: string; readonly width: number; readonly height: number } | null;
  /** Of the business, under every email; empty for nothing. */
  readonly footer: string;
  readonly color: string;
  readonly textColor: string;
}
