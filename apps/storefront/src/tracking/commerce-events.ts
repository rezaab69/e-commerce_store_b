// What happens on a store's pages, as every pixel is told (SFR-012).
export interface TrackedItem {
  readonly id: string;
  readonly name?: string | undefined;
  readonly variant?: string | undefined;
  readonly brand?: string | undefined;
  /** In whole units of the currency, as the services want it. */
  readonly price?: number | undefined;
  readonly quantity: number;
}

export type CommerceEvent =
  | { readonly type: 'page_view'; readonly path: string }
  | {
      readonly type: 'view_item' | 'add_to_cart' | 'begin_checkout' | 'purchase';
      readonly currency?: string | undefined;
      readonly value?: number | undefined;
      readonly items: readonly TrackedItem[];
      /** The order, so that a service counts it once. */
      readonly orderId?: string | undefined;
    };
