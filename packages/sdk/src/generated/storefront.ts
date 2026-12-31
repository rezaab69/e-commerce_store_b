// Generated from the OpenAPI document by `pnpm gen:sdk`. Do not edit.

export type StorefrontStore = {
  readonly id: string;
  readonly handle: string;
  readonly name: string;
  /** A `suspended` or `closed` store answers 403 on every other route. */
  readonly status: 'trial' | 'active' | 'past_due' | 'suspended' | 'closed';
  readonly countryCode: string;
  readonly currencyCode: string;
  readonly defaultLocale: string;
  readonly timezone: string;
  /** The hostname the store is served at. */
  readonly primaryDomain: string;
  /** The published theme. */
  readonly theme: StorefrontThemeReference | null;
  /** Whether shoppers can sign in to an account (Settings → Customer accounts). */
  readonly customerAccounts: boolean;
  /** What the checkout asks for (Settings → Checkout). */
  readonly checkout: StorefrontCheckoutSettings;
  /** Settings → Tracking & consent. */
  readonly tracking: StorefrontTracking;
  /** The blocks of the store’s apps, and the embeds and pixels that are switched on. An embed or a pixel waits for the visitor’s consent. */
  readonly appExtensions: readonly StorefrontAppExtension[];
  /** The policies that have text, in the order to link to them. */
  readonly policies: readonly ('refund' | 'privacy' | 'terms' | 'shipping')[];
  /** The home page for search engines (Online store → Preferences). */
  readonly home: {
    readonly title: string | null;
    readonly description: string | null;
  };
  /** Whether visitors need a password to see the store’s pages. */
  readonly isPasswordProtected: boolean;
  /** Whether the storefront says which platform it runs on: the plan does not include `branding.remove_badge`. */
  readonly showsPlatformBadge: boolean;
  /** For the platform’s storefront alone, `null` for anybody else: what a visitor who gave the password holds. Another password makes another key. */
  readonly accessKey: string | null;
};

export type StorefrontTheme = {
  readonly id: string;
  readonly slug: string;
  readonly major: number;
  readonly themeVersion: string;
  /** The global settings that differ from the theme’s defaults. */
  readonly settings: { readonly [name: string]: unknown };
  /** The templates and section groups. */
  readonly templates: readonly string[];
  /** Whether a preview token asked for this theme. */
  readonly draft: boolean;
  /** The images of the library that its image settings name, each once; an image that is gone or not ready is left out, and the setting renders empty. */
  readonly images: readonly StorefrontImage[];
};

export type StorefrontTemplate = {
  readonly themeId: string;
  /** A template type, an alternate such as `product.gift`, or a section group. */
  readonly key: string;
  readonly document: TemplateDocument;
  /** The images of the library that its image settings name, each once; an image that is gone or not ready is left out, and the setting renders empty. */
  readonly images: readonly StorefrontImage[];
};

export type StorefrontProductList = {
  readonly data: readonly StorefrontProductSummary[];
  readonly page: PageInfo;
};

export type StorefrontProduct = {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  readonly vendor: string | null;
  readonly featuredImage: StorefrontImage | null;
  /** The lowest price of its variants. */
  readonly price: Money;
  /** The former price of the variant `price` comes from, when it is higher. */
  readonly compareAtPrice: Money | null;
  /** Whether the variants’ prices differ. */
  readonly priceVaries: boolean;
  /** Whether some variant can be bought. */
  readonly available: boolean;
  /** `null` without a review. */
  readonly rating: Rating | null;
  /** The product’s next image, which a card may show in place of the first. */
  readonly secondImage: StorefrontImage | null;
  /** What it comes in, such as its sizes and colors. */
  readonly options: readonly {
    readonly name: string;
    readonly values: readonly string[];
  }[];
  readonly variants: readonly StorefrontVariant[];
  /** Sanitized rich text. */
  readonly descriptionHtml: string;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly images: readonly StorefrontImage[];
  readonly seo: StorefrontSeo;
  readonly templateSuffix: string | null;
  readonly publishedAt: string | null;
  readonly updatedAt: string;
  readonly metafields: readonly StorefrontMetafield[];
};

export type StorefrontRecommendations = {
  readonly data: readonly StorefrontProductSummary[];
};

export type StorefrontCollectionList = {
  readonly data: readonly StorefrontCollection[];
  readonly page: PageInfo;
};

export type StorefrontCollection = {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  /** Sanitized rich text. */
  readonly descriptionHtml: string;
  readonly image: StorefrontImage | null;
  readonly seo: StorefrontSeo;
  readonly templateSuffix: string | null;
  readonly updatedAt: string;
  readonly metafields: readonly StorefrontMetafield[];
};

export type StorefrontCollectionProducts = {
  readonly data: readonly StorefrontProductSummary[];
  readonly page: PageInfo;
  /** `null` unless asked for, and while the search engine is unavailable. */
  readonly facets: StorefrontFacets | null;
};

export type StorefrontSearchResults = {
  readonly data: readonly StorefrontProductSummary[];
  readonly page: PageInfo;
  /** How many products match, as the search engine estimates it; pages stop at 1000. */
  readonly total: number;
  /** `null` unless asked for. */
  readonly facets: StorefrontFacets | null;
};

/** What predictive search shows. */
export type StorefrontSearchSuggestions = {
  /** The most relevant first. */
  readonly products: readonly StorefrontProductSummary[];
  /** Published collections whose title holds the words, by title. */
  readonly collections: readonly {
    readonly id: string;
    readonly handle: string;
    readonly title: string;
  }[];
};

/** A navigation menu. */
export type StorefrontMenu = {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  /** The items shoppers can follow, in order. An item that links to something they cannot see, such as a draft product, is left out with its children. */
  readonly items: readonly StorefrontMenuItem[];
};

/** A policy of the store. */
export type StorefrontPolicy = {
  readonly type: 'refund' | 'privacy' | 'terms' | 'shipping';
  /** Sanitized rich text. */
  readonly bodyHtml: string;
  readonly updatedAt: string;
};

/** How many addresses each sitemap lists, in pages of 5000. */
export type StorefrontSitemap = {
  /** How many active products there are. */
  readonly products: number;
  /** How many published collections there are. */
  readonly collections: number;
  readonly pages: number;
  readonly blogs: number;
  readonly articles: number;
};

export type StorefrontSitemapEntries = {
  readonly data: readonly {
    /** For an article, its blog’s handle and its own: `news/opening-day`. */
    readonly handle: string;
    readonly updatedAt: string;
  }[];
};

export type StorefrontPageList = {
  readonly data: readonly {
    readonly id: string;
    readonly handle: string;
    readonly title: string;
  }[];
};

/** A page shoppers can see. */
export type StorefrontPage = {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  /** Sanitized rich text. */
  readonly bodyHtml: string;
  readonly seo: StorefrontSeo;
  readonly templateSuffix: string | null;
  readonly updatedAt: string;
};

export type StorefrontBlogList = {
  readonly data: readonly StorefrontBlog[];
};

/** A blog. */
export type StorefrontBlog = {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  readonly seo: StorefrontSeo;
  readonly templateSuffix: string | null;
  readonly updatedAt: string;
};

export type StorefrontArticleList = {
  readonly data: readonly StorefrontArticleSummary[];
  readonly page: PageInfo;
};

/** An article that is published. */
export type StorefrontArticle = {
  readonly id: string;
  readonly handle: string;
  readonly blog: StorefrontBlogReference;
  readonly title: string;
  /** Plain text; the merchant’s, if any. */
  readonly excerpt: string | null;
  readonly authorName: string | null;
  readonly tags: readonly string[];
  readonly image: StorefrontImage | null;
  readonly publishedAt: string;
  /** Sanitized rich text. */
  readonly bodyHtml: string;
  readonly seo: StorefrontSeo;
  readonly templateSuffix: string | null;
  readonly updatedAt: string;
};

export type StorefrontRedirect = {
  /** A path of the store or an `https` address, for a permanent redirect. */
  readonly to: string | null;
};

export type SubmitContactFormBody = {
  readonly name: string;
  /** Compared case-insensitively. */
  readonly email: string;
  readonly message: string;
};

export type SubscribeToNewsletterBody = {
  /** Compared case-insensitively. */
  readonly email: string;
};

export type OpenStorefrontBody = {
  readonly password: string;
};

export type StorefrontAccess = {
  readonly accessKey: string;
};

export type CreateCartBody = {
  readonly lines?: readonly CartLineInput[];
  /** For the merchant, shown on the order. */
  readonly note?: string | null;
  readonly attributes?: readonly CartPropertyInput[];
};

export type CreatedCart = {
  readonly id: string;
  readonly status: 'active' | 'locked' | 'completed';
  /** Put together by the store for its customer: its lines and discounts cannot change, only the contact, the addresses and the shipping. */
  readonly isPrepared: boolean;
  readonly currency: string;
  /** For the merchant, shown on the order. */
  readonly note: string | null;
  readonly attributes: readonly CartProperty[];
  /** In the order they were added. */
  readonly lines: readonly CartLine[];
  /** The units of every line. */
  readonly itemCount: number;
  /** Once the checkout asked for it. */
  readonly email: string | null;
  /** At most 30 characters; empty when not given. */
  readonly phone: string;
  readonly shippingAddress: CheckoutAddress | null;
  /** `null`: the shipping address. */
  readonly billingAddress: CheckoutAddress | null;
  /** Whether the shopper asked for marketing email. Kept when the order is placed. */
  readonly marketingOptIn: boolean;
  /** Whether anything in it ships. */
  readonly requiresShipping: boolean;
  readonly shippingRate: CartShippingRate | null;
  /** The code applied; at most one. */
  readonly discounts: readonly CartDiscount[];
  /** Those that apply without a code. */
  readonly automaticDiscounts: readonly AutomaticCartDiscount[];
  readonly totals: CartTotals;
  readonly notices: readonly CartNotice[];
  /** It has lines and every one can be bought. */
  readonly checkoutReady: boolean;
  readonly version: number;
  readonly updatedAt: string;
  /** Moved on by every visit. */
  readonly expiresAt: string;
  /** Proves the cart in `X-Cart-Token`. Answered once: keep it. */
  readonly token: string;
};

export type Cart = {
  readonly id: string;
  readonly status: 'active' | 'locked' | 'completed';
  /** Put together by the store for its customer: its lines and discounts cannot change, only the contact, the addresses and the shipping. */
  readonly isPrepared: boolean;
  readonly currency: string;
  /** For the merchant, shown on the order. */
  readonly note: string | null;
  readonly attributes: readonly CartProperty[];
  /** In the order they were added. */
  readonly lines: readonly CartLine[];
  /** The units of every line. */
  readonly itemCount: number;
  /** Once the checkout asked for it. */
  readonly email: string | null;
  /** At most 30 characters; empty when not given. */
  readonly phone: string;
  readonly shippingAddress: CheckoutAddress | null;
  /** `null`: the shipping address. */
  readonly billingAddress: CheckoutAddress | null;
  /** Whether the shopper asked for marketing email. Kept when the order is placed. */
  readonly marketingOptIn: boolean;
  /** Whether anything in it ships. */
  readonly requiresShipping: boolean;
  readonly shippingRate: CartShippingRate | null;
  /** The code applied; at most one. */
  readonly discounts: readonly CartDiscount[];
  /** Those that apply without a code. */
  readonly automaticDiscounts: readonly AutomaticCartDiscount[];
  readonly totals: CartTotals;
  readonly notices: readonly CartNotice[];
  /** It has lines and every one can be bought. */
  readonly checkoutReady: boolean;
  readonly version: number;
  readonly updatedAt: string;
  /** Moved on by every visit. */
  readonly expiresAt: string;
};

export type UpdateCartBody = {
  /** For the merchant, shown on the order. */
  readonly note?: string | null;
  readonly attributes?: readonly CartPropertyInput[];
  /** Compared case-insensitively. */
  readonly email?: string;
  /** At most 30 characters; empty when not given. */
  readonly phone?: string;
  readonly shippingAddress?: CheckoutAddressInput | null;
  /** `null`: the shipping address. */
  readonly billingAddress?: CheckoutAddressInput | null;
  /** Whether the shopper asked for marketing email. Kept when the order is placed. */
  readonly marketingOptIn?: boolean;
};

export type CartLineInput = {
  readonly variantId: string;
  readonly quantity: number;
  /** A line with the same variant and the same properties gains the quantity. */
  readonly properties?: readonly CartPropertyInput[];
};

export type UpdateCartLineBody = {
  readonly quantity?: number;
  readonly properties?: readonly CartPropertyInput[];
};

export type ApplyCartDiscountCodeBody = {
  readonly code: string;
};

export type ClaimCartBody = {
  /** The cart of this device; `null` without one. */
  readonly cart?: {
    readonly id: string;
    readonly token: string;
  } | null;
};

export type ShippingOffer = {
  /** `not_required`: nothing of the cart ships; `address_needed`: give the shipping address first; `no_zone`: the store does not ship there; `no_rate`: it does, but not this cart. */
  readonly status: 'not_required' | 'address_needed' | 'no_zone' | 'no_rate' | 'available';
  /** The cheapest first. */
  readonly rates: readonly ShippingRateOffer[];
};

export type SelectShippingRateBody = {
  readonly code: string;
};

export type CheckoutPaymentMethods = {
  readonly required: boolean;
  readonly data: readonly CheckoutPaymentMethod[];
};

export type CreatePaymentSessionBody = {
  readonly paymentMethodId: string;
  /** Whether the shopper accepted the terms; needed where the store requires it. */
  readonly termsAccepted?: boolean;
  /** The total the shopper was shown: 409 with `meta.reason` `total_changed` when it is another now. */
  readonly expectedTotal?: MoneyInput;
  /** Where the provider sends the shopper back to: on the store’s own primary domain, or on one of the origins that the publishable key is limited to. It gains the parameter `payment`, for `complete`. */
  readonly returnUrl: string;
};

export type PaymentSession = {
  readonly id: string;
  readonly status:
    'pending' | 'requires_action' | 'authorized' | 'captured' | 'failed' | 'canceled' | 'expired';
  readonly amount: Money;
  /** Send the shopper there to pay; `null` once there is an outcome. */
  readonly redirectUrl: string | null;
  readonly expiresAt: string;
};

export type CompleteCheckoutBody = {
  readonly paymentSessionId?: string;
  /** With `paymentSessionId`: the query of the address the provider sent the shopper back to. It proves nothing. Where it says that they did not pay, a payment without an outcome is given up at once instead of answering `pending`. */
  readonly returnQuery?: string;
  readonly paymentMethodId?: string;
  /** Whether the shopper accepted the terms; needed where the store requires it. */
  readonly termsAccepted?: boolean;
  /** The total the shopper was shown: 409 with `meta.reason` `total_changed` when it is another now. */
  readonly expectedTotal?: MoneyInput;
};

export type CheckoutCompletion = {
  readonly status: 'completed' | 'pending';
  /** `null` while `pending`. */
  readonly order: PlacedOrder | null;
};

/** An order as its shopper sees it. */
export type StorefrontOrder = {
  readonly name: string;
  readonly placedAt: string;
  readonly status: 'open' | 'archived' | 'cancelled';
  readonly financialStatus:
    'pending' | 'authorized' | 'paid' | 'partially_refunded' | 'refunded' | 'voided';
  readonly fulfillmentStatus: 'unfulfilled' | 'partially_fulfilled' | 'fulfilled' | 'not_required';
  readonly test: boolean;
  readonly email: string;
  readonly phone: string;
  readonly note: string;
  readonly lines: readonly StorefrontOrderLine[];
  readonly discounts: readonly {
    readonly code: string | null;
    readonly title: string;
    readonly amount: Money;
  }[];
  /** `null` when nothing ships. */
  readonly shipping: {
    readonly title: string;
    readonly amount: Money;
    readonly method: 'shipping' | 'pickup' | 'local_delivery';
    readonly instructions: string;
  } | null;
  /** By rate, over the whole order. */
  readonly taxes: readonly {
    readonly title: string;
    readonly rate: string;
    readonly amount: Money;
  }[];
  readonly totals: {
    readonly subtotal: Money;
    readonly discountTotal: Money;
    readonly shippingTotal: Money;
    readonly taxTotal: Money;
    readonly total: Money;
    readonly refunded: Money;
    readonly taxesIncluded: boolean;
  };
  /** What was sent, the oldest first. */
  readonly fulfillments: readonly {
    readonly shippedAt: string;
    readonly trackingCompany: string;
    readonly trackingNumber: string;
    /** An `http` or `https` address, or empty. */
    readonly trackingUrl: string;
    readonly lines: readonly {
      readonly title: string;
      readonly variantTitle: string;
      readonly quantity: number;
    }[];
  }[];
  readonly shippingAddress: CheckoutAddress | null;
  /** `null` when it is the shipping address. */
  readonly billingAddress: CheckoutAddress | null;
  /** `null` when there was nothing to pay. */
  readonly payment: {
    readonly name: string;
    /** What is left to do to pay; may be empty. */
    readonly instructions: string;
  } | null;
};

export type RequestCustomerCodeBody = {
  /** Compared case-insensitively. */
  readonly email: string;
};

export type VerifyCustomerCodeBody = {
  /** Compared case-insensitively. */
  readonly email: string;
  readonly code: string;
};

export type CustomerSession = {
  /** Proves the session in `X-Customer-Token`, on this store only. Answered once. */
  readonly token: string;
  readonly expiresAt: string;
  readonly customer: CustomerProfile;
};

export type CustomerProfile = {
  readonly id: string;
  /** Compared case-insensitively. */
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  /** As the customer writes it; empty when not given. */
  readonly phone: string;
  readonly marketing: MarketingConsent;
};

export type UpdateCustomerProfileBody = {
  readonly firstName?: string;
  readonly lastName?: string;
  /** As the customer writes it; empty when not given. */
  readonly phone?: string;
  readonly acceptsMarketing?: boolean;
};

export type OwnAddresses = {
  readonly data: readonly CustomerAddress[];
};

export type CustomerAddressInput = {
  readonly firstName?: string;
  readonly lastName?: string;
  readonly company?: string;
  readonly address1: string;
  readonly address2?: string;
  readonly city?: string;
  /** The state, province or region: the part after the country in its ISO 3166-2 code, such as `CA`. A name the platform knows is accepted and answered as its code. Empty where the country’s addresses name no region. */
  readonly regionCode?: string;
  readonly postalCode?: string;
  /** ISO 3166-1 alpha-2. */
  readonly countryCode: string;
  /** As the customer writes it; empty when not given. */
  readonly phone?: string;
  /** A customer’s first address is the default whatever this says. */
  readonly isDefault?: boolean;
};

export type CustomerAddress = {
  readonly id: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly company: string;
  readonly address1: string;
  readonly address2: string;
  readonly city: string;
  /** The state, province or region: the part after the country in its ISO 3166-2 code, such as `CA`. A name the platform knows is accepted and answered as its code. Empty where the country’s addresses name no region. */
  readonly regionCode: string;
  readonly postalCode: string;
  /** ISO 3166-1 alpha-2. */
  readonly countryCode: string;
  /** As the customer writes it; empty when not given. */
  readonly phone: string;
  readonly isDefault: boolean;
};

/** Omitted fields stay as they are. Another address becomes the default by naming it. */
export type UpdateCustomerAddressBody = {
  readonly firstName?: string;
  readonly lastName?: string;
  readonly company?: string;
  readonly address1?: string;
  readonly address2?: string;
  readonly city?: string;
  /** The state, province or region: the part after the country in its ISO 3166-2 code, such as `CA`. A name the platform knows is accepted and answered as its code. Empty where the country’s addresses name no region. */
  readonly regionCode?: string;
  readonly postalCode?: string;
  /** ISO 3166-1 alpha-2. */
  readonly countryCode?: string;
  /** As the customer writes it; empty when not given. */
  readonly phone?: string;
  readonly isDefault?: true;
};

/** What a customer agreed to be sent. */
export type EmailPreferences = {
  /** Shortened, such as `a…@example.com`. */
  readonly email: string;
  readonly marketing: boolean;
};

export type UpdateEmailPreferencesBody = {
  readonly marketing: boolean;
};

export type OwnOrder = {
  readonly name: string;
  /** Opens the order’s status page (`getStorefrontOrder`). */
  readonly statusToken: string;
  readonly placedAt: string;
  readonly status: 'open' | 'archived' | 'cancelled';
  readonly financialStatus:
    'pending' | 'authorized' | 'paid' | 'partially_refunded' | 'refunded' | 'voided';
  readonly fulfillmentStatus: 'unfulfilled' | 'partially_fulfilled' | 'fulfilled' | 'not_required';
  /** `null` when there was nothing to deliver. */
  readonly deliveryMethod: ('shipping' | 'pickup' | 'local_delivery') | null;
  readonly total: Money;
};

/** Where a page of a list ends. */
export type PageInfo = {
  /** Pass it as `cursor` to get the next page; `null` on the last page. */
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
};

export type RecordStorefrontEventBody = {
  readonly type: 'page_view' | 'product_view' | 'add_to_cart' | 'checkout_started';
  readonly path: string;
  /** The page before this one, as the browser names it. Only its site is kept. */
  readonly referrer?: string;
  readonly campaign?: CampaignParameters;
  readonly productId?: string;
  readonly cartId?: string;
};

export type RecordConsentBody = {
  /** Random, kept with the choice in the browser. */
  readonly consentId: string;
  readonly analytics: boolean;
  readonly marketing: boolean;
  readonly region: 'opt_in' | 'opt_out';
  readonly version: number;
};

export type StorefrontProductFeed = {
  /** Valid for a few minutes. */
  readonly url: string;
  readonly generatedAt: string;
};

/** By somebody who bought the product. */
export type StorefrontReview = {
  readonly rating: number;
  readonly title: string;
  readonly body: string;
  readonly authorName: string;
  readonly createdAt: string;
};

/** What a product’s published reviews add up to. */
export type Rating = {
  /** To one decimal place. */
  readonly average: number;
  readonly count: number;
};

export type ReviewableItem = {
  readonly productId: string;
  readonly title: string;
  readonly image: StorefrontImage | null;
  /** What this order’s shopper wrote about it. */
  readonly review: {
    readonly rating: number;
    readonly title: string;
    readonly body: string;
    readonly authorName: string;
    readonly status: 'pending' | 'published' | 'rejected';
  } | null;
};

/** Plain text. */
export type WriteReviewBody = {
  readonly rating: number;
  readonly title?: string;
  readonly body?: string;
  readonly authorName: string;
};

/** A theme of the store, by its instance. */
export type StorefrontThemeReference = {
  readonly id: string;
  readonly slug: string;
  readonly major: number;
  readonly themeVersion: string;
};

export type StorefrontCheckoutSettings = {
  /** The phone number. */
  readonly phone: 'hidden' | 'optional' | 'required';
  /** The company of an address. */
  readonly company: 'hidden' | 'optional' | 'required';
  /** Whether the shopper may write a note. */
  readonly orderNotes: boolean;
  /** Whether the shopper is offered marketing email. It is never chosen for them. */
  readonly marketingOptIn: boolean;
  /** Whether the shopper has to accept the terms before paying. */
  readonly termsRequired: boolean;
};

/** Pixels and when visitors are asked. */
export type StorefrontTracking = {
  /** `where_required`: visitors are asked in regions where the law wants consent before anything that is not necessary; elsewhere they can refuse. `everywhere`: always asked. */
  readonly consent: 'where_required' | 'everywhere';
  /** A Google Analytics 4 measurement ID; empty for none. */
  readonly googleAnalyticsId: string;
  /** A Meta pixel ID; empty for none. */
  readonly metaPixelId: string;
  /** A Google Tag Manager container ID; empty for none. */
  readonly tagManagerId: string;
};

export type StorefrontAppExtension = {
  /** `<app>/<handle>`, as an `app_block` setting holds it. */
  readonly id: string;
  readonly kind: 'block' | 'embed' | 'pixel';
  readonly name: string;
  /** Shown in a sandboxed frame, never run in the page. */
  readonly url: string;
  readonly consent: 'none' | 'analytics' | 'marketing';
};

export type StorefrontImage = {
  readonly id: string;
  /** The widest version of the image. */
  readonly url: string;
  /** Of the original, in pixels. */
  readonly width: number;
  readonly height: number;
  /** Empty when the merchant gave none. */
  readonly alt: string;
  readonly focalPoint: FocalPoint | null;
  /** Versions at its own aspect ratio, narrowest first, for a `srcset`. */
  readonly sizes: readonly {
    readonly width: number;
    readonly url: string;
  }[];
  /** Its color on average, `#rrggbb`, to show in its place while it loads; `null` when not known, and for an image that is transparent anywhere. */
  readonly placeholder: string | null;
};

/** `{ schemaVersion, sections, order }`, validated against the theme’s manifest. */
export type TemplateDocument = { readonly [name: string]: unknown };

/** A product as lists and cards show it. */
export type StorefrontProductSummary = {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  readonly vendor: string | null;
  readonly featuredImage: StorefrontImage | null;
  /** The lowest price of its variants. */
  readonly price: Money;
  /** The former price of the variant `price` comes from, when it is higher. */
  readonly compareAtPrice: Money | null;
  /** Whether the variants’ prices differ. */
  readonly priceVaries: boolean;
  /** Whether some variant can be bought. */
  readonly available: boolean;
  /** `null` without a review. */
  readonly rating: Rating | null;
  /** The product’s next image, which a card may show in place of the first. */
  readonly secondImage: StorefrontImage | null;
  /** What it comes in, such as its sizes and colors. */
  readonly options: readonly {
    readonly name: string;
    readonly values: readonly string[];
  }[];
  /** What a shopper can choose from a list. Empty for a product with more than 100: its own page has them all. */
  readonly variants: readonly {
    readonly id: string;
    /** One value per option, in their order. */
    readonly options: readonly string[];
    readonly available: boolean;
  }[];
};

export type Money = {
  /** In minor units of the currency. */
  readonly amount: number;
  /** ISO 4217. */
  readonly currency: string;
};

export type StorefrontVariant = {
  readonly id: string;
  readonly title: string;
  readonly sku: string | null;
  /** One value per option, in their order. */
  readonly options: readonly string[];
  readonly price: Money;
  readonly compareAtPrice: Money | null;
  readonly available: boolean;
  /** One of the product’s `images`. */
  readonly imageId: string | null;
  readonly metafields: readonly StorefrontMetafield[];
};

/** For search engines; `null` falls back. */
export type StorefrontSeo = {
  readonly title: string | null;
  readonly description: string | null;
};

/** A field of the merchant’s own that shoppers can be shown. */
export type StorefrontMetafield = {
  readonly key: MetafieldKey;
  readonly name: string;
  readonly type:
    | 'text'
    | 'multiline_text'
    | 'rich_text'
    | 'number'
    | 'boolean'
    | 'date'
    | 'color'
    | 'url'
    | 'image';
  readonly value: MetafieldValue;
  /** Of the type `image`. */
  readonly image: StorefrontImage | null;
};

/** What the collection can be filtered by, the most frequent values first. The counts of a facet follow every filter but its own, so that a second value of it can be added. */
export type StorefrontFacets = {
  readonly vendors: readonly StorefrontFacetValue[];
  readonly productTypes: readonly StorefrontFacetValue[];
  readonly tags: readonly StorefrontFacetValue[];
  readonly availability: {
    readonly available: number;
    readonly unavailable: number;
  };
  /** The range of the products’ lowest prices; `null` without products. */
  readonly price: {
    readonly min: Money;
    readonly max: Money;
  } | null;
  /** Each option by name, case aside, the one whose values count most first. Filter by a value with `option`, written as `optionFilterValue` writes it. At most 100 values in all. */
  readonly options: readonly {
    readonly name: string;
    readonly values: readonly StorefrontFacetValue[];
  }[];
};

export type StorefrontMenuItem = {
  readonly title: string;
  /** A store path (`/collections/lamps`) or the merchant’s own address, ready to link to. */
  readonly href: string;
  readonly items: readonly StorefrontMenuItem[];
};

export type StorefrontArticleSummary = {
  readonly id: string;
  readonly handle: string;
  readonly blog: StorefrontBlogReference;
  readonly title: string;
  /** Plain text; the merchant’s, if any. */
  readonly excerpt: string | null;
  readonly authorName: string | null;
  readonly tags: readonly string[];
  readonly image: StorefrontImage | null;
  readonly publishedAt: string;
};

export type StorefrontBlogReference = {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
};

/** A name and a value, such as an engraving’s text. */
export type CartPropertyInput = {
  readonly name: string;
  readonly value: string;
};

/** A name and a value, such as an engraving’s text. */
export type CartProperty = {
  readonly name: string;
  readonly value: string;
};

export type CartLine = {
  readonly id: string;
  readonly quantity: number;
  readonly properties: readonly CartProperty[];
  readonly variantId: string;
  /** `null` once no longer sold. */
  readonly productHandle: string | null;
  readonly productTitle: string;
  readonly variantTitle: string;
  readonly sku: string | null;
  /** One value per option, in their order. */
  readonly options: readonly string[];
  readonly image: StorefrontImage | null;
  readonly unitPrice: Money;
  readonly compareAtPrice: Money | null;
  /** Unit price × quantity. */
  readonly subtotal: Money;
  readonly discount: Money;
  readonly total: Money;
  readonly availability: CartLineAvailability;
  /** An item the store wrote itself: `variantId` then names nothing. */
  readonly isCustom: boolean;
};

/** Checked against its country’s format, and answered normalized. */
export type CheckoutAddress = {
  readonly firstName: string;
  readonly lastName: string;
  readonly company: string;
  readonly address1: string;
  readonly address2: string;
  readonly city: string;
  /** The state, province or region: the part after the country in its ISO 3166-2 code, such as `CA`. A name the platform knows is accepted and answered as its code. Empty where the country’s addresses name no region. */
  readonly regionCode: string;
  readonly postalCode: string;
  /** ISO 3166-1 alpha-2. */
  readonly countryCode: string;
};

/** The rate chosen, at its price now. */
export type CartShippingRate = {
  readonly code: string;
  readonly name: string;
  readonly amount: Money;
  readonly deliveryEstimate: string;
  readonly method: 'shipping' | 'pickup' | 'local_delivery';
};

export type CartDiscount = {
  /** As the merchant writes it. */
  readonly code: string;
  /** What the shopper reads beside it; may be empty. */
  readonly title: string;
  /** `null` once the discount is gone. */
  readonly kind: ('percentage' | 'fixed_amount' | 'free_shipping' | 'buy_x_get_y') | null;
  /** Whether it applies to the cart as it is. One that does not takes nothing off, and applies again once the cart fulfils its conditions. */
  readonly applicable: boolean;
  /** Why it does not apply; `null` when it does. */
  readonly reason:
    | (
        | 'not_found'
        | 'not_active'
        | 'not_started'
        | 'expired'
        | 'usage_limit_reached'
        | 'customer_limit_reached'
        | 'sign_in_needed'
        | 'not_eligible'
        | 'no_eligible_items'
        | 'minimum_subtotal'
        | 'minimum_quantity'
        | 'items_missing'
        | 'not_combinable'
        | 'better_discount'
      )
    | null;
  /** With the reason `minimum_subtotal`. */
  readonly minimumSubtotal: Money | null;
  /** With the reason `minimum_quantity`. */
  readonly minimumQuantity: number | null;
  /** What it takes off. Free shipping takes nothing before a shipping rate is chosen. */
  readonly amount: Money;
};

export type AutomaticCartDiscount = {
  readonly title: string;
  readonly kind: 'percentage' | 'fixed_amount' | 'free_shipping' | 'buy_x_get_y';
  /** What it takes off; see `CartDiscount.amount`. */
  readonly amount: Money;
};

export type CartTotals = {
  readonly subtotal: Money;
  readonly discountTotal: Money;
  /** `null` until a rate is chosen. */
  readonly shippingTotal: Money | null;
  readonly taxTotal: Money;
  readonly total: Money;
  readonly taxesIncluded: boolean;
  readonly calculationVersion: number;
};

/** What changed since the shopper last saw the cart. Each notice is answered once. */
export type CartNotice =
  | {
      readonly code: 'price_changed';
      readonly lineId: string;
      readonly previousPrice: Money;
      readonly price: Money;
    }
  | {
      readonly code: 'availability_changed';
      readonly lineId: string;
      readonly availability: CartLineAvailability;
    };

/** Checked against its country’s format, and answered normalized. */
export type CheckoutAddressInput = {
  readonly firstName?: string;
  readonly lastName?: string;
  readonly company?: string;
  readonly address1: string;
  readonly address2?: string;
  readonly city?: string;
  /** The state, province or region: the part after the country in its ISO 3166-2 code, such as `CA`. A name the platform knows is accepted and answered as its code. Empty where the country’s addresses name no region. */
  readonly regionCode?: string;
  readonly postalCode?: string;
  /** ISO 3166-1 alpha-2. */
  readonly countryCode: string;
};

export type ShippingRateOffer = {
  /** Names the rate when it is chosen. */
  readonly code: string;
  readonly name: string;
  /** Before discounts and tax. */
  readonly amount: Money;
  /** In the merchant’s words; may be empty. */
  readonly deliveryEstimate: string;
  readonly selected: boolean;
  readonly method: 'shipping' | 'pickup' | 'local_delivery';
  /** Where and when to collect it, or when it is brought. */
  readonly instructions: string;
};

export type CheckoutPaymentMethod = {
  readonly id: string;
  /** As the merchant calls it. */
  readonly name: string;
  /** `redirect`: pay on the provider’s page, after creating a payment session; `manual`: complete the checkout directly, and pay the merchant later. */
  readonly flow: 'redirect' | 'manual';
  /** For a manual method; may be empty. */
  readonly instructions: string;
  /** A sandbox: no money moves. */
  readonly test: boolean;
};

export type MoneyInput = {
  /** In minor units of the currency. */
  readonly amount: number;
  /** ISO 4217. */
  readonly currency: string;
};

export type PlacedOrder = {
  readonly id: string;
  /** The order number as people read it. */
  readonly name: string;
  /** Opens the order’s status page. Whoever has it sees the order. */
  readonly statusToken: string;
};

export type StorefrontOrderLine = {
  /** What was bought; it may be for sale no more. */
  readonly variantId: string | null;
  readonly title: string;
  readonly variantTitle: string;
  readonly quantity: number;
  readonly properties: readonly CartProperty[];
  readonly image: StorefrontImage | null;
  readonly unitPrice: Money;
  readonly subtotal: Money;
  readonly discount: Money;
  readonly total: Money;
};

/** Consent to marketing emails. */
export type MarketingConsent = {
  readonly accepted: boolean;
  /** `null` when never asked. */
  readonly changedAt: string | null;
  /** `email_link`: with the link at the end of a marketing email. `complaint`: they called an email of the store spam. */
  readonly source:
    | ('checkout' | 'account' | 'newsletter' | 'admin' | 'import' | 'email_link' | 'complaint')
    | null;
};

export type CampaignParameters = {
  readonly source?: string;
  readonly medium?: string;
  readonly campaign?: string;
  readonly term?: string;
  readonly content?: string;
  readonly clickFrom?: 'google' | 'facebook' | 'tiktok' | 'bing';
};

/** The point crops keep in view, relative to the image’s width and height. */
export type FocalPoint = {
  /** From the left edge (0) to the right (1). */
  readonly x: number;
  /** From the top edge (0) to the bottom (1). */
  readonly y: number;
};

export type MetafieldKey = string;

/** A `number` is a number, a `boolean` true or false, and every other type a string: a `date` as `2026-12-24`, a `color` as `#rrggbb`, an `image` the identifier of a library image, `rich_text` as HTML, sanitized when stored. */
export type MetafieldValue = string | number | boolean;

export type StorefrontFacetValue = {
  readonly value: string;
  readonly count: number;
};

export type CartLineAvailability = {
  /** Whether the line can be bought as it is. A line that cannot must be removed or reduced before checkout. */
  readonly available: boolean;
  /** `unavailable`: the product is no longer sold; `insufficient_stock`: fewer units are available than the line has. `null` when available. */
  readonly reason: ('unavailable' | 'insufficient_stock') | null;
  /** How many units can be bought; `null` when there is no limit. */
  readonly quantityAvailable: number | null;
};

/** What each operation takes and answers. */
export interface Operations {
  /**
   * Get the store.
   * The public profile of the store of the credential, whatever its status. A host no store is served at answers 404.
   */
  readonly getStorefrontStore: {
    readonly request: { readonly params?: never };
    readonly response: StorefrontStore;
  };
  /**
   * Get the theme.
   * The published theme with its settings, or with `X-Preview-Token` the draft it names, unpublished changes included.
   */
  readonly getStorefrontTheme: {
    readonly request: { readonly params?: never };
    readonly response: StorefrontTheme;
  };
  /**
   * Get a template of the theme.
   * Of the published theme, or of the draft `X-Preview-Token` names.
   */
  readonly getStorefrontTemplate: {
    readonly request: {
      readonly params: {
        /** A template type, an alternate such as `product.gift`, or a section group. */
        readonly key: string;
      };
    };
    readonly response: StorefrontTemplate;
  };
  /**
   * List products.
   * Active products only.
   */
  readonly listStorefrontProducts: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** `field` sorts ascending, `-field` descending. Default: `-createdAt`. */
        readonly sort?: 'createdAt' | '-createdAt' | 'title' | '-title';
        /** Comma-separated identifiers, at most 100: exactly these, in this order, on one page, without those shoppers cannot see. The other parameters are then ignored. */
        readonly ids?: string;
      };
    };
    readonly response: StorefrontProductList;
  };
  /**
   * Get a product.
   * A product that is not active answers 404.
   */
  readonly getStorefrontProduct: {
    readonly request: {
      readonly params: {
        /** The handle, case aside, or the identifier. */
        readonly productHandle: string;
      };
    };
    readonly response: StorefrontProduct;
  };
  /**
   * List products related to a product.
   * Active products that share collections, a product type or a vendor with it, the closest first and the newest among equals.
   */
  readonly listStorefrontRecommendations: {
    readonly request: {
      readonly params: {
        /** The handle, case aside, or the identifier. */
        readonly productHandle: string;
      };
      readonly query?: {
        /** At most 12. */
        readonly limit?: number;
      };
    };
    readonly response: StorefrontRecommendations;
  };
  /**
   * List collections.
   * Published collections only.
   */
  readonly listStorefrontCollections: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** `field` sorts ascending, `-field` descending. Default: `title`. */
        readonly sort?: 'title' | '-title' | 'createdAt' | '-createdAt';
        /** Comma-separated identifiers, at most 100: exactly these, in this order, on one page, without those shoppers cannot see. The other parameters are then ignored. */
        readonly ids?: string;
      };
    };
    readonly response: StorefrontCollectionList;
  };
  /**
   * Get a collection.
   * A collection that is not published answers 404.
   */
  readonly getStorefrontCollection: {
    readonly request: {
      readonly params: {
        /** The handle, case aside, or the identifier. */
        readonly collectionHandle: string;
      };
    };
    readonly response: StorefrontCollection;
  };
  /**
   * List the products of a collection.
   * Its active products. Filters combine, and any value of a repeated filter matches. Filtered pages come from the search engine, seconds behind the catalog, and answer 503 while it is unavailable; pages without filters never need it.
   */
  readonly listStorefrontCollectionProducts: {
    readonly request: {
      readonly params: {
        /** The handle, case aside, or the identifier. */
        readonly collectionHandle: string;
      };
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** `field` ascending, `-field` descending. Default: the collection’s own order. */
        readonly sort?: 'title' | '-title' | 'price' | '-price' | 'createdAt' | '-createdAt';
        /** `true`: products that can be bought; `false`: the others. */
        readonly available?: string;
        /** This vendor, case aside. Repeat it for any of several values. */
        readonly vendor?: string | readonly string[];
        /** This product type, case aside. Repeat it for any of several values. */
        readonly productType?: string | readonly string[];
        /** Products with this tag. Repeat it for any of several values. */
        readonly tag?: string | readonly string[];
        /** An option’s value, `Name:Value`, the name’s `\` and `:` escaped with `\`; case aside. Repeat it: any value of one option matches, and every option named must match. */
        readonly option?: string | readonly string[];
        readonly 'price[gte]'?: number;
        readonly 'price[gt]'?: number;
        readonly 'price[lte]'?: number;
        readonly 'price[lt]'?: number;
        /** Whether to answer `facets`. */
        readonly facets?: string;
      };
    };
    readonly response: StorefrontCollectionProducts;
  };
  /**
   * Search products.
   * Active products whose title, vendor, product type, tags or option values hold the words, typing mistakes forgiven, the most relevant first; with the filters of a collection. Results come from the search engine, seconds behind the catalog, and stop at 1000; while the engine is unavailable the route answers 503.
   */
  readonly searchStorefrontProducts: {
    readonly request: {
      readonly query: {
        /** The words searched for. */
        readonly q: string;
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** `field` ascending, `-field` descending. Default: the most relevant first. */
        readonly sort?: 'title' | '-title' | 'price' | '-price' | 'createdAt' | '-createdAt';
        /** `true`: products that can be bought; `false`: the others. */
        readonly available?: string;
        /** This vendor, case aside. Repeat it for any of several values. */
        readonly vendor?: string | readonly string[];
        /** This product type, case aside. Repeat it for any of several values. */
        readonly productType?: string | readonly string[];
        /** Products with this tag. Repeat it for any of several values. */
        readonly tag?: string | readonly string[];
        /** An option’s value, `Name:Value`, the name’s `\` and `:` escaped with `\`; case aside. Repeat it: any value of one option matches, and every option named must match. */
        readonly option?: string | readonly string[];
        readonly 'price[gte]'?: number;
        readonly 'price[gt]'?: number;
        readonly 'price[lte]'?: number;
        readonly 'price[lt]'?: number;
        /** Whether to answer `facets`. */
        readonly facets?: string;
      };
    };
    readonly response: StorefrontSearchResults;
  };
  /**
   * Suggest while a shopper types.
   * Predictive search: the most relevant active products for the words, the last of them taken as the start of a word, and the published collections whose title holds them. Answers 503 while the search engine is unavailable.
   */
  readonly suggestStorefrontSearch: {
    readonly request: {
      readonly query: {
        /** What the shopper has typed so far. */
        readonly q: string;
        /** Of each kind, at most 10. */
        readonly limit?: number;
      };
    };
    readonly response: StorefrontSearchSuggestions;
  };
  /**
   * Get a menu.
   * A menu by its handle, such as `main-menu`, or its identifier, with every link resolved to where it goes.
   */
  readonly getStorefrontMenu: {
    readonly request: {
      readonly params: {
        /** The handle, case aside, or the identifier. */
        readonly menuHandle: string;
      };
    };
    readonly response: StorefrontMenu;
  };
  /**
   * Get a policy.
   * 404 while the store has not written it; `GET /store` lists those it has.
   */
  readonly getStorefrontPolicy: {
    readonly request: {
      readonly params: {
        readonly policyType: 'refund' | 'privacy' | 'terms' | 'shipping';
      };
    };
    readonly response: StorefrontPolicy;
  };
  /**
   * Count what the sitemaps list.
   * How many active products, published collections, pages, blogs and articles the store has.
   */
  readonly getStorefrontSitemap: {
    readonly request: { readonly params?: never };
    readonly response: StorefrontSitemap;
  };
  /**
   * List a page of a sitemap.
   * The handles of what shoppers can see of a kind, 5000 a page, in  an order that stays put as they change; a page past the last is empty.
   */
  readonly listStorefrontSitemapEntries: {
    readonly request: {
      readonly params: {
        readonly resource: 'products' | 'collections' | 'pages' | 'blogs' | 'articles';
      };
      readonly query?: {
        /** From 1. */
        readonly page?: number;
      };
    };
    readonly response: StorefrontSitemapEntries;
  };
  /**
   * Get pages by identifier.
   * Those of `ids` that shoppers can see, in its order; for links to them.
   */
  readonly listStorefrontPages: {
    readonly request: {
      readonly query?: {
        /** Comma-separated identifiers, at most 100: exactly these, in this order, on one page, without those shoppers cannot see. The other parameters are then ignored. */
        readonly ids?: string;
      };
    };
    readonly response: StorefrontPageList;
  };
  /**
   * Get a page.
   * A page that is hidden answers 404.
   */
  readonly getStorefrontPage: {
    readonly request: {
      readonly params: {
        /** The handle, case aside, or the identifier. */
        readonly pageHandle: string;
      };
    };
    readonly response: StorefrontPage;
  };
  /**
   * List blogs.
   * By title, at most 20.
   */
  readonly listStorefrontBlogs: {
    readonly request: { readonly params?: never };
    readonly response: StorefrontBlogList;
  };
  /** Get a blog. */
  readonly getStorefrontBlog: {
    readonly request: {
      readonly params: {
        /** The handle, case aside, or the identifier. */
        readonly blogHandle: string;
      };
    };
    readonly response: StorefrontBlog;
  };
  /**
   * List a blog’s articles.
   * Published ones, the newest first.
   */
  readonly listStorefrontArticles: {
    readonly request: {
      readonly params: {
        /** The handle, case aside, or the identifier. */
        readonly blogHandle: string;
      };
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** Case aside. */
        readonly tag?: string;
      };
    };
    readonly response: StorefrontArticleList;
  };
  /**
   * Get an article.
   * One that is hidden, or published in the future, answers 404.
   */
  readonly getStorefrontArticle: {
    readonly request: {
      readonly params: {
        /** The handle, case aside, or the identifier. */
        readonly blogHandle: string;
        /** The handle, case aside, or the identifier. */
        readonly articleHandle: string;
      };
    };
    readonly response: StorefrontArticle;
  };
  /**
   * Find where an old address leads.
   * For an address that shows nothing: the page of an address comes before any redirect.
   */
  readonly resolveStorefrontRedirect: {
    readonly request: {
      readonly query: {
        /** The path as shoppers read it, decoded, without a query; case aside. */
        readonly path: string;
      };
    };
    readonly response: StorefrontRedirect;
  };
  /**
   * Send the store a message.
   * Emails it to the store’s contact address, and keeps it for 30 days. 429 after too many messages from one address or to one store.
   */
  readonly submitContactForm: {
    readonly request: {
      readonly body: SubmitContactFormBody;
      readonly idempotencyKey?: string;
    };
    readonly response: undefined;
  };
  /**
   * Sign up for the newsletter.
   * Records the consent to marketing emails with its time and source, for a new customer or one the store has. Always 202, which never tells whether the store knows the email. 429 after too many from one address.
   */
  readonly subscribeToNewsletter: {
    readonly request: {
      readonly body: SubscribeToNewsletterBody;
      readonly idempotencyKey?: string;
    };
    readonly response: undefined;
  };
  /**
   * Give the password of a protected store.
   * For the platform’s storefront: the access key a visitor holds from then on. 403 for a wrong password, and while the store asks for none. 429 after too many tries from one address.
   */
  readonly openStorefront: {
    readonly request: {
      readonly body: OpenStorefrontBody;
      readonly idempotencyKey?: string;
    };
    readonly response: StorefrontAccess;
  };
  /**
   * Create a cart.
   * Without signing in. Answers the cart with its token, which every other cart route needs. 409 `insufficient_stock` when a line asks more than is available of a variant that stops selling; 422 when a variant cannot be bought.
   */
  readonly createCart: {
    readonly request: {
      readonly body: CreateCartBody;
      readonly idempotencyKey?: string;
    };
    readonly response: CreatedCart;
  };
  /**
   * Get a cart.
   * Recalculated from live prices and stock, with what changed since the last visit.
   */
  readonly getCart: {
    readonly request: {
      readonly params: {
        readonly cartId: string;
      };
      readonly cartToken: string;
    };
    readonly response: Cart;
  };
  /**
   * Change a cart’s contact, addresses, note or attributes.
   * What is left out stays as it is; an address and the attributes are replaced as a whole. A cart being paid for gives its payment up first, as with every change. A completed cart answers 409.
   */
  readonly updateCart: {
    readonly request: {
      readonly params: {
        readonly cartId: string;
      };
      readonly body: UpdateCartBody;
      readonly cartToken: string;
    };
    readonly response: Cart;
  };
  /**
   * Add a line.
   * A line with the same variant and properties gains the quantity. 409 `insufficient_stock` when the line would hold more than is available of a variant that stops selling, with `meta.available`; 422 when the variant cannot be bought or the cart is full.
   */
  readonly addCartLine: {
    readonly request: {
      readonly params: {
        readonly cartId: string;
      };
      readonly body: CartLineInput;
      readonly idempotencyKey?: string;
      readonly cartToken: string;
    };
    readonly response: Cart;
  };
  /**
   * Change a line.
   * Its quantity or its properties. A larger quantity is checked as an added line is; a smaller one is always accepted.
   */
  readonly updateCartLine: {
    readonly request: {
      readonly params: {
        readonly cartId: string;
        readonly lineId: string;
      };
      readonly body: UpdateCartLineBody;
      readonly cartToken: string;
    };
    readonly response: Cart;
  };
  /**
   * Remove a line.
   * Answers the cart without it.
   */
  readonly removeCartLine: {
    readonly request: {
      readonly params: {
        readonly cartId: string;
        readonly lineId: string;
      };
      readonly cartToken: string;
    };
    readonly response: Cart;
  };
  /**
   * Apply a discount code.
   * In any case. It takes the place of the code the cart has. 422 `discount_not_applicable` when it does not apply, with the reason in `meta.reason` (see `CartDiscount.reason`) and, for a minimum, `meta.minimumAmount` or `meta.minimumQuantity`; the cart is then unchanged.
   */
  readonly applyCartDiscountCode: {
    readonly request: {
      readonly params: {
        readonly cartId: string;
      };
      readonly body: ApplyCartDiscountCodeBody;
      readonly idempotencyKey?: string;
      readonly cartToken: string;
    };
    readonly response: Cart;
  };
  /**
   * Remove a discount code.
   * Answers the cart without it, also when it was not there.
   */
  readonly removeCartDiscountCode: {
    readonly request: {
      readonly params: {
        readonly cartId: string;
        readonly code: string;
      };
      readonly cartToken: string;
    };
    readonly response: Cart;
  };
  /**
   * Make a cart the signed-in customer’s.
   * Merges the cart of this device, named by its identifier and token, with the cart the customer left on another: lines of the same variant and properties hold the larger of the two quantities, and the others are added. Answers the one cart with a new token; an earlier token of it stops working, and the device that held it claims again. 404 when the customer has no cart and none, or one that is gone, was named.
   */
  readonly claimCart: {
    readonly request: {
      readonly body: ClaimCartBody;
      readonly customerToken: string;
    };
    readonly response: CreatedCart;
  };
  /**
   * List the shipping rates of a cart.
   * For its shipping address, its weight and what its goods cost after discounts.
   */
  readonly listCartShippingRates: {
    readonly request: {
      readonly params: {
        readonly cartId: string;
      };
      readonly cartToken: string;
    };
    readonly response: ShippingOffer;
  };
  /**
   * Choose a shipping rate.
   * Answers the cart with its final totals. 422 for a rate that is not offered. A choice that is no longer offered once the cart changed is dropped.
   */
  readonly selectCartShippingRate: {
    readonly request: {
      readonly params: {
        readonly cartId: string;
      };
      readonly body: SelectShippingRateBody;
      readonly cartToken: string;
    };
    readonly response: Cart;
  };
  /**
   * List how a cart can be paid.
   * In the merchant’s order. A method whose provider does not answer is left out for a while. `required` is false when there is nothing to pay: complete the checkout without a method.
   */
  readonly listCheckoutPaymentMethods: {
    readonly request: {
      readonly params: {
        readonly cartId: string;
      };
      readonly cartToken: string;
    };
    readonly response: CheckoutPaymentMethods;
  };
  /**
   * Start a payment.
   * Locks the cart, freezes its totals, holds its stock and claims its discount, then asks the provider for a payment of exactly that amount. The same method again answers the same payment while it is open; another method gives the first one up. Changing the cart gives the payment up too. 422 with what is missing; 409 `insufficient_stock` or 422 `discount_not_applicable` when something was lost to another shopper; 503 `provider_unavailable`, after which another method may be used.
   */
  readonly createPaymentSession: {
    readonly request: {
      readonly params: {
        readonly cartId: string;
      };
      readonly body: CreatePaymentSessionBody;
      readonly cartToken: string;
    };
    readonly response: PaymentSession;
  };
  /**
   * Complete the checkout.
   * With `paymentSessionId`: asks the provider, takes the money of an approved payment and makes the order. `pending` while the payment has no outcome yet; 402 when it was declined or its time is over, and the cart is open again. With `paymentMethodId`: a manual method, whose order waits for its payment. With neither: a cart with nothing to pay. A cart makes one order, however often and by whomever it is completed: the same order is answered again.
   */
  readonly completeCheckout: {
    readonly request: {
      readonly params: {
        readonly cartId: string;
      };
      readonly body: CompleteCheckoutBody;
      readonly cartToken: string;
    };
    readonly response: CheckoutCompletion;
  };
  /**
   * Get an order by the token of its status page.
   * As it was placed, with what became of it. A token of no order of this store answers 404.
   */
  readonly getStorefrontOrder: {
    readonly request: {
      readonly params: {
        readonly orderToken: string;
      };
    };
    readonly response: StorefrontOrder;
  };
  /**
   * Ask for a sign-in code.
   * Emails a six-digit code, valid for ten minutes and five attempts; a new one replaces the last. Always 202, whether or not the store knows the email. 403 while the store offers no accounts; 429 after too many requests for one email or from one address.
   */
  readonly requestCustomerCode: {
    readonly request: {
      readonly body: RequestCustomerCodeBody;
      readonly idempotencyKey?: string;
    };
    readonly response: undefined;
  };
  /**
   * Sign in with a code.
   * Answers a session of this store. The first sign-in registers the customer. A wrong, used or expired code, and a disabled account, all answer the same 422 (`invalid_code`).
   */
  readonly verifyCustomerCode: {
    readonly request: {
      readonly body: VerifyCustomerCodeBody;
    };
    readonly response: CustomerSession;
  };
  /**
   * Sign out.
   * Ends the session; a session that has ended already answers the same.
   */
  readonly signOutCustomer: {
    readonly request: {
      readonly idempotencyKey?: string;
      readonly customerToken: string;
    };
    readonly response: undefined;
  };
  /** Get the signed-in customer. */
  readonly getCustomerProfile: {
    readonly request: {
      readonly customerToken: string;
    };
    readonly response: CustomerProfile;
  };
  /**
   * Change the signed-in customer.
   * The email is what signs in, and does not change here.
   */
  readonly updateCustomerProfile: {
    readonly request: {
      readonly body: UpdateCustomerProfileBody;
      readonly customerToken: string;
    };
    readonly response: CustomerProfile;
  };
  /** List the signed-in customer’s addresses. */
  readonly listOwnAddresses: {
    readonly request: {
      readonly customerToken: string;
    };
    readonly response: OwnAddresses;
  };
  /** Add an address. */
  readonly createOwnAddress: {
    readonly request: {
      readonly body: CustomerAddressInput;
      readonly idempotencyKey?: string;
      readonly customerToken: string;
    };
    readonly response: CustomerAddress;
  };
  /** Change an address. */
  readonly updateOwnAddress: {
    readonly request: {
      readonly params: {
        readonly addressId: string;
      };
      readonly body: UpdateCustomerAddressBody;
      readonly customerToken: string;
    };
    readonly response: CustomerAddress;
  };
  /** Delete an address. */
  readonly deleteOwnAddress: {
    readonly request: {
      readonly params: {
        readonly addressId: string;
      };
      readonly customerToken: string;
    };
    readonly response: undefined;
  };
  /**
   * Get what a customer is sent.
   * With the token of a marketing email. 404 for a token of another store, or none.
   */
  readonly getEmailPreferences: {
    readonly request: {
      readonly params: {
        readonly token: string;
      };
    };
    readonly response: EmailPreferences;
  };
  /**
   * Unsubscribe, or subscribe again.
   * Recorded with the time and the source `email_link` when it changes.
   */
  readonly updateEmailPreferences: {
    readonly request: {
      readonly params: {
        readonly token: string;
      };
      readonly body: UpdateEmailPreferencesBody;
    };
    readonly response: EmailPreferences;
  };
  /**
   * List the signed-in customer’s orders.
   * The newest first.
   */
  readonly listOwnOrders: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
      };
      readonly customerToken: string;
    };
    readonly response: {
      readonly data: readonly OwnOrder[];
      readonly page: PageInfo;
    };
  };
  /**
   * Record what a visitor did.
   * For first-party measurement. Send it only for a visitor who may be counted: where the law asks for consent, after it was given. Of the shopper’s address and browser the platform keeps a pseudonym that changes daily, and nothing else. `add_to_cart` and `checkout_started` count only in a session a `page_view` began. Always 204, also for a crawler, which is not counted.
   */
  readonly recordStorefrontEvent: {
    readonly request: {
      readonly body: RecordStorefrontEventBody;
      readonly idempotencyKey?: string;
    };
    readonly response: undefined;
  };
  /**
   * Record what a visitor chose.
   * Kept as proof of the choice, under an identifier made at random in the browser that nothing else has. Without `analytics` the visit under way is forgotten at once.
   */
  readonly recordConsent: {
    readonly request: {
      readonly body: RecordConsentBody;
      readonly idempotencyKey?: string;
    };
    readonly response: undefined;
  };
  /**
   * Get where a product feed can be read.
   * The file as it was last made (RSS 2.0 with Google’s `g:` attributes).
   */
  readonly getStorefrontProductFeed: {
    readonly request: {
      readonly params: {
        readonly channel: 'google' | 'meta';
      };
    };
    readonly response: StorefrontProductFeed;
  };
  /**
   * List the reviews of a product.
   * Those the store shows, the newest first.
   */
  readonly listStorefrontReviews: {
    readonly request: {
      readonly params: {
        readonly productHandle: string;
      };
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
      };
    };
    readonly response: {
      readonly data: readonly StorefrontReview[];
      readonly page: PageInfo;
      readonly rating: Rating | null;
    };
  };
  /**
   * List what of an order can be reviewed.
   * Each product once, when it has reached the shopper: none of a cancelled, refunded, unpaid or test order.
   */
  readonly listOrderReviews: {
    readonly request: {
      readonly params: {
        readonly orderToken: string;
      };
    };
    readonly response: {
      readonly data: readonly ReviewableItem[];
    };
  };
  /**
   * Review a product of an order.
   * Once per order and product; again, it replaces what was written, which staff then see anew. 404 for what cannot be reviewed. Limited per shopper.
   */
  readonly writeReview: {
    readonly request: {
      readonly params: {
        readonly orderToken: string;
        readonly productId: string;
      };
      readonly body: WriteReviewBody;
    };
    readonly response: ReviewableItem;
  };
}

export const OPERATIONS = {
  getStorefrontStore: { method: 'GET', path: '/storefront/v1/store' },
  getStorefrontTheme: { method: 'GET', path: '/storefront/v1/theme' },
  getStorefrontTemplate: { method: 'GET', path: '/storefront/v1/theme/templates/{key}' },
  listStorefrontProducts: { method: 'GET', path: '/storefront/v1/products' },
  getStorefrontProduct: { method: 'GET', path: '/storefront/v1/products/{productHandle}' },
  listStorefrontRecommendations: {
    method: 'GET',
    path: '/storefront/v1/products/{productHandle}/recommendations',
  },
  listStorefrontCollections: { method: 'GET', path: '/storefront/v1/collections' },
  getStorefrontCollection: { method: 'GET', path: '/storefront/v1/collections/{collectionHandle}' },
  listStorefrontCollectionProducts: {
    method: 'GET',
    path: '/storefront/v1/collections/{collectionHandle}/products',
  },
  searchStorefrontProducts: { method: 'GET', path: '/storefront/v1/search' },
  suggestStorefrontSearch: { method: 'GET', path: '/storefront/v1/search/suggest' },
  getStorefrontMenu: { method: 'GET', path: '/storefront/v1/menus/{menuHandle}' },
  getStorefrontPolicy: { method: 'GET', path: '/storefront/v1/policies/{policyType}' },
  getStorefrontSitemap: { method: 'GET', path: '/storefront/v1/sitemap' },
  listStorefrontSitemapEntries: { method: 'GET', path: '/storefront/v1/sitemap/{resource}' },
  listStorefrontPages: { method: 'GET', path: '/storefront/v1/pages' },
  getStorefrontPage: { method: 'GET', path: '/storefront/v1/pages/{pageHandle}' },
  listStorefrontBlogs: { method: 'GET', path: '/storefront/v1/blogs' },
  getStorefrontBlog: { method: 'GET', path: '/storefront/v1/blogs/{blogHandle}' },
  listStorefrontArticles: { method: 'GET', path: '/storefront/v1/blogs/{blogHandle}/articles' },
  getStorefrontArticle: {
    method: 'GET',
    path: '/storefront/v1/blogs/{blogHandle}/articles/{articleHandle}',
  },
  resolveStorefrontRedirect: { method: 'GET', path: '/storefront/v1/redirects/resolve' },
  submitContactForm: { method: 'POST', path: '/storefront/v1/forms/contact', idempotent: true },
  subscribeToNewsletter: {
    method: 'POST',
    path: '/storefront/v1/forms/newsletter',
    idempotent: true,
  },
  openStorefront: { method: 'POST', path: '/storefront/v1/password', idempotent: true },
  createCart: { method: 'POST', path: '/storefront/v1/carts', idempotent: true },
  getCart: { method: 'GET', path: '/storefront/v1/carts/{cartId}' },
  updateCart: { method: 'PATCH', path: '/storefront/v1/carts/{cartId}' },
  addCartLine: { method: 'POST', path: '/storefront/v1/carts/{cartId}/lines', idempotent: true },
  updateCartLine: { method: 'PATCH', path: '/storefront/v1/carts/{cartId}/lines/{lineId}' },
  removeCartLine: { method: 'DELETE', path: '/storefront/v1/carts/{cartId}/lines/{lineId}' },
  applyCartDiscountCode: {
    method: 'POST',
    path: '/storefront/v1/carts/{cartId}/discount-codes',
    idempotent: true,
  },
  removeCartDiscountCode: {
    method: 'DELETE',
    path: '/storefront/v1/carts/{cartId}/discount-codes/{code}',
  },
  claimCart: { method: 'POST', path: '/storefront/v1/carts/claim' },
  listCartShippingRates: { method: 'GET', path: '/storefront/v1/carts/{cartId}/shipping-rates' },
  selectCartShippingRate: { method: 'PUT', path: '/storefront/v1/carts/{cartId}/shipping-rate' },
  listCheckoutPaymentMethods: {
    method: 'GET',
    path: '/storefront/v1/carts/{cartId}/payment-methods',
  },
  createPaymentSession: { method: 'POST', path: '/storefront/v1/carts/{cartId}/payment-sessions' },
  completeCheckout: { method: 'POST', path: '/storefront/v1/carts/{cartId}/complete' },
  getStorefrontOrder: { method: 'GET', path: '/storefront/v1/orders/{orderToken}' },
  requestCustomerCode: {
    method: 'POST',
    path: '/storefront/v1/customers/auth/code',
    idempotent: true,
  },
  verifyCustomerCode: { method: 'POST', path: '/storefront/v1/customers/auth/verify' },
  signOutCustomer: {
    method: 'POST',
    path: '/storefront/v1/customers/auth/logout',
    idempotent: true,
  },
  getCustomerProfile: { method: 'GET', path: '/storefront/v1/customers/me' },
  updateCustomerProfile: { method: 'PATCH', path: '/storefront/v1/customers/me' },
  listOwnAddresses: { method: 'GET', path: '/storefront/v1/customers/me/addresses' },
  createOwnAddress: {
    method: 'POST',
    path: '/storefront/v1/customers/me/addresses',
    idempotent: true,
  },
  updateOwnAddress: { method: 'PATCH', path: '/storefront/v1/customers/me/addresses/{addressId}' },
  deleteOwnAddress: { method: 'DELETE', path: '/storefront/v1/customers/me/addresses/{addressId}' },
  getEmailPreferences: { method: 'GET', path: '/storefront/v1/email-preferences/{token}' },
  updateEmailPreferences: { method: 'PUT', path: '/storefront/v1/email-preferences/{token}' },
  listOwnOrders: { method: 'GET', path: '/storefront/v1/customers/me/orders' },
  recordStorefrontEvent: { method: 'POST', path: '/storefront/v1/events', idempotent: true },
  recordConsent: { method: 'POST', path: '/storefront/v1/consent', idempotent: true },
  getStorefrontProductFeed: { method: 'GET', path: '/storefront/v1/product-feeds/{channel}' },
  listStorefrontReviews: { method: 'GET', path: '/storefront/v1/products/{productHandle}/reviews' },
  listOrderReviews: { method: 'GET', path: '/storefront/v1/orders/{orderToken}/reviews' },
  writeReview: { method: 'PUT', path: '/storefront/v1/orders/{orderToken}/reviews/{productId}' },
} as const;
