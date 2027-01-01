// Generated from the OpenAPI document by `pnpm gen:sdk`. Do not edit.

export type Store = {
  readonly id: string;
  readonly organizationId: string;
  readonly handle: string;
  readonly name: string;
  readonly status: 'trial' | 'active' | 'past_due' | 'suspended' | 'closed';
  readonly countryCode: string;
  readonly currencyCode: string;
  readonly timezone: string;
  readonly defaultLocale: string;
  /** The hostname the storefront is served at, at first `<handle>.<STORES_DOMAIN>`. */
  readonly primaryDomain: string;
  readonly createdAt: string;
  readonly launchedAt: string | null;
  /** A partner’s store to build and test in: free without an end, never launched, never with live payments. */
  readonly isDevelopment: boolean;
  /** Who stopped the store: `billing` lets it go when somebody pays, `platform` only by staff. */
  readonly suspendedBy: ('billing' | 'platform') | null;
  /** Of a closed store: until then it can be reopened, and then its data is deleted. */
  readonly deletesAt: string | null;
};

/** The general settings of a store. */
export type GeneralSettings = {
  /** The store’s name. */
  readonly name: string;
  /** IANA time zone of reports and dates. */
  readonly timezone: string;
  /** Where customers write to; also the sender’s reply address. Empty when not set. */
  readonly contactEmail: '' | string;
  /** The registered name of the business, for invoices and policies; may be empty. */
  readonly legalName: string;
  readonly address: BusinessAddress;
  readonly unitSystem: 'metric' | 'imperial';
  /** The default weight unit of products, of the unit system (`kg` or `g` for metric, `lb` or `oz` for imperial); otherwise the issue `weight_unit_mismatch`. */
  readonly weightUnit: 'kg' | 'g' | 'lb' | 'oz';
  /** Printed around the order number, without spaces; may be empty. */
  readonly orderNumberPrefix: string;
  /** Printed around the order number, without spaces; may be empty. */
  readonly orderNumberSuffix: string;
  readonly version: number;
};

/** Omitted fields stay as they are; an address replaces the whole address. */
export type UpdateGeneralSettingsRequest = {
  /** The store’s name. */
  readonly name?: string;
  /** IANA time zone of reports and dates. */
  readonly timezone?: string;
  /** Where customers write to; also the sender’s reply address. Empty when not set. */
  readonly contactEmail?: '' | string;
  /** The registered name of the business, for invoices and policies; may be empty. */
  readonly legalName?: string;
  readonly address?: BusinessAddressInput;
  readonly unitSystem?: 'metric' | 'imperial';
  /** The default weight unit of products, of the unit system (`kg` or `g` for metric, `lb` or `oz` for imperial); otherwise the issue `weight_unit_mismatch`. */
  readonly weightUnit?: 'kg' | 'g' | 'lb' | 'oz';
  /** Printed around the order number, without spaces; may be empty. */
  readonly orderNumberPrefix?: string;
  /** Printed around the order number, without spaces; may be empty. */
  readonly orderNumberSuffix?: string;
};

/** Customer accounts. */
export type CustomerAccountsSettings = {
  /** Whether shoppers can sign in to an account with a code sent by email. While off, no one signs in and signed-in shoppers do not reach their account; customers are kept. */
  readonly enabled: boolean;
  readonly version: number;
};

export type UpdateCustomerAccountsSettingsRequest = {
  /** Whether shoppers can sign in to an account with a code sent by email. While off, no one signs in and signed-in shoppers do not reach their account; customers are kept. */
  readonly enabled?: boolean;
};

/** What the checkout asks for. */
export type CheckoutSettings = {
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
  /** When the money of a payment is taken: at once, or by staff later. Only of payment methods that can hold a payment (`canHoldPayments`); the others take it at once. */
  readonly captureMode: 'automatic' | 'manual';
  readonly recovery: CheckoutRecovery;
  readonly version: number;
};

export type UpdateCheckoutSettingsRequest = {
  /** The phone number. */
  readonly phone?: 'hidden' | 'optional' | 'required';
  /** The company of an address. */
  readonly company?: 'hidden' | 'optional' | 'required';
  /** Whether the shopper may write a note. */
  readonly orderNotes?: boolean;
  /** Whether the shopper is offered marketing email. It is never chosen for them. */
  readonly marketingOptIn?: boolean;
  /** Whether the shopper has to accept the terms before paying. */
  readonly termsRequired?: boolean;
  /** When the money of a payment is taken: at once, or by staff later. Only of payment methods that can hold a payment (`canHoldPayments`); the others take it at once. */
  readonly captureMode?: 'automatic' | 'manual';
  readonly recovery?: CheckoutRecoveryInput;
};

/** Online store → Preferences. */
export type StorefrontSettings = {
  /** The title of the home page for search engines and shared links; the store’s name when empty. */
  readonly homeTitle: string;
  /** What search engines may show under it. */
  readonly homeDescription: string;
  /** Whether visitors need the password to see the store. Launching the store turns it off. */
  readonly isPasswordEnabled: boolean;
  /** Whether a password was set. It is kept as a hash and never shown. */
  readonly hasPassword: boolean;
  readonly version: number;
};

export type UpdateStorefrontSettingsRequest = {
  /** The title of the home page for search engines and shared links; the store’s name when empty. */
  readonly homeTitle?: string;
  /** What search engines may show under it. */
  readonly homeDescription?: string;
  /** Whether visitors need the password to see the store. Launching the store turns it off. */
  readonly isPasswordEnabled?: boolean;
  /** What visitors are asked for. Shared with many, so not one you use elsewhere. */
  readonly password?: string;
};

/** How a store’s emails are sent. */
export type NotificationSettings = {
  /** Who emails to shoppers come from; the store’s name when empty. */
  readonly senderName: string;
  /** The picture above every email; the logo of the theme when `null`. */
  readonly logoId: string | null;
  /** Of the buttons, as `#rrggbb`; the theme’s accent when empty. */
  readonly color: '' | string;
  /** Plain text under every email, such as the address of the business. */
  readonly footer: string;
  readonly version: number;
};

export type UpdateNotificationSettingsRequest = {
  /** Who emails to shoppers come from; the store’s name when empty. */
  readonly senderName?: string;
  /** The picture above every email; the logo of the theme when `null`. */
  readonly logoId?: string | null;
  /** Of the buttons, as `#rrggbb`; the theme’s accent when empty. */
  readonly color?: '' | string;
  /** Plain text under every email, such as the address of the business. */
  readonly footer?: string;
};

/** How a store charges tax; its rates: `/taxes/rates`. */
export type TaxSettings = {
  /** Whether the prices of products and shipping contain their tax. A change does not change any price, only what the price means. */
  readonly pricesIncludeTax: boolean;
  /** Whether shipping is taxed. */
  readonly taxShipping: boolean;
  readonly version: number;
};

export type UpdateTaxSettingsRequest = {
  /** Whether the prices of products and shipping contain their tax. A change does not change any price, only what the price means. */
  readonly pricesIncludeTax?: boolean;
  /** Whether shipping is taxed. */
  readonly taxShipping?: boolean;
};

export type CreateMediaUploadRequest = {
  readonly filename: string;
  readonly contentType:
    'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | 'image/avif' | 'image/svg+xml';
  /** The file’s exact size in bytes; at most 20971520, and 2097152 for SVG (issue `too_large`). */
  readonly byteSize: number;
};

/** A media record and where to upload its file. */
export type MediaUpload = {
  readonly media: Media;
  readonly upload: {
    readonly method: 'PUT';
    /** Pre-signed: send the file here, not to the API. */
    readonly url: string;
    /** Send exactly these headers with the file: storage refuses another type or length. */
    readonly headers: { readonly [name: string]: string };
    readonly expiresAt: string;
  };
};

/** A file of the store’s media library. */
export type Media = {
  readonly id: string;
  /** Only `image` so far. */
  readonly kind: 'image' | 'video' | 'file';
  /** `pending` until the upload is confirmed, `processing` while it is inspected, then `ready` or `failed`. */
  readonly status: 'pending' | 'processing' | 'ready' | 'failed';
  /** Why inspection refused the file; `null` unless `failed`. `missing`: nothing was uploaded; `too_large` or `size_mismatch`: not the size declared or allowed; `unsupported_type` or `unreadable`: not an image of an accepted type; `dimensions_too_large`: more pixels than allowed; `unsafe_svg`: an SVG that cannot be made safe. */
  readonly failureReason:
    | (
        | 'missing'
        | 'too_large'
        | 'size_mismatch'
        | 'unsupported_type'
        | 'unreadable'
        | 'dimensions_too_large'
        | 'unsafe_svg'
      )
    | null;
  /** The name of the file as uploaded. */
  readonly filename: string;
  /** As declared for the upload; once ready, the type found in the file itself. */
  readonly mimeType: string;
  readonly byteSize: number;
  readonly width: number | null;
  readonly height: number | null;
  /** Alternative text for screen readers. */
  readonly alt: string | null;
  /** `null`: crops keep the centre. */
  readonly focalPoint: FocalPoint | null;
  /** `null` until the media is ready. */
  readonly image: MediaImage | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
};

export type MediaList = {
  readonly data: readonly Media[];
  readonly page: PageInfo;
};

/** Omitted fields stay as they are; `null` clears one. */
export type UpdateMediaRequest = {
  readonly alt?: string | null;
  readonly focalPoint?: FocalPointInput | null;
};

export type ProductList = {
  readonly data: readonly ProductSummary[];
  readonly page: PageInfo;
};

export type CreateProductRequest = {
  readonly title: string;
  /** Made from the title when omitted, with a number added if it is taken. */
  readonly handle?: string;
  /** Rich text; sanitized when stored, so read it back. */
  readonly descriptionHtml?: string;
  readonly status?: 'draft' | 'active' | 'archived';
  /** When a draft becomes `active` by itself, in the future; `null` for not. Any other status clears it. */
  readonly publishAt?: string | null;
  readonly vendor?: string | null;
  readonly productType?: string | null;
  /** Repeated tags, case aside, are kept once. */
  readonly tags?: readonly string[];
  readonly seo?: ProductSeoInput;
  readonly templateSuffix?: string | null;
  readonly options?: readonly ProductOptionInput[];
  /** Every variant of the product, in order; each has one value of every option, and no two the same values. Omitted, the variants follow the options: every combination, keeping the existing variants that still fit. */
  readonly variants?: readonly VariantInput[];
  /** Ready images of the media library, in order; the first is featured. */
  readonly media?: readonly string[];
};

/** A product with its options, variants and media. */
export type Product = {
  readonly id: string;
  readonly title: string;
  readonly handle: string;
  /** Sanitized rich text. */
  readonly descriptionHtml: string;
  readonly status: 'draft' | 'active' | 'archived';
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly seo: ProductSeo;
  readonly templateSuffix: string | null;
  /** When it first became `active`. */
  readonly publishedAt: string | null;
  /** When a draft becomes `active` by itself, within minutes. */
  readonly publishAt: string | null;
  readonly options: readonly ProductOption[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
  readonly variants: readonly Variant[];
  readonly media: readonly ProductMedia[];
};

/** Omitted fields stay as they are; `null` clears a field that may be empty. */
export type UpdateProductRequest = {
  readonly title?: string;
  /** Lowercase letters and digits of any script, in words joined by single hyphens; sent in capitals, it is lowercased. Unique among the store’s products. */
  readonly handle?: string;
  /** Rich text; sanitized when stored, so read it back. */
  readonly descriptionHtml?: string;
  readonly status?: 'draft' | 'active' | 'archived';
  /** When a draft becomes `active` by itself, in the future; `null` for not. Any other status clears it. */
  readonly publishAt?: string | null;
  readonly vendor?: string | null;
  readonly productType?: string | null;
  /** Repeated tags, case aside, are kept once. */
  readonly tags?: readonly string[];
  readonly seo?: ProductSeoInput;
  readonly templateSuffix?: string | null;
  /** Replaces the options. Without `variants`, the variants follow them. */
  readonly options?: readonly ProductOptionInput[];
  /** Replaces the variants: listed with their `id` they are kept, without one they are new, and those not listed are removed. */
  readonly variants?: readonly VariantInput[];
  /** Replaces the media. */
  readonly media?: readonly string[];
};

export type DuplicateProductRequest = {
  /** Default: the original’s. */
  readonly title?: string;
  /** Lowercase letters and digits of any script, in words joined by single hyphens; sent in capitals, it is lowercased. Unique among the store’s products. */
  readonly handle?: string;
  readonly status?: 'draft' | 'active' | 'archived';
};

export type LocationList = {
  readonly data: readonly Location[];
  readonly page: PageInfo;
};

export type InventoryLevelList = {
  readonly data: readonly InventoryLevelListItem[];
  readonly page: PageInfo;
};

export type AdjustInventoryRequest = {
  /** The default location when omitted. */
  readonly locationId?: string;
  readonly reason:
    'correction' | 'received' | 'returned' | 'damaged' | 'theft_or_loss' | 'promotion' | 'other';
  readonly changes: readonly InventoryChange[];
};

/** The levels as changed, in request order. */
export type InventoryAdjustment = {
  readonly levels: readonly InventoryLevel[];
};

export type InventoryMovementList = {
  readonly data: readonly InventoryMovement[];
  readonly page: PageInfo;
};

export type CollectionList = {
  readonly data: readonly Collection[];
  readonly page: PageInfo;
};

export type CreateCollectionRequest = {
  readonly title: string;
  /** Made from the title when omitted, with a number added if it is taken. */
  readonly handle?: string;
  /** Rich text; sanitized when stored, so read it back. */
  readonly descriptionHtml?: string;
  readonly kind?: 'manual' | 'automated';
  /** At least one for an automated collection; none for a manual one. */
  readonly rules?: readonly CollectionRule[];
  readonly rulesMatch?: 'all' | 'any';
  /** Default: `manual` for a manual collection, `created_desc` for an automated one. */
  readonly sortOrder?:
    | 'manual'
    | 'title_asc'
    | 'title_desc'
    | 'price_asc'
    | 'price_desc'
    | 'created_desc'
    | 'created_asc';
  /** A ready image of the media library. */
  readonly imageId?: string | null;
  readonly seo?: CollectionSeoInput;
  readonly templateSuffix?: string | null;
  readonly published?: boolean;
};

/** A collection of products. */
export type Collection = {
  readonly id: string;
  readonly title: string;
  readonly handle: string;
  /** Sanitized rich text. */
  readonly descriptionHtml: string;
  readonly kind: 'manual' | 'automated';
  /** Empty for a manual collection. */
  readonly rules: readonly CollectionRule[];
  readonly rulesMatch: 'all' | 'any';
  readonly sortOrder:
    | 'manual'
    | 'title_asc'
    | 'title_desc'
    | 'price_asc'
    | 'price_desc'
    | 'created_desc'
    | 'created_asc';
  /** `null` also once it was deleted. */
  readonly image: CollectionImage | null;
  readonly seo: CollectionSeo;
  readonly templateSuffix: string | null;
  readonly published: boolean;
  /** When it was last published. */
  readonly publishedAt: string | null;
  readonly productsCount: number;
  /** An automated collection whose products the worker has not yet matched to its current rules. */
  readonly membershipPending: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
};

/** Omitted fields stay as they are; `null` clears a field that may be empty. The kind of a collection does not change. */
export type UpdateCollectionRequest = {
  readonly title?: string;
  /** Lowercase letters and digits of any script, in words joined by single hyphens. Unique among the store’s collections. */
  readonly handle?: string;
  /** Rich text; sanitized when stored, so read it back. */
  readonly descriptionHtml?: string;
  /** Replaces the rules; the worker then matches the products again. */
  readonly rules?: readonly CollectionRule[];
  readonly rulesMatch?: 'all' | 'any';
  readonly sortOrder?:
    | 'manual'
    | 'title_asc'
    | 'title_desc'
    | 'price_asc'
    | 'price_desc'
    | 'created_desc'
    | 'created_asc';
  /** A ready image of the media library. */
  readonly imageId?: string | null;
  readonly seo?: CollectionSeoInput;
  readonly templateSuffix?: string | null;
  readonly published?: boolean;
};

export type CollectionProductList = {
  readonly data: readonly CollectionProduct[];
  readonly page: PageInfo;
};

export type SetCollectionProductsRequest = {
  /** Every product of the collection, in order, each once. */
  readonly productIds: readonly string[];
};

export type CollectionRuleMatches = {
  readonly count: number;
};

export type BulkJobList = {
  readonly data: readonly BulkJob[];
  readonly page: PageInfo;
};

export type CreateBulkJobRequest =
  | {
      readonly kind: 'product_import';
      readonly file: {
        readonly filename: string;
        /** The file’s exact size in bytes; at most 52428800. */
        readonly byteSize: number;
      };
      /** Check every row, products and images included, and change nothing. */
      readonly dryRun?: boolean;
      /** Where the file comes from: the platform’s own CSV format, or the export of another platform, whose rows are turned into products or customers of this one. */
      readonly source?: 'storebuilder' | 'shopify' | 'woocommerce';
      /** What columns of the file are read as, by their name in it, where that differs from what the source calls them; `null` leaves a column out. */
      readonly columns?: {
        readonly [name: string]:
          | (
              | 'handle'
              | 'title'
              | 'description'
              | 'status'
              | 'vendor'
              | 'productType'
              | 'tags'
              | 'seoTitle'
              | 'seoDescription'
              | 'option1Name'
              | 'option1Value'
              | 'option2Name'
              | 'option2Value'
              | 'option3Name'
              | 'option3Value'
              | 'sku'
              | 'barcode'
              | 'price'
              | 'compareAtPrice'
              | 'cost'
              | 'taxable'
              | 'requiresShipping'
              | 'weightGrams'
              | 'inventoryTracked'
              | 'inventoryPolicy'
              | 'lowStockThreshold'
              | 'variantImage'
              | 'imageUrls'
              | 'imageIds'
              | 'rowType'
              | 'rowId'
              | 'parent'
              | 'published'
              | 'visibility'
              | 'shortDescription'
              | 'categories'
              | 'salePrice'
              | 'saleStartsAt'
              | 'saleEndsAt'
              | 'taxStatus'
              | 'inStock'
              | 'inventoryTracker'
              | 'inventoryQuantity'
              | 'weightKg'
              | 'weightLb'
              | 'weightOz'
              | 'length'
              | 'width'
              | 'height'
              | 'imageUrl'
              | 'imagePosition'
              | 'imageAltText'
              | 'variantImageUrl'
              | 'giftCard'
              | 'featured'
              | 'email'
              | 'firstName'
              | 'lastName'
              | 'phone'
              | 'language'
              | 'acceptsMarketing'
              | 'marketingConsentAt'
              | 'marketingConsentSource'
              | 'note'
              | 'addressFirstName'
              | 'addressLastName'
              | 'company'
              | 'address1'
              | 'address2'
              | 'city'
              | 'regionCode'
              | 'postalCode'
              | 'countryCode'
              | 'addressPhone'
              | 'fullName'
              | 'taxExempt'
              | 'customerSince'
            )
          | null;
      };
      /** What the prices of the file are in: the store’s currency, or toman, ten rials each, for a store that sells in rials (`IRR`). */
      readonly amountsIn?: 'currency' | 'toman';
    }
  | {
      readonly kind: 'inventory_import';
      readonly file: {
        readonly filename: string;
        /** The file’s exact size in bytes; at most 52428800. */
        readonly byteSize: number;
      };
      readonly dryRun?: boolean;
    }
  | {
      readonly kind: 'product_export';
      readonly filters?: ProductExportFilters;
    }
  | {
      readonly kind: 'inventory_export';
      /** Levels at this location; without one, at every location. */
      readonly locationId?: string;
    }
  | CreateCustomerImportRequest
  | CreateCustomerExportRequest
  | CreateOrderExportRequest
  | CreateAuditExportRequest
  | CreateProductEditRequest
  | CreateStoreExportRequest;

export type CreatedBulkJob = {
  readonly job: BulkJob;
  /** An import’s upload slot, valid 15 minutes; `null` for an export. */
  readonly upload: {
    readonly method: 'PUT';
    /** Pre-signed: send the file here, not to the API. */
    readonly url: string;
    /** Send exactly these headers with the file: storage refuses another length. */
    readonly headers: { readonly [name: string]: string };
    readonly expiresAt: string;
  } | null;
};

/** An import or export, kept for 7 days. */
export type BulkJob = {
  readonly id: string;
  readonly kind:
    | 'product_import'
    | 'product_export'
    | 'inventory_import'
    | 'inventory_export'
    | 'customer_import'
    | 'customer_export'
    | 'order_export'
    | 'audit_export'
    | 'store_export'
    | 'product_edit';
  readonly status: 'awaiting_file' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  readonly dryRun: boolean;
  /** The imported file’s name. */
  readonly filename: string | null;
  /** Where an import’s file comes from; `null` for an export. */
  readonly source: ('storebuilder' | 'shopify' | 'woocommerce') | null;
  /** What an export selected. */
  readonly filters: { readonly [name: string]: string };
  readonly progress: {
    readonly current: number;
    /** Unknown until counted. */
    readonly total: number | null;
  };
  readonly summary: BulkJobSummary;
  /** Lines of the error report. */
  readonly issueCount: number;
  readonly failureReason:
    | (
        | 'file_missing'
        | 'file_too_large'
        | 'not_csv'
        | 'invalid_header'
        | 'too_many_rows'
        | 'internal_error'
      )
    | null;
  readonly cancelRequested: boolean;
  /** Once it succeeded: an export’s file; for products imported from WooCommerce, the redirects from their old addresses, as `importRedirects` takes them. */
  readonly result: {
    /** Pre-signed: download the file from here. */
    readonly url: string;
    readonly filename: string;
    readonly expiresAt: string;
  } | null;
  /** An import’s rows that failed, with why, and what of another platform’s file was not carried over. */
  readonly errorReport: {
    /** Pre-signed: download the file from here. */
    readonly url: string;
    readonly filename: string;
    readonly expiresAt: string;
  } | null;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
};

export type ThemeCatalog = {
  readonly data: readonly CatalogTheme[];
};

export type ThemeInstanceList = {
  readonly data: readonly ThemeInstance[];
  readonly page: PageInfo;
};

export type InstallThemeRequest = {
  readonly themeId: string;
  /** The newest major when omitted. */
  readonly major?: number;
  /** The theme’s name when omitted. */
  readonly name?: string;
};

/** A theme installed in the store. */
export type ThemeInstance = {
  readonly id: string;
  readonly theme: {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
  };
  /** The major version of the theme it is pinned to. */
  readonly major: number;
  /** The version of the theme it renders with. */
  readonly themeVersion: string;
  readonly name: string;
  /** Exactly one instance of a store is `published`: the one shoppers see. */
  readonly role: 'published' | 'draft';
  /** A newer major version of the theme that this one can become (`prepareThemeUpdate`). Minor versions need no step: every instance has them already. */
  readonly update: {
    readonly major: number;
    readonly version: string;
  } | null;
  /** For the published instance: whether its working copy holds changes not yet published. */
  readonly hasUnpublishedChanges: boolean;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type UpdateThemeInstanceRequest = {
  readonly name: string;
};

/** The global settings of an instance: only those that differ from defaults. */
export type ThemeSettings = {
  /** Overrides of the schema’s defaults, by setting key; a setting not named takes its default. */
  readonly settings: { readonly [name: string]: unknown };
  readonly version: number;
};

export type UpdateThemeSettingsRequest = {
  /** Overrides of the schema’s defaults, by setting key; a setting not named takes its default. */
  readonly settings: { readonly [name: string]: unknown };
};

export type PatchThemeSettingsRequest = {
  readonly patch: JsonPatch;
};

/** What an editor needs to show a form for every setting. */
export type ThemeManifestAnswer = {
  /** The theme’s manifest at the version the instance renders with: its global settings with their kinds, defaults and limits, style presets, color schemes, sections and blocks. */
  readonly manifest: { readonly [name: string]: unknown };
  /** The language of `messages`. */
  readonly locale: string;
  /** The theme’s text in that language: a label of the manifest, such as `settings.colorAccent`, is a dotted path into it; a label it does not have is text. */
  readonly messages: { readonly [name: string]: unknown };
};

/** Every template of the instance, by key. */
export type ThemeTemplateList = {
  readonly data: readonly ThemeTemplateSummary[];
};

export type CreateThemeTemplateRequest = {
  /** What it shows: only what can be given a template has alternates. */
  readonly type: 'product' | 'collection' | 'page' | 'blog' | 'article';
  /** Its name: `wide` makes `page.wide`. */
  readonly name: string;
  /** The template of the same type it begins as; the usual one when omitted. */
  readonly copyOf?: string;
};

export type ThemeTemplate = {
  /** A template type, an alternate such as `product.gift`, or a section group. */
  readonly key: string;
  readonly document: TemplateDocument;
  readonly version: number;
  readonly updatedAt: string;
};

export type UpdateThemeTemplateRequest = {
  readonly document: TemplateDocument;
};

export type PatchThemeTemplateRequest = {
  readonly patch: JsonPatch;
};

/** What publishing a theme would change. */
export type ThemeChanges = {
  /** For a draft: the published theme whose place it would take. */
  readonly replaces: {
    readonly id: string;
    readonly name: string;
  } | null;
  /** For the published theme: the global settings that differ, by key. */
  readonly settings: readonly string[];
  /** For the published theme: the templates that differ, and how. */
  readonly templates: readonly {
    /** A template type, an alternate such as `product.gift`, or a section group. */
    readonly key: string;
    readonly added: readonly {
      readonly id: string;
      readonly type: string;
      /** The merchant’s own name for it, if any. */
      readonly name: string | null;
    }[];
    readonly removed: readonly {
      readonly id: string;
      readonly type: string;
      /** The merchant’s own name for it, if any. */
      readonly name: string | null;
    }[];
    readonly changed: readonly {
      readonly id: string;
      readonly type: string;
      /** The merchant’s own name for it, if any. */
      readonly name: string | null;
    }[];
    readonly reordered: boolean;
  }[];
  /** What keeps the theme from being published: each problem’s path, as `publish` answers it. */
  readonly problems: readonly {
    readonly path: string;
    readonly code: string;
    readonly message: string;
  }[];
};

export type DuplicateThemeRequest = {
  readonly name: string;
};

export type PrepareThemeUpdateRequest = {
  readonly name: string;
};

export type ThemeRevisionList = {
  readonly data: readonly ThemeRevision[];
  readonly page: PageInfo;
};

export type CreateThemeRevisionRequest = {
  readonly label: string;
};

/** A state of a theme, kept. */
export type ThemeRevision = {
  readonly id: string;
  /** `publish`: the theme as it was published. `autosave`: unpublished changes that restoring another revision replaced. `manual`: a version saved under a name, its `label`. */
  readonly kind: 'publish' | 'autosave' | 'manual';
  readonly label: string | null;
  /** The member of staff; `null` for the platform. */
  readonly createdBy: {
    readonly name: string | null;
  } | null;
  readonly createdAt: string;
};

/** The theme’s valid links, newest first. */
export type PreviewLinkList = {
  readonly data: readonly PreviewLink[];
};

export type CreatePreviewLinkRequest = {
  readonly expiresInDays: number;
};

export type CreatedPreviewLink = {
  readonly link: PreviewLink;
  /** Goes in the `preview` parameter of the store’s addresses. Answered once: only its hash is stored. */
  readonly token: string;
};

export type SubmitThemeRequest = {
  readonly format: 1;
  /** The text of each file by its path, as `sb-theme package` writes them. */
  readonly files: { readonly [name: string]: string };
};

export type ThemeSubmission = {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly version: string;
  /** `returned`: it needs the changes of the note. `replaced`: a newer one came before the review ended. */
  readonly status: 'waiting' | 'reviewing' | 'accepted' | 'returned' | 'replaced';
  /** What the review says to the partner. */
  readonly note: string | null;
  readonly submittedAt: string;
  readonly decidedAt: string | null;
};

export type MenuList = {
  readonly data: readonly MenuSummary[];
  readonly page: PageInfo;
};

export type CreateMenuRequest = {
  readonly title: string;
  /** Made from the title when omitted. */
  readonly handle?: string;
  /** Every top-level item in order, each with its children; at most 200 items in all and 3 levels. */
  readonly items?: readonly MenuItemInput[];
};

/** A navigation menu. */
export type Menu = {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  /** The top-level items, in order. */
  readonly items: readonly MenuItem[];
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** The whole menu: its items are replaced. */
export type ReplaceMenuRequest = {
  readonly title: string;
  /** Lowercase letters and digits of any script, in words joined by single hyphens. Unique among the store’s menus; themes find `main-menu` and `footer` by it. */
  readonly handle: string;
  /** Every top-level item in order, each with its children; at most 200 items in all and 3 levels. */
  readonly items: readonly MenuItemInput[];
};

export type PolicyList = {
  /** Every type, in a fixed order. */
  readonly data: readonly PolicySummary[];
};

/** A policy of a store. */
export type Policy = {
  readonly type: 'refund' | 'privacy' | 'terms' | 'shipping';
  /** Sanitized rich text. */
  readonly bodyHtml: string;
  /** Whether it has text: only then do shoppers see it. */
  readonly isWritten: boolean;
  /** 1 until it is saved for the first time. */
  readonly version: number;
  /** `null` for a policy nobody has saved yet. */
  readonly updatedAt: string | null;
};

export type ReplacePolicyRequest = {
  /** Rich text, sanitized when stored. Without any text the policy is taken down. */
  readonly bodyHtml: string;
};

/** A text to begin with, in the store’s language where the platform has it and in English otherwise. It names the business as Settings → General does; what is missing there stands in square brackets. It is an example and not legal advice. */
export type PolicyTemplate = {
  readonly type: 'refund' | 'privacy' | 'terms' | 'shipping';
  readonly bodyHtml: string;
};

export type PageList = {
  readonly data: readonly PageSummary[];
  readonly page: PageInfo;
};

/** Hidden unless it is published. */
export type CreatePageRequest = {
  readonly title: string;
  /** Made from the title when omitted. */
  readonly handle?: string;
  /** Rich text; sanitized when stored, so read it back. */
  readonly bodyHtml?: string;
  readonly templateSuffix?: string | null;
  readonly seo?: ContentSeoInput;
  /** Publishes it now, or hides it. One that is published already keeps its time. Not together with `publishedAt`. */
  readonly published?: boolean;
  /** From when shoppers see it, which may be in the future; `null` hides it. The present for one that is published without a time. */
  readonly publishedAt?: string | null;
};

/** A page of the store’s own text. */
export type Page = {
  readonly id: string;
  readonly title: string;
  readonly handle: string;
  /** Sanitized rich text. */
  readonly bodyHtml: string;
  readonly templateSuffix: string | null;
  readonly seo: ContentSeo;
  readonly publishedAt: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** Omitted fields stay as they are. */
export type UpdatePageRequest = {
  readonly title?: string;
  /** Its address: lowercase letters and digits of any script, in words joined by single hyphens. */
  readonly handle?: string;
  /** Rich text; sanitized when stored, so read it back. */
  readonly bodyHtml?: string;
  readonly templateSuffix?: string | null;
  readonly seo?: ContentSeoInput;
  /** Publishes it now, or hides it. One that is published already keeps its time. Not together with `publishedAt`. */
  readonly published?: boolean;
  /** From when shoppers see it, which may be in the future; `null` hides it. The present for one that is published without a time. */
  readonly publishedAt?: string | null;
};

export type BlogList = {
  readonly data: readonly Blog[];
};

export type CreateBlogRequest = {
  readonly title: string;
  /** Its address: lowercase letters and digits of any script, in words joined by single hyphens. */
  readonly handle?: string;
  readonly templateSuffix?: string | null;
  readonly seo?: ContentSeoInput;
};

/** A blog. */
export type Blog = {
  readonly id: string;
  readonly title: string;
  readonly handle: string;
  readonly templateSuffix: string | null;
  readonly seo: ContentSeo;
  readonly articlesCount: number;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type UpdateBlogRequest = {
  readonly title?: string;
  /** Its address: lowercase letters and digits of any script, in words joined by single hyphens. */
  readonly handle?: string;
  readonly templateSuffix?: string | null;
  readonly seo?: ContentSeoInput;
};

export type ArticleList = {
  readonly data: readonly ArticleSummary[];
  readonly page: PageInfo;
};

/** Hidden unless it is published. */
export type CreateArticleRequest = {
  readonly title: string;
  /** Its address: lowercase letters and digits of any script, in words joined by single hyphens. */
  readonly handle?: string;
  /** Rich text; sanitized when stored, so read it back. */
  readonly bodyHtml?: string;
  readonly templateSuffix?: string | null;
  readonly seo?: ContentSeoInput;
  /** Publishes it now, or hides it. One that is published already keeps its time. Not together with `publishedAt`. */
  readonly published?: boolean;
  /** From when shoppers see it, which may be in the future; `null` hides it. The present for one that is published without a time. */
  readonly publishedAt?: string | null;
  readonly excerpt?: string | null;
  readonly authorName?: string | null;
  /** Kept once each, case aside. */
  readonly tags?: readonly string[];
  /** A ready image of the media library. */
  readonly imageId?: string | null;
};

/** An article of a blog. */
export type Article = {
  readonly id: string;
  readonly blogId: string;
  readonly title: string;
  readonly handle: string;
  /** Sanitized rich text. */
  readonly bodyHtml: string;
  /** Plain text for lists and feeds. */
  readonly excerpt: string | null;
  readonly authorName: string | null;
  readonly tags: readonly string[];
  /** `null` also once it was deleted. */
  readonly image: ArticleImage | null;
  readonly templateSuffix: string | null;
  readonly seo: ContentSeo;
  readonly publishedAt: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** Omitted fields stay as they are. */
export type UpdateArticleRequest = {
  readonly title?: string;
  /** Its address: lowercase letters and digits of any script, in words joined by single hyphens. */
  readonly handle?: string;
  /** Rich text; sanitized when stored, so read it back. */
  readonly bodyHtml?: string;
  readonly templateSuffix?: string | null;
  readonly seo?: ContentSeoInput;
  /** Publishes it now, or hides it. One that is published already keeps its time. Not together with `publishedAt`. */
  readonly published?: boolean;
  /** From when shoppers see it, which may be in the future; `null` hides it. The present for one that is published without a time. */
  readonly publishedAt?: string | null;
  readonly excerpt?: string | null;
  readonly authorName?: string | null;
  /** Kept once each, case aside. */
  readonly tags?: readonly string[];
  /** A ready image of the media library. */
  readonly imageId?: string | null;
};

export type RedirectList = {
  readonly data: readonly Redirect[];
  readonly page: PageInfo;
};

export type CreateRedirectRequest = {
  readonly from: string;
  readonly to: string;
};

/** A permanent redirect. */
export type Redirect = {
  readonly id: string;
  /** The old address: a path of the store as shoppers read it, in lower case, without a query. */
  readonly from: string;
  /** A path of the store, or an `https` address elsewhere. */
  readonly to: string;
  /** `auto`: made by the platform when a handle changed. */
  readonly kind: 'auto' | 'manual';
  readonly createdAt: string;
};

export type ImportRedirectsRequest = {
  /** Two columns, the old address and the new one, at most 5000 rows. A first row of `from,to` is taken as headings. */
  readonly csv: string;
};

export type RedirectImport = {
  readonly created: number;
  /** Whose old address had one already. */
  readonly updated: number;
  /** The rows left out, by their line in the file. */
  readonly problems: readonly {
    readonly line: number;
    readonly code: string;
    readonly message: string;
  }[];
};

/** How many sample products and collections there are. */
export type SampleData = {
  readonly products: number;
  readonly collections: number;
};

export type LaunchReadiness = {
  /** Whether every check passes. */
  readonly isReady: boolean;
  /** `products`: a product is active. `payments`: a payment method is on that takes the store’s currency, in test or live mode. `shipping`: the store ships to its own country, or a region of it, at one rate at least. `policies`: every policy has text. */
  readonly checks: readonly {
    readonly check: 'products' | 'payments' | 'shipping' | 'policies';
    readonly passed: boolean;
  }[];
  /** `theme`: the published theme was changed or chosen. `domain`: a domain of the merchant’s own is connected. The setup guide shows them; launching does not need them. */
  readonly suggestions: readonly {
    readonly suggestion: 'theme' | 'domain';
    readonly done: boolean;
  }[];
  /** Whether the caller has verified their email address, which launching needs. */
  readonly isEmailVerified: boolean;
  readonly launchedAt: string | null;
};

export type PaymentModeAnswer = {
  /** `test` while a payment method that is on takes no real money; `live` while every one that is on does; `null` while none is on. */
  readonly mode: ('test' | 'live') | null;
};

export type StoreUsage = {
  readonly meters: readonly UsageMeter[];
};

export type AuditLogEntryList = {
  readonly data: readonly AuditLogEntry[];
  readonly page: PageInfo;
};

/** Every key of the store, oldest first. */
export type PublishableKeyList = {
  readonly data: readonly PublishableKey[];
};

export type CreatePublishableKeyRequest = {
  readonly name: string;
  readonly allowedOrigins?: readonly string[];
};

export type PublishableKey = {
  readonly id: string;
  readonly name: string;
  /** Send it as `X-Publishable-Key`. It is not a secret. */
  readonly key: string;
  /** The sites whose pages may use the key; empty for any. */
  readonly allowedOrigins: readonly string[];
  readonly createdAt: string;
};

export type CustomerSummary = {
  readonly id: string;
  /** Compared case-insensitively. */
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  /** As the customer writes it; empty when not given. */
  readonly phone: string;
  /** `guest` until the first sign-in, then `registered`. A `disabled` customer cannot sign in. */
  readonly state: 'guest' | 'registered' | 'disabled';
  readonly marketing: MarketingConsent;
  readonly tags: readonly string[];
  readonly ordersCount: number;
  readonly totalSpent: {
    readonly amount: number;
    readonly currency: string;
  };
  readonly lastOrderAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
};

/** Where a page of a list ends. */
export type PageInfo = {
  /** Pass it as `cursor` to get the next page; `null` on the last page. */
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
};

export type CreateCustomerBody = {
  /** Compared case-insensitively. */
  readonly email: string;
  readonly firstName?: string;
  readonly lastName?: string;
  /** As the customer writes it; empty when not given. */
  readonly phone?: string;
  readonly note?: string;
  readonly tags?: readonly string[];
  /** Recorded with the time and the source `admin` when it changes. */
  readonly acceptsMarketing?: boolean;
};

export type Customer = {
  readonly id: string;
  /** Compared case-insensitively. */
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  /** As the customer writes it; empty when not given. */
  readonly phone: string;
  /** `guest` until the first sign-in, then `registered`. A `disabled` customer cannot sign in. */
  readonly state: 'guest' | 'registered' | 'disabled';
  readonly marketing: MarketingConsent;
  readonly tags: readonly string[];
  readonly ordersCount: number;
  readonly totalSpent: {
    readonly amount: number;
    readonly currency: string;
  };
  readonly lastOrderAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
  /** The merchant’s; never shown to the customer. */
  readonly note: string;
  /** The default first. */
  readonly addresses: readonly CustomerAddress[];
};

export type UpdateCustomerBody = {
  /** Compared case-insensitively. */
  readonly email?: string;
  readonly firstName?: string;
  readonly lastName?: string;
  /** As the customer writes it; empty when not given. */
  readonly phone?: string;
  readonly note?: string;
  readonly tags?: readonly string[];
  /** Recorded with the time and the source `admin` when it changes. */
  readonly acceptsMarketing?: boolean;
  readonly disabled?: boolean;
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

/** An entry of a customer’s timeline. */
export type CustomerEvent = {
  readonly id: string;
  readonly type:
    | 'created'
    | 'registered'
    | 'subscribed'
    | 'unsubscribed'
    | 'account_disabled'
    | 'account_enabled'
    | 'order_placed'
    | 'order_cancelled'
    | 'order_refunded'
    | 'comment';
  /** In a staff member’s own words. */
  readonly message: string | null;
  readonly data: {
    /** Where the customer agreed or withdrew. */
    readonly source?:
      'checkout' | 'account' | 'newsletter' | 'admin' | 'import' | 'email_link' | 'complaint';
    readonly orderId?: string;
    readonly orderName?: string;
  };
  readonly actor: {
    readonly type: 'user' | 'staff' | 'app' | 'shopper' | 'system';
    /** Of a member of staff; else `null`. */
    readonly name: string | null;
  };
  readonly createdAt: string;
};

export type CreateCustomerCommentBody = {
  readonly message: string;
};

/** Everything the store holds about one person, to give to them. What a record has depends on its section and may grow: it is written for a reader, not for a program. */
export type CustomerDataCopy = {
  /** Compared case-insensitively. */
  readonly email: string;
  readonly exportedAt: string;
  readonly sections: readonly {
    readonly section:
      | 'customer'
      | 'orders'
      | 'carts'
      | 'drafts'
      | 'discounts'
      | 'messages'
      | 'reviews'
      | 'fields'
      | 'emails'
      | 'visits';
    readonly records: readonly { readonly [name: string]: unknown }[];
  }[];
};

/** A saved filter over the store’s customers. */
export type Segment = {
  readonly id: string;
  readonly name: string;
  /** Whether every condition holds, or one. */
  readonly match: 'all' | 'any';
  readonly conditions: readonly SegmentCondition[];
  readonly customersCount: number;
  /** When the count was made; at most hours ago. */
  readonly countedAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
};

export type CreateSegmentBody = {
  readonly name: string;
  /** Whether every condition holds, or one. */
  readonly match?: 'all' | 'any';
  readonly conditions: readonly SegmentCondition[];
};

export type SegmentMatches = {
  readonly count: number;
};

export type UpdateSegmentBody = {
  readonly name?: string;
  /** Whether every condition holds, or one. */
  readonly match?: 'all' | 'any';
  readonly conditions?: readonly SegmentCondition[];
};

export type ShippingZone = {
  readonly id: string;
  readonly name: string;
  readonly countries: readonly ShippingZoneCountry[];
  /** The cheapest first. */
  readonly rates: readonly ShippingRate[];
};

export type CreateShippingZoneBody = {
  readonly name: string;
  readonly countries: readonly ShippingZoneCountryInput[];
};

export type UpdateShippingZoneBody = {
  readonly name?: string;
  readonly countries?: readonly ShippingZoneCountryInput[];
};

export type ShippingRate = {
  readonly id: string;
  readonly zoneId: string;
  /** What the shopper chooses, such as `Standard`. */
  readonly name: string;
  /** `price_based` depends on the value of the goods after discounts, `weight_based` on the weight of those that ship. A free rate from some value on is a `price_based` one of 0. */
  readonly kind: 'flat' | 'price_based' | 'weight_based';
  readonly price: Price;
  /** The rate applies from this value on: minor units of the store’s currency, or grams. `null` on a flat rate; 0 when left out on another. */
  readonly minValue: number | null;
  /** The rate applies below this value; `null` without a limit, and on a flat rate. */
  readonly maxValue: number | null;
  /** As the shopper reads it, such as `2–4 working days`; empty when not given. */
  readonly deliveryEstimate: string;
  /** Only active rates are offered. */
  readonly isActive: boolean;
};

export type CreateShippingRateBody = {
  /** What the shopper chooses, such as `Standard`. */
  readonly name: string;
  /** `price_based` depends on the value of the goods after discounts, `weight_based` on the weight of those that ship. A free rate from some value on is a `price_based` one of 0. */
  readonly kind: 'flat' | 'price_based' | 'weight_based';
  readonly price: PriceInput;
  /** The rate applies from this value on: minor units of the store’s currency, or grams. `null` on a flat rate; 0 when left out on another. */
  readonly minValue?: number | null;
  /** The rate applies below this value; `null` without a limit, and on a flat rate. */
  readonly maxValue?: number | null;
  /** As the shopper reads it, such as `2–4 working days`; empty when not given. */
  readonly deliveryEstimate?: string;
  /** Only active rates are offered. */
  readonly isActive?: boolean;
};

export type UpdateShippingRateBody = {
  /** What the shopper chooses, such as `Standard`. */
  readonly name?: string;
  /** `price_based` depends on the value of the goods after discounts, `weight_based` on the weight of those that ship. A free rate from some value on is a `price_based` one of 0. */
  readonly kind?: 'flat' | 'price_based' | 'weight_based';
  readonly price?: PriceInput;
  /** The rate applies from this value on: minor units of the store’s currency, or grams. `null` on a flat rate; 0 when left out on another. */
  readonly minValue?: number | null;
  /** The rate applies below this value; `null` without a limit, and on a flat rate. */
  readonly maxValue?: number | null;
  /** As the shopper reads it, such as `2–4 working days`; empty when not given. */
  readonly deliveryEstimate?: string;
  /** Only active rates are offered. */
  readonly isActive?: boolean;
};

/** A way to get an order without a parcel. */
export type DeliveryOption = {
  readonly id: string;
  readonly kind: 'pickup' | 'local_delivery';
  /** What the shopper chooses, such as `Collect in store`. */
  readonly name: string;
  readonly price: Price;
  /** Plain text: where and when to collect, or when it is brought. In the checkout, on the order and in its emails. */
  readonly instructions: string;
  /** Of a delivery’s area; empty for a pickup, which is offered everywhere. */
  readonly countryCode: '' | string;
  /** Empty for the whole country. */
  readonly regionCode: string;
  /** Empty for every city of the area. */
  readonly cities: readonly string[];
  /** What the postal codes of the area begin with; empty for all. */
  readonly postalPrefixes: readonly string[];
  /** Offered for goods worth this much after discounts, in minor units. */
  readonly minOrderAmount: number;
  readonly isActive: boolean;
};

export type CreateDeliveryOptionBody = {
  readonly kind: 'pickup' | 'local_delivery';
  /** What the shopper chooses, such as `Collect in store`. */
  readonly name: string;
  readonly price: PriceInput;
  /** Plain text: where and when to collect, or when it is brought. In the checkout, on the order and in its emails. */
  readonly instructions?: string;
  /** Of a delivery’s area; empty for a pickup, which is offered everywhere. */
  readonly countryCode?: '' | string;
  /** Empty for the whole country. */
  readonly regionCode?: string;
  /** Empty for every city of the area. */
  readonly cities?: readonly string[];
  /** What the postal codes of the area begin with; empty for all. */
  readonly postalPrefixes?: readonly string[];
  /** Offered for goods worth this much after discounts, in minor units. */
  readonly minOrderAmount?: number;
  readonly isActive?: boolean;
};

export type UpdateDeliveryOptionBody = {
  /** What the shopper chooses, such as `Collect in store`. */
  readonly name?: string;
  readonly price?: PriceInput;
  /** Plain text: where and when to collect, or when it is brought. In the checkout, on the order and in its emails. */
  readonly instructions?: string;
  /** Of a delivery’s area; empty for a pickup, which is offered everywhere. */
  readonly countryCode?: '' | string;
  /** Empty for the whole country. */
  readonly regionCode?: string;
  /** Empty for every city of the area. */
  readonly cities?: readonly string[];
  /** What the postal codes of the area begin with; empty for all. */
  readonly postalPrefixes?: readonly string[];
  /** Offered for goods worth this much after discounts, in minor units. */
  readonly minOrderAmount?: number;
  readonly isActive?: boolean;
};

export type TaxRate = {
  readonly id: string;
  /** ISO 3166-1 alpha-2. */
  readonly countryCode: string;
  /** The region it is charged in, by the part after the country in its ISO 3166-2 code; empty for the whole country. A region’s rates are added to the country’s. */
  readonly regionCode: string;
  /** What a receipt calls it, such as `VAT`. Once per country and region. */
  readonly name: string;
  /** A decimal fraction, `0.2` for 20%. */
  readonly rate: string;
};

export type CreateTaxRateBody = {
  /** ISO 3166-1 alpha-2. */
  readonly countryCode: string;
  /** The region it is charged in, by the part after the country in its ISO 3166-2 code; empty for the whole country. A region’s rates are added to the country’s. */
  readonly regionCode?: string;
  /** What a receipt calls it, such as `VAT`. Once per country and region. */
  readonly name: string;
  /** A decimal fraction, `0.2` for 20%. */
  readonly rate: string;
};

export type UpdateTaxRateBody = {
  /** ISO 3166-1 alpha-2. */
  readonly countryCode?: string;
  /** The region it is charged in, by the part after the country in its ISO 3166-2 code; empty for the whole country. A region’s rates are added to the country’s. */
  readonly regionCode?: string;
  /** What a receipt calls it, such as `VAT`. Once per country and region. */
  readonly name?: string;
  /** A decimal fraction, `0.2` for 20%. */
  readonly rate?: string;
};

export type Discount = {
  readonly id: string;
  /** Empty for an automatic discount. */
  readonly code: string;
  /** What shoppers read beside the code, such as `Summer sale`; may be empty. */
  readonly title: string;
  readonly value: DiscountValue;
  /** It applies from this value of the cart’s items on, before discounts. */
  readonly minSubtotal: PositivePrice | null;
  /** It applies from this many items on. */
  readonly minQuantity: number | null;
  /** How often it can be used in all. */
  readonly usageLimit: number | null;
  /** How often one customer can use it, by account and by email. */
  readonly usageLimitPerCustomer: number | null;
  readonly startsAt: string;
  /** The first moment it no longer applies. */
  readonly endsAt: string | null;
  /** Turns the discount off without deleting it. */
  readonly enabled: boolean;
  /** Of automatic discounts: they are tried from the lowest number on, and one that does not combine with those already applied is left out. */
  readonly priority: number;
  /** The classes of discounts that may apply beside it: on products, on the order, on shipping. Two discounts combine when each allows the other’s class. */
  readonly combinesWith: readonly ('product' | 'order' | 'shipping')[];
  readonly automatic: boolean;
  /** It has no code of its own: each code of its batches gives it once (`createDiscountCodes`). */
  readonly uniqueCodes: boolean;
  /** "Buy X, get Y": the percentage of `value` is off the cheapest units among `get`, `getQuantity` for each `buyQuantity` units of `target`. A unit counts once. `null`: an ordinary discount. */
  readonly buyXGetY: BuyXGetY | null;
  readonly target: DiscountTarget;
  readonly eligibility: DiscountEligibility;
  /** `disabled` when turned off, otherwise by its dates at the time of the answer. An `active` discount may still have reached its usage limit. */
  readonly state: 'active' | 'scheduled' | 'expired' | 'disabled';
  /** Of every amount: the store’s. */
  readonly currency: string;
  /** Orders that used it, and carts being paid for with it. */
  readonly usedCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
};

export type CreateDiscountBody = {
  /** What the shopper enters, in upper or lower case. Once per store. Empty for an automatic discount, which then needs a title. */
  readonly code?: string | '';
  /** What shoppers read beside the code, such as `Summer sale`; may be empty. */
  readonly title?: string;
  readonly value: DiscountValue;
  /** It applies from this value of the cart’s items on, before discounts. */
  readonly minSubtotal?: PositivePriceInput | null;
  /** It applies from this many items on. */
  readonly minQuantity?: number | null;
  /** How often it can be used in all. */
  readonly usageLimit?: number | null;
  /** How often one customer can use it, by account and by email. */
  readonly usageLimitPerCustomer?: number | null;
  /** At once when left out. */
  readonly startsAt?: string;
  /** The first moment it no longer applies. */
  readonly endsAt?: string | null;
  /** Turns the discount off without deleting it. */
  readonly enabled?: boolean;
  /** Of automatic discounts: they are tried from the lowest number on, and one that does not combine with those already applied is left out. */
  readonly priority?: number;
  /** The classes of discounts that may apply beside it: on products, on the order, on shipping. Two discounts combine when each allows the other’s class. */
  readonly combinesWith?: readonly ('product' | 'order' | 'shipping')[];
  /** "Buy X, get Y": the percentage of `value` is off the cheapest units among `get`, `getQuantity` for each `buyQuantity` units of `target`. A unit counts once. `null`: an ordinary discount. */
  readonly buyXGetY?: BuyXGetYInput | null;
  /** It has no code of its own: each code of its batches gives it once (`createDiscountCodes`). It then needs a title, and stays that way. */
  readonly uniqueCodes?: boolean;
  readonly eligibility?: DiscountEligibilityInput;
  readonly target?: DiscountTargetInput;
};

export type UpdateDiscountBody = {
  /** What the shopper enters, in upper or lower case. Once per store. Empty for an automatic discount, which then needs a title. */
  readonly code?: string | '';
  /** What shoppers read beside the code, such as `Summer sale`; may be empty. */
  readonly title?: string;
  readonly value?: DiscountValue;
  /** It applies from this value of the cart’s items on, before discounts. */
  readonly minSubtotal?: PositivePriceInput | null;
  /** It applies from this many items on. */
  readonly minQuantity?: number | null;
  /** How often it can be used in all. */
  readonly usageLimit?: number | null;
  /** How often one customer can use it, by account and by email. */
  readonly usageLimitPerCustomer?: number | null;
  readonly startsAt?: string;
  /** The first moment it no longer applies. */
  readonly endsAt?: string | null;
  /** Turns the discount off without deleting it. */
  readonly enabled?: boolean;
  /** Of automatic discounts: they are tried from the lowest number on, and one that does not combine with those already applied is left out. */
  readonly priority?: number;
  /** The classes of discounts that may apply beside it: on products, on the order, on shipping. Two discounts combine when each allows the other’s class. */
  readonly combinesWith?: readonly ('product' | 'order' | 'shipping')[];
  readonly buyXGetY?: BuyXGetYInput | null;
  readonly target?: DiscountTargetInput;
  readonly eligibility?: DiscountEligibilityInput;
};

export type CreateDiscountCodesRequest = {
  readonly quantity: number;
  /** What each code begins with, such as `WELCOME`; may be empty. */
  readonly prefix?: string;
};

export type DiscountCodeBatch = {
  readonly id: string;
  readonly prefix: string;
  readonly codesCount: number;
  readonly usedCount: number;
  readonly createdAt: string;
};

export type DiscountReport = {
  readonly from: string;
  readonly to: string;
  readonly currency: string;
  readonly data: readonly DiscountUsage[];
};

export type SavedViewList = {
  readonly data: readonly SavedView[];
};

export type CreateSavedViewRequest = {
  readonly list: 'products' | 'orders' | 'customers';
  readonly name: string;
  /** The search of the list’s address in the admin, without its page. */
  readonly query: { readonly [name: string]: string };
};

export type SavedView = {
  readonly id: string;
  readonly list: 'products' | 'orders' | 'customers';
  readonly name: string;
  /** The search of the list’s address in the admin, without its page. */
  readonly query: { readonly [name: string]: string };
  /** Whether the caller may delete it. */
  readonly deletable: boolean;
  readonly createdAt: string;
};

export type SavedSectionList = {
  readonly data: readonly SavedSection[];
};

export type CreateSavedSectionRequest = {
  readonly name: string;
  readonly themeSlug: string;
  /** Sections as a template document holds them (`type`, `settings`, `style`, `blocks`, `blockOrder`), in order. They are checked against a theme when they are put into it. */
  readonly sections: readonly { readonly [name: string]: unknown }[];
};

/** Sections kept to be used again. */
export type SavedSection = {
  readonly id: string;
  readonly name: string;
  /** The theme they were made in. */
  readonly themeSlug: string;
  /** Sections as a template document holds them (`type`, `settings`, `style`, `blocks`, `blockOrder`), in order. They are checked against a theme when they are put into it. */
  readonly sections: readonly { readonly [name: string]: unknown }[];
  readonly createdAt: string;
};

export type RenameSavedSectionRequest = {
  readonly name: string;
};

export type OrderSummary = {
  readonly id: string;
  /** The number with the store’s prefix and suffix. */
  readonly name: string;
  readonly placedAt: string;
  readonly status: 'open' | 'archived' | 'cancelled';
  readonly financialStatus:
    'pending' | 'authorized' | 'paid' | 'partially_refunded' | 'refunded' | 'voided';
  readonly fulfillmentStatus: 'unfulfilled' | 'partially_fulfilled' | 'fulfilled' | 'not_required';
  /** Paid in a provider’s sandbox: no money moved. */
  readonly test: boolean;
  readonly customerId: string | null;
  /** As the order’s billing address, or else its shipping address, names them. */
  readonly customerName: string;
  readonly email: string;
  /** Units over all lines. */
  readonly itemCount: number;
  readonly total: Money;
  readonly tags: readonly string[];
  readonly version: number;
};

export type Order = {
  readonly id: string;
  /** The number with the store’s prefix and suffix. */
  readonly name: string;
  readonly placedAt: string;
  readonly status: 'open' | 'archived' | 'cancelled';
  readonly financialStatus:
    'pending' | 'authorized' | 'paid' | 'partially_refunded' | 'refunded' | 'voided';
  readonly fulfillmentStatus: 'unfulfilled' | 'partially_fulfilled' | 'fulfilled' | 'not_required';
  /** Paid in a provider’s sandbox: no money moved. */
  readonly test: boolean;
  readonly customerId: string | null;
  /** As the order’s billing address, or else its shipping address, names them. */
  readonly customerName: string;
  readonly email: string;
  /** Units over all lines. */
  readonly itemCount: number;
  readonly total: Money;
  readonly tags: readonly string[];
  readonly version: number;
  readonly phone: string;
  readonly locale: string;
  /** The shopper’s, from the checkout. */
  readonly note: string;
  readonly attributes: readonly CartProperty[];
  readonly lines: readonly OrderLine[];
  readonly discounts: readonly {
    readonly code: string | null;
    readonly title: string;
    readonly amount: Money;
  }[];
  /** `null` when nothing ships. */
  readonly shipping: {
    readonly title: string;
    readonly method: 'shipping' | 'pickup' | 'local_delivery';
    readonly instructions: string;
    readonly amount: Money;
    readonly discount: Money;
    readonly tax: Money;
  } | null;
  /** By rate, in percent, over the whole order. */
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
  readonly shippingAddress: CheckoutAddress | null;
  /** `null` when it is the shipping address. */
  readonly billingAddress: CheckoutAddress | null;
  /** `null` when there was nothing to pay. */
  readonly payment: {
    readonly provider: string;
    readonly name: string;
  } | null;
  /** What was asked of a held payment and its provider has not answered yet. */
  readonly paymentAction: ('capture' | 'void') | null;
  /** Until when a held payment can be taken. */
  readonly captureBefore: string | null;
  /** The oldest first. */
  readonly transactions: readonly OrderTransaction[];
  /** `null` when the provider says nothing of it. */
  readonly risk: OrderRisk | null;
  /** The oldest first. */
  readonly disputes: readonly OrderDispute[];
  /** The oldest first. */
  readonly fulfillments: readonly OrderFulfillment[];
  /** The oldest first. */
  readonly refunds: readonly OrderRefund[];
  readonly cancelledAt: string | null;
  readonly cancelReason: ('customer' | 'out_of_stock' | 'fraud' | 'unpaid' | 'other') | null;
  /** What can be done with the order as it is now; anything else answers 409. */
  readonly actions: readonly (
    'cancel' | 'archive' | 'unarchive' | 'mark_paid' | 'capture' | 'void' | 'fulfill' | 'refund'
  )[];
  readonly updatedAt: string;
};

export type UpdateOrderBody = {
  readonly tags: readonly string[];
};

export type CancelOrderBody = {
  readonly reason: 'customer' | 'out_of_stock' | 'fraud' | 'unpaid' | 'other';
  readonly restock: boolean;
  /** For the timeline; the shopper does not see it. */
  readonly note?: string;
};

/** An entry of an order’s timeline. */
export type OrderEvent = {
  readonly id: string;
  readonly type:
    | 'placed'
    | 'paid'
    | 'oversold'
    | 'cancelled'
    | 'archived'
    | 'unarchived'
    | 'tags_changed'
    | 'comment'
    | 'fulfilled'
    | 'tracking_changed'
    | 'refunded'
    | 'refund_failed'
    | 'authorized'
    | 'capture_requested'
    | 'capture_failed'
    | 'void_requested'
    | 'voided'
    | 'capture_due'
    | 'dispute_opened'
    | 'dispute_changed';
  /** In a staff member’s own words. */
  readonly message: string | null;
  readonly data: {
    readonly reason?: 'customer' | 'out_of_stock' | 'fraud' | 'unpaid' | 'other';
    readonly restocked?: boolean;
    readonly variantIds?: readonly string[];
    readonly added?: readonly string[];
    readonly removed?: readonly string[];
    /** How many were sent. */
    readonly units?: number;
    /** Of the refund or the dispute. */
    readonly amount?: Money;
    /** `null` for what is not of a dispute. */
    readonly disputeStatus: ('needs_response' | 'under_review' | 'won' | 'lost') | null;
    readonly refundMethod?: 'provider' | 'manual';
  };
  readonly actor: {
    readonly type: 'user' | 'staff' | 'app' | 'shopper' | 'system';
    /** Of a member of staff; else `null`. */
    readonly name: string | null;
  };
  readonly createdAt: string;
};

export type CreateOrderCommentBody = {
  readonly message: string;
};

export type FulfillOrderBody = {
  readonly lines: readonly {
    readonly lineId: string;
    readonly quantity: number;
  }[];
  readonly trackingCompany?: string;
  readonly trackingNumber?: string;
  /** An `http` or `https` address where the shopper follows the parcel. */
  readonly trackingUrl?: '' | string;
};

export type UpdateFulfillmentBody = {
  readonly trackingCompany?: string;
  readonly trackingNumber?: string;
  /** An `http` or `https` address where the shopper follows the parcel. */
  readonly trackingUrl?: '' | string;
};

export type CalculateOrderRefundBody = {
  readonly lines?: readonly {
    readonly lineId: string;
    readonly quantity: number;
  }[];
  readonly shippingAmount?: PriceInput;
};

export type RefundPreview = {
  readonly lines: readonly {
    readonly lineId: string;
    readonly quantity: number;
    readonly subtotal: Money;
    readonly discount: Money;
    readonly tax: Money;
    /** What the shopper paid for these units. */
    readonly total: Money;
  }[];
  readonly shipping: Money;
  /** What was paid for shipping and not given back. */
  readonly maximumShipping: Money;
  /** The lines and the shipping, within the maximum. */
  readonly suggested: Money;
  /** What was received and not given back. */
  readonly maximum: Money;
  /** What the payment’s provider can give back by itself. */
  readonly provider: {
    /** `whole`: only the whole payment at once. */
    readonly refunds: 'any' | 'whole' | 'none';
    /** Why the provider gives nothing back, for `none`. */
    readonly reason:
      ('manual_payment' | 'not_offered' | 'window_closed' | 'already_refunded') | null;
  };
};

export type RefundOrderBody = {
  readonly lines?: readonly {
    readonly lineId: string;
    readonly quantity: number;
    /** Whether the units can be sold again. */
    readonly restock: boolean;
  }[];
  readonly shippingAmount?: PriceInput;
  /** What is given back in all: `suggested`, or another up to `maximum`. */
  readonly amount: PriceInput;
  readonly method: 'provider' | 'manual';
  readonly reason: 'returned' | 'damaged' | 'out_of_stock' | 'customer' | 'other';
  /** For staff; the shopper does not see it. */
  readonly note?: string;
};

export type RecordOrderDisputeBody = {
  readonly reason: 'fraudulent' | 'not_received' | 'not_as_described' | 'duplicate' | 'other';
  /** What the shopper wants back, up to what was paid. */
  readonly amount: PriceInput;
  readonly status?: 'needs_response' | 'under_review' | 'won' | 'lost';
  /** Until when the bank takes an answer. */
  readonly respondBy?: string | null;
};

export type UpdateOrderDisputeBody = {
  readonly status?: 'needs_response' | 'under_review' | 'won' | 'lost';
  /** Until when the bank takes an answer. */
  readonly respondBy?: string | null;
};

export type OrderDocument = {
  readonly filename: string;
  readonly contentType: 'application/pdf';
  /** The file. */
  readonly content: string;
};

export type DraftOrderSummary = {
  readonly id: string;
  readonly name: string;
  /** `sent` once its link was emailed; `completed` once it is an order. */
  readonly status: 'open' | 'sent' | 'completed';
  readonly email: string;
  readonly customerName: string;
  readonly itemCount: number;
  /** When it was last saved. */
  readonly total: Money;
  readonly order: {
    readonly id: string;
    readonly name: string;
  } | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type DraftOrderInput = {
  /** Whose order it will be; found or made by the email when `null`. */
  readonly customerId?: string | null;
  /** Needed to send the link or to complete it. */
  readonly email?: '' | string;
  /** As the customer writes it; empty when not given. */
  readonly phone?: string;
  /** The customer can enter it themselves. */
  readonly shippingAddress?: CheckoutAddressInput | null;
  readonly billingAddress?: CheckoutAddressInput | null;
  readonly note?: string;
  readonly lines: readonly DraftOrderLineInput[];
  /** Agreed with the customer; `null` to offer them the store’s own rates. */
  readonly shipping?: {
    readonly name: string;
    readonly price: PriceInput;
  } | null;
};

export type DraftOrder = {
  readonly id: string;
  readonly name: string;
  /** `sent` once its link was emailed; `completed` once it is an order. */
  readonly status: 'open' | 'sent' | 'completed';
  readonly email: string;
  readonly customerName: string;
  readonly itemCount: number;
  /** When it was last saved. */
  readonly total: Money;
  readonly order: {
    readonly id: string;
    readonly name: string;
  } | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly customerId: string | null;
  readonly phone: string;
  readonly shippingAddress: CheckoutAddress | null;
  readonly billingAddress: CheckoutAddress | null;
  readonly note: string;
  readonly lines: readonly DraftOrderLine[];
  readonly shipping: {
    readonly name: string;
    readonly price: Money;
  } | null;
  /** As the customer would pay them now. */
  readonly totals: CartTotals;
  readonly message: string;
  readonly sentAt: string | null;
  /** When the link was first opened. */
  readonly openedAt: string | null;
  /** Where the customer pays. Whoever has it sees the order; `null` once completed. */
  readonly paymentUrl: string | null;
};

export type SendDraftOrderBody = {
  readonly message?: string;
};

export type CompleteDraftOrderBody = {
  readonly paid: boolean;
  /** How it is paid, as the customer reads it. */
  readonly paymentName: string;
};

/** Settings → Invoices. */
export type InvoiceSettings = {
  /** `order`: an invoice has the number of its order. `own`: invoices are numbered one after another without a gap, where the law asks for it. */
  readonly numbering: 'order' | 'own';
  /** Before the number of invoices with their own. */
  readonly prefix: string;
  /** The business’s tax or economic number, as it is printed. */
  readonly taxId: string;
  /** Plain text at the end of every invoice, such as how to pay. */
  readonly footer: string;
  readonly version: number;
};

export type UpdateInvoiceSettingsRequest = {
  /** `order`: an invoice has the number of its order. `own`: invoices are numbered one after another without a gap, where the law asks for it. */
  readonly numbering?: 'order' | 'own';
  /** Before the number of invoices with their own. */
  readonly prefix?: string;
  /** The business’s tax or economic number, as it is printed. */
  readonly taxId?: string;
  /** Plain text at the end of every invoice, such as how to pay. */
  readonly footer?: string;
};

/** A checkout that was left. */
export type AbandonedCheckout = {
  readonly id: string;
  readonly email: string;
  /** As the address names them; may be empty. */
  readonly customerName: string;
  /** `recovered`: an order was made of it after its shopper followed the recovery email. `completed`: an order was made of it without that. */
  readonly status: 'open' | 'recovered' | 'completed';
  readonly lines: readonly {
    readonly title: string;
    readonly variantTitle: string;
    readonly quantity: number;
  }[];
  /** Its products at the prices the shopper last saw, before discounts and costs. */
  readonly value: Money;
  /** `no_consent`: the shopper did not agree to marketing email. `not_needed`: they bought something in the meantime. `off`: the store or its plan sends none. */
  readonly recoveryEmail:
    'pending' | 'queued' | 'sent' | 'failed' | 'no_consent' | 'not_needed' | 'off';
  /** When the link was first followed. */
  readonly openedAt: string | null;
  readonly abandonedAt: string;
  readonly order: {
    readonly id: string;
    readonly name: string;
    readonly total: Money;
  } | null;
};

export type AnalyticsOverview = {
  readonly from: string;
  readonly to: string;
  readonly previousFrom: string;
  readonly previousTo: string;
  readonly currency: string;
  /** The totals of the orders placed in the period, tax and shipping included, less their refunds. Cancelled orders and test orders count nowhere. */
  readonly sales: {
    readonly current: Money;
    readonly previous: Money;
  };
  readonly orders: {
    readonly current: number;
    readonly previous: number;
  };
  /** Null without orders. */
  readonly averageOrderValue: {
    readonly current: Money | null;
    readonly previous: Money | null;
  };
  /** Visits, each ending after half an hour without a page. Counted every hour. */
  readonly sessions: {
    readonly current: number;
    readonly previous: number;
  };
  /** Of ten thousand sessions, those with an order. Null without sessions. */
  readonly conversionBps: {
    readonly current: number | null;
    readonly previous: number | null;
  };
  readonly days: readonly {
    readonly date: string;
    readonly sales: Money;
    readonly orders: number;
    readonly sessions: number;
  }[];
  readonly previousDays: readonly {
    readonly date: string;
    readonly sales: Money;
    readonly orders: number;
    readonly sessions: number;
  }[];
  /** Sessions that came at least so far. */
  readonly funnel: {
    readonly sessions: number;
    readonly viewedProduct: number;
    readonly addedToCart: number;
    readonly startedCheckout: number;
    readonly purchased: number;
  };
  readonly topProducts: readonly {
    readonly productId: string;
    readonly title: string;
    readonly quantity: number;
    readonly sales: Money;
  }[];
  readonly topSources: readonly {
    readonly source: string;
    readonly sessions: number;
  }[];
};

/** A table. */
export type AnalyticsReport = {
  readonly report:
    | 'sales_by_day'
    | 'sales_by_product'
    | 'sales_by_collection'
    | 'sales_by_discount'
    | 'sales_by_country'
    | 'sales_by_channel'
    | 'sales_by_source'
    | 'customers'
    | 'sessions_by_source'
    | 'inventory';
  readonly from: string;
  readonly to: string;
  readonly currency: string;
  readonly columns: readonly {
    readonly name:
      | 'day'
      | 'product'
      | 'variant'
      | 'sku'
      | 'collection'
      | 'code'
      | 'discount'
      | 'country'
      | 'channel'
      | 'source'
      | 'medium'
      | 'campaign'
      | 'customerType'
      | 'customers'
      | 'orders'
      | 'quantity'
      | 'refundedQuantity'
      | 'sessions'
      | 'onHand'
      | 'available'
      | 'discountTotal'
      | 'sales';
    /** `money` is in minor units of the currency; `code` one of a few known words. */
    readonly type: 'text' | 'day' | 'country' | 'code' | 'count' | 'money';
  }[];
  /** A value for each column; null for one that is not known. */
  readonly rows: readonly (readonly (string | number | null)[])[];
  readonly isTruncated: boolean;
};

/** Settings → Tracking & consent. */
export type TrackingSettings = {
  /** `where_required`: visitors are asked in regions where the law wants consent before anything that is not necessary; elsewhere they can refuse. `everywhere`: always asked. */
  readonly consent: 'where_required' | 'everywhere';
  /** A Google Analytics 4 measurement ID; empty for none. */
  readonly googleAnalyticsId: string;
  /** A Meta pixel ID; empty for none. */
  readonly metaPixelId: string;
  /** A Google Tag Manager container ID; empty for none. */
  readonly tagManagerId: string;
  readonly version: number;
};

export type UpdateTrackingSettingsRequest = {
  /** `where_required`: visitors are asked in regions where the law wants consent before anything that is not necessary; elsewhere they can refuse. `everywhere`: always asked. */
  readonly consent?: 'where_required' | 'everywhere';
  /** A Google Analytics 4 measurement ID; empty for none. */
  readonly googleAnalyticsId?: string;
  /** A Meta pixel ID; empty for none. */
  readonly metaPixelId?: string;
  /** A Google Tag Manager container ID; empty for none. */
  readonly tagManagerId?: string;
};

export type ProductFeedList = {
  readonly data: readonly ProductFeed[];
};

export type UpdateProductFeedRequest = {
  readonly enabled: boolean;
};

/** A list of products for a catalog. */
export type ProductFeed = {
  readonly channel: 'google' | 'meta';
  readonly enabled: boolean;
  /** The address to give to the channel. */
  readonly url: string;
  /** Null until it was made once. */
  readonly generatedAt: string | null;
  /** Variants in the feed. */
  readonly items: number;
  /** Variants left out because the channel would refuse them: without an image. */
  readonly skipped: number;
  /** When making it last failed; the feed before is served on. */
  readonly failedAt: string | null;
};

export type SenderAddressAnswer = {
  readonly sender: SenderAddress | null;
};

export type SetSenderAddressRequest = {
  readonly address: string;
};

/** The merchant’s own address of emails. */
export type SenderAddress = {
  readonly address: string;
  readonly domain: string;
  /** `verified`: emails to shoppers come from it. `failed`: the record never came, or is gone; emails come from the platform’s address. */
  readonly status: 'pending' | 'verified' | 'failed';
  readonly problem: ('missing' | 'mismatch' | 'dns_unavailable') | null;
  readonly record: SenderRecord;
  readonly advisedRecord: SenderAdvisedRecord;
  readonly verifiedAt: string | null;
  readonly lastCheckedAt: string | null;
};

export type NotificationTemplateList = {
  readonly data: readonly NotificationTemplate[];
};

/** What an email is about. */
export type NotificationType =
  | 'order_confirmation'
  | 'shipping_confirmation'
  | 'shipping_update'
  | 'order_cancelled'
  | 'order_refunded'
  | 'sign_in_code'
  | 'staff_new_order'
  | 'staff_contact_message'
  | 'abandoned_checkout'
  | 'order_invoice'
  | 'ready_for_pickup'
  | 'staff_capture_reminder'
  | 'staff_low_stock'
  | 'review_request';

/** An email as sent, with made-up contents. */
export type NotificationPreview = {
  readonly type: NotificationType;
  /** The name of the sender. */
  readonly from: string;
  /** Where an answer goes; empty for nowhere. */
  readonly replyTo: string;
  readonly subject: string;
  /** A whole HTML document. Show it isolated from your own page. */
  readonly html: string;
  readonly text: string;
};

/** The words of an email. `{{variable}}` is replaced by its value; nothing else is read. An unknown variable answers 422 with `unknown_variable`, one that is written wrongly with `malformed_variable`. */
export type EmailText = {
  readonly subject: string;
  /** The heading. */
  readonly title: string;
  /** Plain text; an empty line begins a paragraph. A paragraph with a variable that has no value is left out. */
  readonly body: string;
};

/** The words of an email in one language: the store’s own, or the default. */
export type EmailTemplate = {
  readonly type: NotificationType;
  readonly locale: string;
  readonly subject: string;
  /** The heading. */
  readonly title: string;
  /** Plain text; an empty line begins a paragraph. A paragraph with a variable that has no value is left out. */
  readonly body: string;
  /** Whether these are the store’s own words. */
  readonly isCustomized: boolean;
  /** What this email can name. */
  readonly variables: readonly (
    | 'store_name'
    | 'order_name'
    | 'order_total'
    | 'customer_name'
    | 'tracking_company'
    | 'tracking_number'
    | 'refund_amount'
    | 'code'
    | 'sender_name'
    | 'sender_email'
    | 'cart_total'
    | 'discount_code'
    | 'pickup_instructions'
    | 'product_count'
  )[];
  readonly version: number;
  readonly updatedAt: string | null;
};

/** An email of the store, kept for 90 days. */
export type EmailMessage = {
  readonly id: string;
  readonly type: NotificationType;
  /** Whether staff sent it to themselves as a test. */
  readonly test: boolean;
  readonly to: string;
  /** Null until it was written. */
  readonly subject: string | null;
  /** `sent`: the mail server accepted it. `failed`: it refused it, or did not answer after several attempts. `bounced`: it came back. `complained`: the recipient called it spam. */
  readonly status: 'queued' | 'sending' | 'sent' | 'failed' | 'bounced' | 'complained';
  /** What the mail server said. */
  readonly error: string | null;
  readonly orderId: string | null;
  readonly createdAt: string;
  readonly sentAt: string | null;
};

export type MetafieldDefinition = {
  readonly id: string;
  readonly ownerType: 'product' | 'variant' | 'collection' | 'customer' | 'order';
  readonly key: MetafieldKey;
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
  readonly name: string;
  /** Shown beside the field to staff. */
  readonly description: string;
  readonly rules: MetafieldRules;
  /** Whether the values are in the Storefront API, for products, variants and collections. Anyone can then read them. */
  readonly isVisible: boolean;
  readonly version: number;
};

export type CreateMetafieldDefinitionBody = {
  readonly ownerType: 'product' | 'variant' | 'collection' | 'customer' | 'order';
  readonly key: MetafieldKey;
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
  readonly name: string;
  /** Shown beside the field to staff. */
  readonly description?: string;
  readonly rules?: MetafieldRulesInput;
  /** Whether the values are in the Storefront API, for products, variants and collections. Anyone can then read them. */
  readonly isVisible?: boolean;
};

export type UpdateMetafieldDefinitionBody = {
  readonly name?: string;
  /** Shown beside the field to staff. */
  readonly description?: string;
  readonly rules?: MetafieldRulesInput;
  /** Whether the values are in the Storefront API, for products, variants and collections. Anyone can then read them. */
  readonly isVisible?: boolean;
};

/** Every field of the kind of owner, by name. */
export type Metafields = {
  readonly data: readonly {
    readonly definition: MetafieldDefinition;
    readonly value: MetafieldValue | null;
  }[];
};

export type MetafieldChanges = {
  /** By key. `null` clears a value; what is not named stays. */
  readonly values: { readonly [name: string]: MetafieldValue | null };
};

export type Review = {
  readonly id: string;
  readonly status: 'pending' | 'published' | 'rejected';
  readonly rating: number;
  readonly title: string;
  readonly body: string;
  readonly authorName: string;
  /** Why it waits for staff, where the store shows others at once. */
  readonly suspicions: readonly ('link' | 'shouting' | 'repeated')[];
  readonly product: {
    readonly id: string;
    readonly title: string;
  };
  readonly order: {
    readonly id: string;
    readonly name: string;
  };
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type ModerateReviewBody = {
  readonly status: 'published' | 'rejected';
};

export type ReviewSettings = {
  /** Whether shoppers who agreed to marketing emails are asked for a review, once per order. */
  readonly requestEmails: boolean;
  /** After the last of the order was sent. */
  readonly requestAfterDays: number;
  /** `all`: a review is shown once staff publish it. `suspicious`: at once, unless something in it asks for a look. */
  readonly moderation: 'all' | 'suspicious';
  readonly version: number;
};

export type UpdateReviewSettingsRequest = {
  /** Whether shoppers who agreed to marketing emails are asked for a review, once per order. */
  readonly requestEmails?: boolean;
  /** After the last of the order was sent. */
  readonly requestAfterDays?: number;
  /** `all`: a review is shown once staff publish it. `suspicious`: at once, unless something in it asks for a look. */
  readonly moderation?: 'all' | 'suspicious';
};

/** In the store’s country. Empty strings for the parts not given. */
export type BusinessAddress = {
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  readonly region: string;
  readonly postalCode: string;
};

/** In the store’s country. Empty strings for the parts not given. */
export type BusinessAddressInput = {
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  readonly region: string;
  readonly postalCode: string;
};

/** Abandoned checkouts. */
export type CheckoutRecovery = {
  /** Whether shoppers who left are sent an email with a link that restores their cart. Only those who agreed to marketing email are. */
  readonly enabled: boolean;
  /** Hours without a visit after which a checkout counts as abandoned. */
  readonly afterHours: number;
  /** A discount code the email offers and its link applies, while it can be used. Empty for none. */
  readonly discountCode: string;
};

/** Abandoned checkouts. */
export type CheckoutRecoveryInput = {
  /** Whether shoppers who left are sent an email with a link that restores their cart. Only those who agreed to marketing email are. */
  readonly enabled: boolean;
  /** Hours without a visit after which a checkout counts as abandoned. */
  readonly afterHours: number;
  /** A discount code the email offers and its link applies, while it can be used. Empty for none. */
  readonly discountCode: string;
};

/** The point crops keep in view, relative to the image’s width and height. */
export type FocalPoint = {
  /** From the left edge (0) to the right (1). */
  readonly x: number;
  /** From the top edge (0) to the bottom (1). */
  readonly y: number;
};

/** Signed delivery URLs of a ready image. */
export type MediaImage = {
  /** A square crop around the focal point, 320 pixels, for grids and pickers. */
  readonly thumbnailUrl: string;
  /** The image at its own aspect ratio in several widths, no wider than the original: a `srcset`. WebP, from the image domain; the URLs do not expire. */
  readonly sizes: readonly {
    readonly width: number;
    readonly url: string;
  }[];
};

/** The point crops keep in view, relative to the image’s width and height. */
export type FocalPointInput = {
  /** From the left edge (0) to the right (1). */
  readonly x: number;
  /** From the top edge (0) to the bottom (1). */
  readonly y: number;
};

/** A product as lists show it. */
export type ProductSummary = {
  readonly id: string;
  readonly title: string;
  readonly handle: string;
  /** Sanitized rich text. */
  readonly descriptionHtml: string;
  readonly status: 'draft' | 'active' | 'archived';
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly seo: ProductSeo;
  readonly templateSuffix: string | null;
  /** When it first became `active`. */
  readonly publishedAt: string | null;
  /** When a draft becomes `active` by itself, within minutes. */
  readonly publishAt: string | null;
  readonly options: readonly ProductOption[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
  readonly variantCount: number;
  readonly priceRange: {
    readonly min: Price;
    readonly max: Price;
  };
  /** The first image, if any. */
  readonly featuredMedia: ProductMedia | null;
  /** With `expand=variants`. */
  readonly variants?: readonly Variant[];
  /** With `expand=media`. */
  readonly media?: readonly ProductMedia[];
};

export type ProductSeoInput = {
  readonly title?: string | null;
  readonly description?: string | null;
};

/** Names are unique, case aside; the array’s order is the options’ order. */
export type ProductOptionInput = {
  readonly name: string;
  /** In the order shoppers see them; unique, case aside. */
  readonly values: readonly string[];
};

export type VariantInput = {
  /** An existing variant of the product, kept with its identifier; omitted fields keep their values. Without one, a new variant. */
  readonly id?: string;
  /** One value of each option, in the options’ order; `[]` without. */
  readonly optionValues?: readonly string[];
  readonly sku?: string | null;
  readonly barcode?: string | null;
  /** A new variant without a price takes that of the product’s first variant, or 0. */
  readonly price?: PriceInput;
  readonly compareAtPrice?: PriceInput | null;
  readonly cost?: PriceInput | null;
  readonly taxable?: boolean;
  readonly requiresShipping?: boolean;
  readonly weightGrams?: number | null;
  readonly inventoryTracked?: boolean;
  readonly inventoryPolicy?: 'deny' | 'continue';
  readonly lowStockThreshold?: number | null;
  readonly mediaId?: string | null;
};

/** What search engines show; `null` falls back. */
export type ProductSeo = {
  readonly title: string | null;
  readonly description: string | null;
};

/** An option and its values, in their order. */
export type ProductOption = {
  readonly name: string;
  readonly position: number;
  readonly values: readonly string[];
};

/** A purchasable combination of option values. */
export type Variant = {
  readonly id: string;
  /** The option values joined, or `Default`. */
  readonly title: string;
  /** One value per option, in the options’ order; empty without options. */
  readonly optionValues: readonly string[];
  readonly position: number;
  readonly sku: string | null;
  readonly barcode: string | null;
  readonly price: Price;
  readonly compareAtPrice: Price | null;
  readonly cost: Price | null;
  readonly taxable: boolean;
  readonly requiresShipping: boolean;
  readonly weightGrams: number | null;
  readonly inventoryTracked: boolean;
  /** When a tracked variant is out of stock: `deny` stops selling, `continue` not. */
  readonly inventoryPolicy: 'deny' | 'continue';
  readonly lowStockThreshold: number | null;
  /** The variant’s image, one of the product’s. */
  readonly mediaId: string | null;
};

/** An image of the product, in the product’s order. */
export type ProductMedia = {
  readonly id: string;
  readonly position: number;
  readonly alt: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly image: MediaImage | null;
};

/** Where stock is kept. Every store has a default location; more arrive in P9. */
export type Location = {
  readonly id: string;
  readonly name: string;
  readonly isDefault: boolean;
  readonly isActive: boolean;
  readonly createdAt: string;
};

/** A level with the names of its variant. */
export type InventoryLevelListItem = {
  readonly variantId: string;
  readonly locationId: string;
  /** Physically in stock. Below zero only for a variant that keeps selling. */
  readonly onHand: number;
  /** Allocated to placed orders not yet fulfilled. */
  readonly committed: number;
  /** Held by open payment sessions. */
  readonly reserved: number;
  /** `onHand − committed − reserved`: what shoppers can buy. */
  readonly available: number;
  /** The variant’s `inventoryTracked`. */
  readonly tracked: boolean;
  /** The variant’s policy at zero stock: `deny` stops selling, `continue` keeps selling. */
  readonly inventoryPolicy: 'deny' | 'continue';
  /** Whether shoppers can buy it here: untracked, `continue`, or something available. */
  readonly availableForSale: boolean;
  readonly updatedAt: string;
  readonly product: {
    readonly id: string;
    readonly title: string;
  };
  readonly variant: {
    /** The option values joined, or `Default`. */
    readonly title: string;
    readonly sku: string | null;
  };
};

export type InventoryChange =
  | {
      readonly variantId: string;
      /** Added to what is on hand; negative to remove. */
      readonly delta: number;
    }
  | {
      readonly variantId: string;
      /** What is on hand after counting; the difference is recorded. */
      readonly onHand: number;
    };

/** The stock of a variant at a location. A variant that was never stocked there has a level of zero. */
export type InventoryLevel = {
  readonly variantId: string;
  readonly locationId: string;
  /** Physically in stock. Below zero only for a variant that keeps selling. */
  readonly onHand: number;
  /** Allocated to placed orders not yet fulfilled. */
  readonly committed: number;
  /** Held by open payment sessions. */
  readonly reserved: number;
  /** `onHand − committed − reserved`: what shoppers can buy. */
  readonly available: number;
  /** The variant’s `inventoryTracked`. */
  readonly tracked: boolean;
  /** The variant’s policy at zero stock: `deny` stops selling, `continue` keeps selling. */
  readonly inventoryPolicy: 'deny' | 'continue';
  /** Whether shoppers can buy it here: untracked, `continue`, or something available. */
  readonly availableForSale: boolean;
  readonly updatedAt: string;
};

/** One change to stock: who, when, why and by how much. */
export type InventoryMovement = {
  readonly variantId: string;
  readonly locationId: string;
  readonly kind: 'adjustment' | 'sale' | 'fulfillment' | 'cancel' | 'restock';
  readonly onHandDelta: number;
  readonly committedDelta: number;
  readonly reason:
    | ('correction' | 'received' | 'returned' | 'damaged' | 'theft_or_loss' | 'promotion' | 'other')
    | null;
  /** What caused it, such as an order (from P4); null for an adjustment. */
  readonly reference: {
    readonly type: string;
    readonly id: string;
  } | null;
  readonly actor: {
    readonly type: 'user' | 'staff' | 'app' | 'system' | 'shopper';
    /** A TypeID; null for the system. */
    readonly id: string | null;
  };
  readonly createdAt: string;
};

/** A condition on a product. Text and tags compare case aside; a product without a vendor or type has empty text. `price` and `stock` hold when some variant satisfies them; stock is what a tracked variant has available, and untracked variants have none. */
export type CollectionRule =
  | {
      readonly field: 'tag';
      readonly relation: 'equals' | 'not_equals';
      readonly value: string;
    }
  | {
      readonly field: 'title' | 'vendor' | 'productType';
      readonly relation:
        'equals' | 'not_equals' | 'contains' | 'not_contains' | 'starts_with' | 'ends_with';
      readonly value: string;
    }
  | {
      readonly field: 'price';
      readonly relation: 'equals' | 'not_equals' | 'greater_than' | 'less_than';
      /** Minor units. */
      readonly value: number;
    }
  | {
      readonly field: 'stock';
      readonly relation: 'equals' | 'not_equals' | 'greater_than' | 'less_than';
      readonly value: number;
    };

export type CollectionSeoInput = {
  readonly title?: string | null;
  readonly description?: string | null;
};

export type CollectionImage = {
  readonly id: string;
  readonly alt: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly image: MediaImage | null;
};

/** What search engines show; `null` falls back. */
export type CollectionSeo = {
  readonly title: string | null;
  readonly description: string | null;
};

export type CollectionProduct = {
  readonly id: string;
  readonly title: string;
  readonly handle: string;
  readonly status: 'draft' | 'active' | 'archived';
  /** In a manual collection, the merchant’s order; otherwise `null`. */
  readonly position: number | null;
};

/** The product list’s filters (`listProducts`); none exports every product. */
export type ProductExportFilters = {
  readonly q?: string;
  readonly status?: 'draft' | 'active' | 'archived';
  readonly vendor?: string;
  readonly productType?: string;
  readonly tag?: string;
  readonly collectionId?: string;
  readonly stock?: 'in_stock' | 'out_of_stock';
};

export type CreateCustomerImportRequest = {
  readonly kind: 'customer_import';
  readonly file: {
    readonly filename: string;
    /** The file’s exact size in bytes; at most 52428800. */
    readonly byteSize: number;
  };
  readonly dryRun?: boolean;
  /** Where the file comes from: the platform’s own CSV format, or the export of another platform, whose rows are turned into products or customers of this one. */
  readonly source?: 'storebuilder' | 'shopify' | 'woocommerce';
  /** What columns of the file are read as, by their name in it, where that differs from what the source calls them; `null` leaves a column out. */
  readonly columns?: {
    readonly [name: string]:
      | (
          | 'handle'
          | 'title'
          | 'description'
          | 'status'
          | 'vendor'
          | 'productType'
          | 'tags'
          | 'seoTitle'
          | 'seoDescription'
          | 'option1Name'
          | 'option1Value'
          | 'option2Name'
          | 'option2Value'
          | 'option3Name'
          | 'option3Value'
          | 'sku'
          | 'barcode'
          | 'price'
          | 'compareAtPrice'
          | 'cost'
          | 'taxable'
          | 'requiresShipping'
          | 'weightGrams'
          | 'inventoryTracked'
          | 'inventoryPolicy'
          | 'lowStockThreshold'
          | 'variantImage'
          | 'imageUrls'
          | 'imageIds'
          | 'rowType'
          | 'rowId'
          | 'parent'
          | 'published'
          | 'visibility'
          | 'shortDescription'
          | 'categories'
          | 'salePrice'
          | 'saleStartsAt'
          | 'saleEndsAt'
          | 'taxStatus'
          | 'inStock'
          | 'inventoryTracker'
          | 'inventoryQuantity'
          | 'weightKg'
          | 'weightLb'
          | 'weightOz'
          | 'length'
          | 'width'
          | 'height'
          | 'imageUrl'
          | 'imagePosition'
          | 'imageAltText'
          | 'variantImageUrl'
          | 'giftCard'
          | 'featured'
          | 'email'
          | 'firstName'
          | 'lastName'
          | 'phone'
          | 'language'
          | 'acceptsMarketing'
          | 'marketingConsentAt'
          | 'marketingConsentSource'
          | 'note'
          | 'addressFirstName'
          | 'addressLastName'
          | 'company'
          | 'address1'
          | 'address2'
          | 'city'
          | 'regionCode'
          | 'postalCode'
          | 'countryCode'
          | 'addressPhone'
          | 'fullName'
          | 'taxExempt'
          | 'customerSince'
        )
      | null;
  };
};

export type CreateCustomerExportRequest = {
  readonly kind: 'customer_export';
  readonly filters?: CustomerExportFilters;
};

export type CreateOrderExportRequest = {
  readonly kind: 'order_export';
  readonly filters?: OrderExportFilters;
};

export type CreateAuditExportRequest = {
  readonly kind: 'audit_export';
  readonly filters?: AuditExportFilters;
};

/** The same changes to many products, each written on its own: the error report names those that could not be changed. */
export type CreateProductEditRequest = {
  readonly kind: 'product_edit';
  /** These products, or those the product list’s filters find; no filters are every product. Products made after the job are left alone. */
  readonly products:
    | {
        readonly ids: readonly string[];
      }
    | {
        readonly filters: ProductExportFilters;
      };
  readonly changes: ProductEditChanges;
};

/** Everything the store holds as one ZIP: the CSV files of the other exports, every other record as JSON in `data/`, and the original files of the media library in `media/`. Without passwords, tokens and the credentials of payment providers. */
export type CreateStoreExportRequest = {
  readonly kind: 'store_export';
};

/** Products, levels or customers by outcome, after the kind of import; an export counts what it wrote as `created`. A dry run counts what an import would do. */
export type BulkJobSummary = {
  readonly created: number;
  readonly updated: number;
  readonly unchanged: number;
  readonly failed: number;
};

/** A theme stores can install. */
export type CatalogTheme = {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly author: string;
  /** The current version of each major version a store can install. */
  readonly versions: readonly {
    readonly major: number;
    readonly version: string;
  }[];
  /** What it is for, in the caller’s language. */
  readonly description: string;
  /** The looks the theme offers, the usual one first. */
  readonly styles: readonly {
    /** Names the look in the address of a demo. */
    readonly slug: string;
    readonly name: string;
    /** Its colors, the background first. */
    readonly colors: readonly string[];
  }[];
};

/** Changes in order (RFC 6902), all made or none; without `copy`. */
export type JsonPatch = readonly (
  | {
      readonly op: 'add';
      /** A JSON Pointer (RFC 6901), such as `/sections/hero/settings/title`. */
      readonly path: string;
      /** Any JSON value. */
      readonly value: Schema0;
    }
  | {
      readonly op: 'replace';
      /** A JSON Pointer (RFC 6901), such as `/sections/hero/settings/title`. */
      readonly path: string;
      /** Any JSON value. */
      readonly value: Schema0;
    }
  | {
      readonly op: 'remove';
      /** A JSON Pointer (RFC 6901), such as `/sections/hero/settings/title`. */
      readonly path: string;
    }
  | {
      readonly op: 'move';
      /** A JSON Pointer (RFC 6901), such as `/sections/hero/settings/title`. */
      readonly from: string;
      /** A JSON Pointer (RFC 6901), such as `/sections/hero/settings/title`. */
      readonly path: string;
    }
  | {
      readonly op: 'test';
      /** A JSON Pointer (RFC 6901), such as `/sections/hero/settings/title`. */
      readonly path: string;
      /** Any JSON value. */
      readonly value: Schema0;
    }
)[];

export type ThemeTemplateSummary = {
  /** A template type, an alternate such as `product.gift`, or a section group. */
  readonly key: string;
  readonly version: number;
  readonly updatedAt: string;
};

/** `{ schemaVersion, sections, order }`, validated against the theme’s manifest. */
export type TemplateDocument = { readonly [name: string]: unknown };

/** A link that shows a theme to who has it. */
export type PreviewLink = {
  readonly id: string;
  readonly createdAt: string;
  readonly expiresAt: string;
};

export type MenuSummary = {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  /** Its items at every level. */
  readonly itemCount: number;
  readonly version: number;
  readonly updatedAt: string;
};

/** An item with its children, at most 3 levels in all. */
export type MenuItemInput = {
  readonly title: string;
  readonly link: MenuLink;
  readonly items?: readonly MenuItemInput[];
};

export type MenuItem = {
  readonly id: string;
  readonly title: string;
  readonly link: MenuLink;
  readonly items: readonly MenuItem[];
};

export type PolicySummary = {
  readonly type: 'refund' | 'privacy' | 'terms' | 'shipping';
  /** Whether it has text: only then do shoppers see it. */
  readonly isWritten: boolean;
  /** `null` for a policy nobody has saved yet. */
  readonly updatedAt: string | null;
};

export type PageSummary = {
  readonly id: string;
  readonly title: string;
  readonly handle: string;
  readonly templateSuffix: string | null;
  readonly publishedAt: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type ContentSeoInput = {
  readonly title?: string | null;
  readonly description?: string | null;
};

/** What search engines show; `null` falls back. */
export type ContentSeo = {
  readonly title: string | null;
  readonly description: string | null;
};

export type ArticleSummary = {
  readonly id: string;
  readonly blogId: string;
  readonly title: string;
  readonly handle: string;
  readonly authorName: string | null;
  readonly tags: readonly string[];
  /** `null` also once it was deleted. */
  readonly image: ArticleImage | null;
  readonly templateSuffix: string | null;
  readonly publishedAt: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type ArticleImage = {
  readonly id: string;
  readonly alt: string | null;
  readonly width: number | null;
  readonly height: number | null;
  /** `null` while it is processed. */
  readonly image: MediaImage | null;
};

export type UsageMeter = {
  readonly entitlement:
    'products.max' | 'storage.max_bytes' | 'staff.max' | 'themes.max_instances' | 'stores.max';
  /** Now: live products; bytes of media, uploads under way included; members and open invitations; themes in the library; open stores of the organization. */
  readonly used: number;
  /** `null` is unlimited. */
  readonly limit: number | null;
  /** `near`: 80% or more. `reached`: nothing more fits. `over`: more than the plan allows, as after a downgrade; nothing is deleted. */
  readonly level: 'ok' | 'near' | 'reached' | 'over';
};

export type AuditLogEntry = {
  readonly id: string;
  readonly occurredAt: string;
  /** Name and email as they are now, or the API token’s name; null for an account that is gone. */
  readonly actor: {
    /** `app` is a program with an API token; `staff` and `system` are the platform; `anonymous` nobody signed in. */
    readonly type: 'user' | 'staff' | 'app' | 'system' | 'anonymous';
    readonly id: string | null;
    readonly apiTokenId: string | null;
    readonly name: string | null;
    readonly email: string | null;
  };
  readonly action: string;
  readonly resourceId: string | null;
  /** What changed, by field; never a secret. */
  readonly summary: { readonly [name: string]: unknown };
  readonly ip: string | null;
  readonly userAgent: string | null;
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

/** A condition on a customer. `lastOrder` and `joined` count whole days back from now: `within_days` is the last so many, `before_days` is longer ago, which a customer without an order is not. `location` is that of the default address; a customer without one is nowhere, so `is_not` holds. Tags compare case aside. */
export type SegmentCondition =
  | {
      readonly field: 'totalSpent';
      readonly relation: 'at_least' | 'at_most';
      /** Minor units. */
      readonly value: number;
    }
  | {
      readonly field: 'ordersCount';
      readonly relation: 'at_least' | 'at_most' | 'equals';
      readonly value: number;
    }
  | {
      readonly field: 'lastOrder';
      readonly relation: 'within_days' | 'before_days';
      readonly value: number;
    }
  | {
      readonly field: 'joined';
      readonly relation: 'within_days' | 'before_days';
      readonly value: number;
    }
  | {
      readonly field: 'location';
      readonly relation: 'is' | 'is_not';
      /** A country, `IR`, or a region of one by ISO 3166-2, `IR-23`. */
      readonly value: string;
    }
  | {
      readonly field: 'tag';
      readonly relation: 'has' | 'has_not';
      readonly value: string;
    }
  | {
      readonly field: 'marketing';
      readonly relation: 'is';
      readonly value: 'subscribed' | 'not_subscribed';
    }
  | {
      readonly field: 'account';
      readonly relation: 'is' | 'is_not';
      readonly value: 'guest' | 'registered' | 'disabled';
    };

export type ShippingZoneCountry = {
  /** ISO 3166-1 alpha-2. */
  readonly countryCode: string;
  /** The regions shipped to, by the part after the country in their ISO 3166-2 code; empty for the whole country. */
  readonly regionCodes: readonly string[];
};

export type ShippingZoneCountryInput = {
  /** ISO 3166-1 alpha-2. */
  readonly countryCode: string;
  /** The regions shipped to, by the part after the country in their ISO 3166-2 code; empty for the whole country. */
  readonly regionCodes?: readonly string[];
};

/** An amount in minor units of the store’s currency. */
export type Price = {
  readonly amount: number;
};

/** An amount in minor units of the store’s currency. */
export type PriceInput = {
  readonly amount: number;
};

export type DiscountValue =
  | {
      readonly kind: 'percentage';
      /** Basis points: 1,000 is 10%. */
      readonly percentageBps: number;
    }
  | {
      readonly kind: 'fixed_amount';
      readonly amount: PositivePrice;
    }
  | {
      readonly kind: 'free_shipping';
    };

/** Minor units of the store’s currency, above zero. */
export type PositivePrice = {
  readonly amount: number;
};

export type BuyXGetY = {
  readonly buyQuantity: number;
  readonly getQuantity: number;
  /** How many sets of one order it applies to; `null`: every set. */
  readonly maxUsesPerOrder: number | null;
  /** What the units got are among. */
  readonly get: DiscountTarget;
};

export type DiscountTarget =
  | {
      readonly type: 'order';
    }
  | {
      readonly type: 'products';
      readonly items: readonly {
        readonly id: string;
        /** `null` once it is deleted: the discount then no longer finds it. */
        readonly title: string | null;
      }[];
    }
  | {
      readonly type: 'collections';
      readonly items: readonly {
        readonly id: string;
        /** `null` once it is deleted: the discount then no longer finds it. */
        readonly title: string | null;
      }[];
    };

export type DiscountEligibility =
  | {
      readonly type: 'everyone';
    }
  | {
      readonly type: 'segments';
      readonly items: readonly {
        readonly id: string;
        readonly title: string;
      }[];
    }
  | {
      readonly type: 'customers';
      readonly items: readonly {
        readonly id: string;
        readonly title: string;
      }[];
    };

/** Minor units of the store’s currency, above zero. */
export type PositivePriceInput = {
  readonly amount: number;
};

export type BuyXGetYInput = {
  readonly buyQuantity: number;
  readonly getQuantity: number;
  /** How many sets of one order it applies to; `null`: every set. */
  readonly maxUsesPerOrder?: number | null;
  readonly get: DiscountTargetInput;
};

/** Whom it is for. Segments and customers need the shopper to sign in: an email alone proves nobody. */
export type DiscountEligibilityInput =
  | {
      readonly type: 'everyone';
    }
  | {
      readonly type: 'segments';
      readonly ids: readonly string[];
    }
  | {
      readonly type: 'customers';
      readonly ids: readonly string[];
    };

/** What the discount reduces. Free shipping takes `order`. */
export type DiscountTargetInput =
  | {
      readonly type: 'order';
    }
  | {
      readonly type: 'products';
      readonly ids: readonly string[];
    }
  | {
      readonly type: 'collections';
      readonly ids: readonly string[];
    };

export type DiscountUsage = {
  readonly discountId: string | null;
  /** Empty for an automatic discount. */
  readonly code: string;
  readonly title: string;
  readonly ordersCount: number;
  /** What it took off these orders. */
  readonly discountTotal: Money;
  /** The totals of these orders, tax and shipping included, less their refunds. */
  readonly revenue: Money;
};

export type Money = {
  /** In minor units of the currency. */
  readonly amount: number;
  /** ISO 4217. */
  readonly currency: string;
};

/** A name and a value, such as an engraving’s text. */
export type CartProperty = {
  readonly name: string;
  readonly value: string;
};

/** As it was sold, whatever became of the product since. */
export type OrderLine = {
  readonly id: string;
  readonly productId: string;
  readonly variantId: string;
  readonly title: string;
  readonly variantTitle: string;
  readonly sku: string | null;
  readonly image: StorefrontImage | null;
  readonly quantity: number;
  readonly fulfilledQuantity: number;
  readonly refundedQuantity: number;
  /** Units still to be sent: neither sent nor refunded before that. */
  readonly fulfillableQuantity: number;
  readonly properties: readonly CartProperty[];
  readonly requiresShipping: boolean;
  /** An item staff wrote themselves: `productId` and `variantId` then name nothing. */
  readonly isCustom: boolean;
  readonly unitPrice: Money;
  readonly subtotal: Money;
  readonly discount: Money;
  readonly tax: Money;
  readonly total: Money;
  readonly taxes: readonly {
    readonly title: string;
    readonly rate: string;
    readonly amount: Money;
  }[];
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

export type OrderTransaction = {
  readonly id: string;
  readonly kind: 'authorization' | 'capture' | 'sale' | 'refund' | 'void';
  readonly status: 'pending' | 'success' | 'failure';
  readonly amount: Money;
  readonly provider: string;
  /** What the provider calls it; empty for a payment staff recorded. */
  readonly providerRef: string;
  readonly processedAt: string;
};

/** What the payment’s provider thinks of it. */
export type OrderRisk = {
  readonly level: 'normal' | 'elevated' | 'high';
  /** In the provider’s own words or codes. */
  readonly reasons: readonly string[];
};

/** The shopper asked their bank for the money back. It moves no money here: what is given back is a refund. */
export type OrderDispute = {
  readonly id: string;
  /** `lost`: the bank took the money back; `won`: the merchant keeps it. */
  readonly status: 'needs_response' | 'under_review' | 'won' | 'lost';
  readonly reason: 'fraudulent' | 'not_received' | 'not_as_described' | 'duplicate' | 'other';
  readonly amount: Money;
  readonly provider: string;
  /** Staff recorded it. What the provider reports is changed by the provider alone. */
  readonly byHand: boolean;
  /** Until when the bank takes an answer. */
  readonly respondBy: string | null;
  readonly openedAt: string;
  readonly updatedAt: string;
  readonly closedAt: string | null;
};

/** What was sent together. */
export type OrderFulfillment = {
  readonly id: string;
  readonly status: 'pending' | 'shipped' | 'delivered' | 'cancelled';
  readonly trackingCompany: string;
  readonly trackingNumber: string;
  readonly trackingUrl: string;
  readonly lines: readonly {
    readonly lineId: string;
    readonly quantity: number;
  }[];
  readonly shippedAt: string;
  readonly updatedAt: string;
};

/** Money given back, or to be. */
export type OrderRefund = {
  readonly id: string;
  /** `pending` until the provider has answered; `failed`: it refused, and no money moved. */
  readonly status: 'pending' | 'succeeded' | 'failed';
  /** `manual`: staff give the money back themselves, outside the platform. */
  readonly method: 'provider' | 'manual';
  readonly amount: Money;
  /** What of the amount is for the shipping. */
  readonly shippingAmount: Money;
  readonly reason: 'returned' | 'damaged' | 'out_of_stock' | 'customer' | 'other';
  readonly note: string;
  /** The provider’s, of a refusal. */
  readonly errorCode: string | null;
  readonly lines: readonly {
    readonly lineId: string;
    readonly quantity: number;
    readonly amount: Money;
    readonly restock: boolean;
  }[];
  readonly createdAt: string;
  readonly settledAt: string | null;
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

export type DraftOrderLineInput = {
  /** A variant shoppers can buy; `null` for an item of your own. */
  readonly variantId?: string | null;
  /** Of an item of your own. */
  readonly title?: string | null;
  readonly quantity: number;
  /** For one unit; `null` for the catalog’s price, which an item of your own has not. */
  readonly price?: PriceInput | null;
  /** Of an item of your own. */
  readonly taxable?: boolean;
  /** Of an item of your own. */
  readonly requiresShipping?: boolean;
};

export type DraftOrderLine = {
  readonly id: string;
  readonly variantId: string | null;
  readonly title: string;
  readonly variantTitle: string;
  readonly sku: string | null;
  readonly image: StorefrontImage | null;
  readonly quantity: number;
  readonly price: Money;
  /** Whether staff set it. */
  readonly hasOwnPrice: boolean;
  readonly taxable: boolean;
  readonly requiresShipping: boolean;
  readonly total: Money;
  /** Whether that many can be bought now. */
  readonly isAvailable: boolean;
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

/** The `TXT` record to create: the public half of the key that signs the emails. */
export type SenderRecord = {
  readonly name: string;
  readonly value: string;
};

/** A DMARC policy, while the domain has none: large mailbox providers ask for one. Not needed for `verified`. */
export type SenderAdvisedRecord = {
  readonly name: string;
  readonly value: string;
} | null;

export type NotificationTemplate = {
  readonly type: NotificationType;
  /** Who receives it. */
  readonly audience: 'shopper' | 'staff';
  /** The languages in which the store has words of its own for it. */
  readonly customizedLocales: readonly string[];
};

export type MetafieldKey = string;

/** `min` and `max` of a `number`, or of the length of a text; `choices` of a `text`, one of which a value then is. A change does not touch values that are there. */
export type MetafieldRules = {
  readonly min: number | null;
  readonly max: number | null;
  readonly choices: readonly string[];
};

/** `min` and `max` of a `number`, or of the length of a text; `choices` of a `text`, one of which a value then is. A change does not touch values that are there. */
export type MetafieldRulesInput = {
  readonly min?: number | null;
  readonly max?: number | null;
  readonly choices?: readonly string[];
};

/** A `number` is a number, a `boolean` true or false, and every other type a string: a `date` as `2026-12-24`, a `color` as `#rrggbb`, an `image` the identifier of a library image, `rich_text` as HTML, sanitized when stored. */
export type MetafieldValue = string | number | boolean;

/** The customer list’s filters (`listCustomers`); none exports every customer. */
export type CustomerExportFilters = {
  readonly q?: string;
  readonly state?: 'guest' | 'registered' | 'disabled';
  readonly marketing?: 'subscribed' | 'not_subscribed';
  readonly tag?: string;
  readonly segmentId?: string;
};

/** The order list’s filters (`listOrders`); none exports every order. */
export type OrderExportFilters = {
  readonly q?: string;
  readonly status?: 'open' | 'archived' | 'cancelled';
  readonly financialStatus?:
    'pending' | 'authorized' | 'paid' | 'partially_refunded' | 'refunded' | 'voided';
  readonly fulfillmentStatus?: 'unfulfilled' | 'partially_fulfilled' | 'fulfilled' | 'not_required';
  readonly tag?: string;
  readonly customerId?: string;
  readonly placedFrom?: string;
  readonly placedBefore?: string;
};

/** The audit log’s filters (`listAuditLog`); none exports all of it. */
export type AuditExportFilters = {
  /** Only what this person did. */
  readonly actorId?: string;
  /** What was acted on: the part of `action` before the dot. */
  readonly area?: string;
  readonly occurredFrom?: string;
  readonly occurredBefore?: string;
};

export type ProductEditChanges = {
  readonly status?: 'draft' | 'active' | 'archived';
  /** `null` clears it. */
  readonly vendor?: string | null;
  /** `null` clears it. */
  readonly productType?: string | null;
  readonly addTags?: readonly string[];
  /** Matched case aside. */
  readonly removeTags?: readonly string[];
  /** Of every variant. */
  readonly price?: PriceChange;
  /** Of every variant: none, or the price it had before this edit, as for the start of a sale. */
  readonly compareAtPrice?: 'clear' | 'previous_price';
};

export type Schema0 =
  string | number | boolean | null | readonly Schema0[] | { readonly [name: string]: Schema0 };

/** Where an item goes, the shape of the theme SDK’s `link` setting: an address (a store path such as `/collections`, or an `http`, `https`, `mailto` or `tel` address), a fixed page (`home`, `search`, `collections`), or a product, collection, page or blog by identifier. Shoppers do not see an item whose resource they cannot see. */
export type MenuLink =
  | {
      readonly type: 'url';
      readonly url: string;
    }
  | {
      readonly type: 'home' | 'search' | 'collections';
    }
  | {
      readonly type: 'product';
      readonly id: string;
    }
  | {
      readonly type: 'collection';
      readonly id: string;
    }
  | {
      readonly type: 'page';
      readonly id: string;
    }
  | {
      readonly type: 'blog';
      readonly id: string;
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

export type PriceChange =
  | {
      readonly kind: 'set';
      readonly price: {
        readonly amount: number;
      };
    }
  | {
      readonly kind: 'by_amount';
      /** In minor units; below zero to lower the price. */
      readonly amount: number;
    }
  | {
      readonly kind: 'by_percentage';
      /** In hundredths of a percent: `-1500` is 15% less. */
      readonly percentageBps: number;
    };

/** What each operation takes and answers. */
export interface Operations {
  /**
   * Get a store.
   * Needs the permission `store:read`.
   */
  readonly getStore: {
    readonly request: { readonly params?: never };
    readonly response: Store;
  };
  /**
   * Get the general settings.
   * Needs the permission `settings:read`.
   */
  readonly getGeneralSettings: {
    readonly request: { readonly params?: never };
    readonly response: GeneralSettings;
  };
  /**
   * Update the general settings.
   * Needs `If-Match` with the version read; 412 with the current settings when they changed since.
   * Needs the permission `settings:write`.
   */
  readonly updateGeneralSettings: {
    readonly request: {
      readonly body: UpdateGeneralSettingsRequest;
      readonly expectedVersion: number;
    };
    readonly response: GeneralSettings;
  };
  /**
   * Get the settings of customer accounts.
   * Needs the permission `settings:read`.
   */
  readonly getCustomerAccountsSettings: {
    readonly request: { readonly params?: never };
    readonly response: CustomerAccountsSettings;
  };
  /**
   * Update the settings of customer accounts.
   * Needs `If-Match` with the version read; 412 with the current settings when they changed since. The settings groups of a store share one version.
   * Needs the permission `settings:write`.
   */
  readonly updateCustomerAccountsSettings: {
    readonly request: {
      readonly body: UpdateCustomerAccountsSettingsRequest;
      readonly expectedVersion: number;
    };
    readonly response: CustomerAccountsSettings;
  };
  /**
   * Get the checkout settings.
   * Needs the permission `settings:read`.
   */
  readonly getCheckoutSettings: {
    readonly request: { readonly params?: never };
    readonly response: CheckoutSettings;
  };
  /**
   * Update the checkout settings.
   * Needs `If-Match` with the version read; 412 with the current settings when they changed since. The settings groups of a store share one version.
   * Needs the permission `settings:write`.
   */
  readonly updateCheckoutSettings: {
    readonly request: {
      readonly body: UpdateCheckoutSettingsRequest;
      readonly expectedVersion: number;
    };
    readonly response: CheckoutSettings;
  };
  /**
   * Get the preferences of the online store.
   * Needs the permission `settings:read`.
   */
  readonly getStorefrontSettings: {
    readonly request: { readonly params?: never };
    readonly response: StorefrontSettings;
  };
  /**
   * Update the preferences of the online store.
   * Needs `If-Match` with the version read; 412 with the current settings when they changed since. The settings groups of a store share one version. Turning the password on needs one, now or from before. Another password locks out everybody who had the old one.
   * Needs the permission `settings:write`.
   */
  readonly updateStorefrontSettings: {
    readonly request: {
      readonly body: UpdateStorefrontSettingsRequest;
      readonly expectedVersion: number;
    };
    readonly response: StorefrontSettings;
  };
  /**
   * Get the settings of notifications.
   * Needs the permission `settings:read`.
   */
  readonly getNotificationSettings: {
    readonly request: { readonly params?: never };
    readonly response: NotificationSettings;
  };
  /**
   * Update the settings of notifications.
   * Needs `If-Match` with the version read; 412 with the current settings when they changed since. The settings groups of a store share one version.
   * Needs the permission `settings:write`.
   */
  readonly updateNotificationSettings: {
    readonly request: {
      readonly body: UpdateNotificationSettingsRequest;
      readonly expectedVersion: number;
    };
    readonly response: NotificationSettings;
  };
  /**
   * Get the tax settings.
   * Needs the permission `settings:read`.
   */
  readonly getTaxSettings: {
    readonly request: { readonly params?: never };
    readonly response: TaxSettings;
  };
  /**
   * Update the tax settings.
   * Needs `If-Match` with the version read; 412 with the current settings when they changed since. The settings groups of a store share one version.
   * Needs the permission `settings:write`.
   */
  readonly updateTaxSettings: {
    readonly request: {
      readonly body: UpdateTaxSettingsRequest;
      readonly expectedVersion: number;
    };
    readonly response: TaxSettings;
  };
  /**
   * Request an upload slot.
   * Creates a `pending` media record and a pre-signed URL, valid for 15 minutes, that accepts exactly the declared type and size. Upload the file there, then call `completeMediaUpload`.
   * Needs the permission `media:write`.
   */
  readonly createMediaUpload: {
    readonly request: {
      readonly body: CreateMediaUploadRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: MediaUpload;
  };
  /**
   * Confirm an upload.
   * Hands the uploaded file to inspection: `pending` media becomes `processing`, then `ready` or `failed`; read it again to see which. Media in any other state is returned unchanged.
   * Needs the permission `media:write`.
   */
  readonly completeMediaUpload: {
    readonly request: {
      readonly params: {
        readonly mediaId: string;
      };
      readonly idempotencyKey?: string;
    };
    readonly response: Media;
  };
  /**
   * List the media library.
   * Needs the permission `media:read`.
   */
  readonly listMedia: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** `field` sorts ascending, `-field` descending. Default: `-createdAt`. */
        readonly sort?: 'createdAt' | '-createdAt' | 'filename' | '-filename';
        /** Part of the file name or alternative text. */
        readonly q?: string;
        readonly status?: 'pending' | 'processing' | 'ready' | 'failed';
      };
    };
    readonly response: MediaList;
  };
  /**
   * Get a media file.
   * Needs the permission `media:read`.
   */
  readonly getMedia: {
    readonly request: {
      readonly params: {
        readonly mediaId: string;
      };
    };
    readonly response: Media;
  };
  /**
   * Describe a media file.
   * Changes the alternative text and the focal point. Needs `If-Match`.
   * Needs the permission `media:write`.
   */
  readonly updateMedia: {
    readonly request: {
      readonly params: {
        readonly mediaId: string;
      };
      readonly body: UpdateMediaRequest;
      readonly expectedVersion: number;
    };
    readonly response: Media;
  };
  /**
   * Delete a media file.
   * Needs `If-Match`. Media in use (by products, collections, themes…) is deleted only with `confirm=true`; otherwise 409 with `meta.reason` `in_use` and `meta.uses`, the number of places that show it. The file is removed from storage within a day.
   * Needs the permission `media:write`.
   */
  readonly deleteMedia: {
    readonly request: {
      readonly params: {
        readonly mediaId: string;
      };
      readonly query?: {
        /** `true` deletes the media even where it is in use. */
        readonly confirm?: string;
      };
      readonly expectedVersion: number;
    };
    readonly response: undefined;
  };
  /**
   * List products.
   * Filters combine: a product is listed when it matches every one given.
   * Needs the permission `products:read`.
   */
  readonly listProducts: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** `field` sorts ascending, `-field` descending. Default: `-updatedAt`. */
        readonly sort?:
          'updatedAt' | '-updatedAt' | 'createdAt' | '-createdAt' | 'title' | '-title';
        /** Part of the title, or of a variant’s SKU. */
        readonly q?: string;
        readonly status?: 'draft' | 'active' | 'archived';
        /** Exactly this vendor, case aside. */
        readonly vendor?: string;
        /** Exactly this product type, case aside. */
        readonly productType?: string;
        /** Products with this tag. */
        readonly tag?: string;
        /** Products of this collection. */
        readonly collectionId?: string;
        /** `in_stock`: some tracked variant has stock available over all locations; `out_of_stock`: it has tracked variants and none has. Untracked variants count for neither. */
        readonly stock?: 'in_stock' | 'out_of_stock';
        /** Comma-separated identifiers, at most 100: only these. */
        readonly ids?: string;
        /** Comma-separated, from: `variants`, `media`. */
        readonly expand?: string;
      };
    };
    readonly response: ProductList;
  };
  /**
   * Create a product.
   * Without options the product has one default variant. A taken `handle` answers 409; the store’s product limit, 403 `plan_limit_exceeded`.
   * Needs the permission `products:write`.
   */
  readonly createProduct: {
    readonly request: {
      readonly body: CreateProductRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: Product;
  };
  /**
   * Get a product.
   * Needs the permission `products:read`.
   */
  readonly getProduct: {
    readonly request: {
      readonly params: {
        readonly productId: string;
      };
    };
    readonly response: Product;
  };
  /**
   * Change a product.
   * Changes its fields, status, options, variants and media. Needs `If-Match`. A taken `handle` answers 409.
   * Needs the permission `products:write`.
   */
  readonly updateProduct: {
    readonly request: {
      readonly params: {
        readonly productId: string;
      };
      readonly body: UpdateProductRequest;
      readonly expectedVersion: number;
    };
    readonly response: Product;
  };
  /**
   * Delete a product.
   * Needs `If-Match`. The product leaves the catalog and its handle is free again; orders keep referring to it. To take it off sale but keep it, archive it instead.
   * Needs the permission `products:delete`.
   */
  readonly deleteProduct: {
    readonly request: {
      readonly params: {
        readonly productId: string;
      };
      readonly expectedVersion: number;
    };
    readonly response: undefined;
  };
  /**
   * Duplicate a product.
   * Copies the product with its options, variants and media into a new product, a draft unless `status` says otherwise. SKUs and barcodes are not copied: they name one item each.
   * Needs the permission `products:write`.
   */
  readonly duplicateProduct: {
    readonly request: {
      readonly params: {
        readonly productId: string;
      };
      readonly body: DuplicateProductRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: Product;
  };
  /**
   * List locations.
   * The default location first, then the others by creation.
   * Needs the permission `inventory:read`.
   */
  readonly listLocations: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
      };
    };
    readonly response: LocationList;
  };
  /**
   * List stock levels.
   * The levels of the store’s variants at one location, in variant order. Filters combine.
   * Needs the permission `inventory:read`.
   */
  readonly listInventoryLevels: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** The default location when omitted. */
        readonly locationId?: string;
        /** The variants of this product. */
        readonly productId?: string;
        /** This variant only. */
        readonly variantId?: string;
      };
    };
    readonly response: InventoryLevelList;
  };
  /**
   * Adjust stock.
   * Adds to or sets what is on hand for up to 100 variants at one location, all or none, each change recorded in the history with the reason. A variant that stops selling at zero (`deny`) cannot go below what is committed and reserved: 409 `insufficient_stock`, with the `variantId` and what is `available`. Variants that are not tracked, not found or listed twice answer 422 on their field.
   * Needs the permission `inventory:write`.
   */
  readonly adjustInventory: {
    readonly request: {
      readonly body: AdjustInventoryRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: InventoryAdjustment;
  };
  /**
   * List stock history.
   * Every change to stock, newest first. Filters combine.
   * Needs the permission `inventory:read`.
   */
  readonly listInventoryMovements: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        readonly locationId?: string;
        /** The variants of this product. */
        readonly productId?: string;
        readonly variantId?: string;
      };
    };
    readonly response: InventoryMovementList;
  };
  /**
   * List collections.
   * Needs the permission `collections:read`.
   */
  readonly listCollections: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** `field` sorts ascending, `-field` descending. Default: `-updatedAt`. */
        readonly sort?:
          'updatedAt' | '-updatedAt' | 'createdAt' | '-createdAt' | 'title' | '-title';
        /** Part of the title. */
        readonly q?: string;
        readonly kind?: 'manual' | 'automated';
        /** Comma-separated identifiers, at most 100: only these. */
        readonly ids?: string;
      };
    };
    readonly response: CollectionList;
  };
  /**
   * Create a collection.
   * A manual collection starts empty; an automated one is filled by the worker from its rules. A taken `handle` answers 409.
   * Needs the permission `collections:write`.
   */
  readonly createCollection: {
    readonly request: {
      readonly body: CreateCollectionRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: Collection;
  };
  /**
   * Get a collection.
   * Needs the permission `collections:read`.
   */
  readonly getCollection: {
    readonly request: {
      readonly params: {
        readonly collectionId: string;
      };
    };
    readonly response: Collection;
  };
  /**
   * Change a collection.
   * Needs `If-Match`. A taken `handle` answers 409.
   * Needs the permission `collections:write`.
   */
  readonly updateCollection: {
    readonly request: {
      readonly params: {
        readonly collectionId: string;
      };
      readonly body: UpdateCollectionRequest;
      readonly expectedVersion: number;
    };
    readonly response: Collection;
  };
  /**
   * Delete a collection.
   * Needs `If-Match`. Its products stay in the catalog.
   * Needs the permission `collections:delete`.
   */
  readonly deleteCollection: {
    readonly request: {
      readonly params: {
        readonly collectionId: string;
      };
      readonly expectedVersion: number;
    };
    readonly response: undefined;
  };
  /**
   * List a collection’s products.
   * In the collection’s sort order.
   * Needs the permission `collections:read`.
   */
  readonly listCollectionProducts: {
    readonly request: {
      readonly params: {
        readonly collectionId: string;
      };
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
      };
    };
    readonly response: CollectionProductList;
  };
  /**
   * Set a manual collection’s products.
   * Adds, removes and reorders in one change: the list replaces the products, in its order. Needs the collection’s `If-Match`. An automated collection answers 409: its rules choose.
   * Needs the permission `collections:write`.
   */
  readonly setCollectionProducts: {
    readonly request: {
      readonly params: {
        readonly collectionId: string;
      };
      readonly body: SetCollectionProductsRequest;
      readonly expectedVersion: number;
    };
    readonly response: Collection;
  };
  /**
   * Count the products rules match.
   * How many products, not deleted, the rules match now: the live count of the rule builder. Nothing is saved; a saved automated collection is matched the same way by the worker.
   * Needs the permission `collections:read`.
   */
  readonly previewCollectionRules: {
    readonly request: {
      readonly query: {
        /** The rules as a JSON array of `CollectionRule`, at most 60. */
        readonly rules: string;
        readonly rulesMatch?: 'all' | 'any';
      };
    };
    readonly response: CollectionRuleMatches;
  };
  /**
   * List imports and exports.
   * Newest first: the jobs of the last 7 days whose kind the caller may see (inventory jobs need `inventory:read`, customer imports `customers:write`, exports `customers:export`).
   * Needs the permission `products:read`.
   */
  readonly listBulkJobs: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
      };
    };
    readonly response: BulkJobList;
  };
  /**
   * Start an import or export.
   * An export or an edit is queued at once (`queued`). An import waits for its file (`awaiting_file`): upload it to `upload`, then call `startBulkJob`. Besides `products:read`, the kind needs `products:write` (product import and product edit), `inventory:write` (inventory import), `inventory:read` (inventory export), `customers:write` (customer import) or `customers:export` (customer export), `orders:read` (order export) or `audit:read` (audit log export). An export of the whole store (`store_export`) needs all of the reading ones, `customers:export` included. Without them the answer is `403`.
   * Needs the permission `products:read`.
   */
  readonly createBulkJob: {
    readonly request: {
      readonly body: CreateBulkJobRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: CreatedBulkJob;
  };
  /**
   * Get an import or export.
   * Its progress, and links to its files, each valid 15 minutes.
   * Needs the permission `products:read`.
   */
  readonly getBulkJob: {
    readonly request: {
      readonly params: {
        readonly jobId: string;
      };
    };
    readonly response: BulkJob;
  };
  /**
   * Start an import whose file is uploaded.
   * Queues an import in `awaiting_file`; answers `409` in any other status. A missing file fails the job (`file_missing`) once the worker looks for it.
   * Needs the permission `products:read`.
   */
  readonly startBulkJob: {
    readonly request: {
      readonly params: {
        readonly jobId: string;
      };
      readonly idempotencyKey?: string;
    };
    readonly response: BulkJob;
  };
  /**
   * Cancel an import or export.
   * A job that has not started ends `cancelled` at once; a running one stops after the product it is writing, keeping what it already wrote. A finished job answers `409`.
   * Needs the permission `products:read`.
   */
  readonly cancelBulkJob: {
    readonly request: {
      readonly params: {
        readonly jobId: string;
      };
      readonly idempotencyKey?: string;
    };
    readonly response: BulkJob;
  };
  /**
   * List the theme catalog.
   * The themes the store can install, with the current version of each major.
   * Needs the permission `themes:read`.
   */
  readonly getThemeCatalog: {
    readonly request: {
      readonly query?: {
        /** BCP 47 language of the descriptions; the theme’s own where it lacks it. */
        readonly locale?: string;
      };
    };
    readonly response: ThemeCatalog;
  };
  /**
   * List the store’s themes.
   * The library of theme instances, oldest first. Working copies are not listed.
   * Needs the permission `themes:read`.
   */
  readonly listThemes: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
      };
    };
    readonly response: ThemeInstanceList;
  };
  /**
   * Install a theme.
   * Adds a theme of the catalog to the library as a draft, with its default templates. Beyond the plan’s number of themes, 403 `plan_limit_exceeded`.
   * Needs the permission `themes:write`.
   */
  readonly installTheme: {
    readonly request: {
      readonly body: InstallThemeRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: ThemeInstance;
  };
  /**
   * Get a theme.
   * Needs the permission `themes:read`.
   */
  readonly getTheme: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
    };
    readonly response: ThemeInstance;
  };
  /**
   * Rename a theme.
   * Needs `If-Match`.
   * Needs the permission `themes:write`.
   */
  readonly updateTheme: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
      readonly body: UpdateThemeInstanceRequest;
      readonly expectedVersion: number;
    };
    readonly response: ThemeInstance;
  };
  /**
   * Delete a theme.
   * Needs `If-Match`. Removes a draft with its templates and history. The published theme cannot be deleted: 409.
   * Needs the permission `themes:write`.
   */
  readonly deleteTheme: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
      readonly expectedVersion: number;
    };
    readonly response: undefined;
  };
  /**
   * Get a theme’s settings.
   * For the published instance, this is its working copy when it has one: changes to it are kept there, created on the first change, until it is published.
   * Needs the permission `themes:read`.
   */
  readonly getThemeSettings: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
    };
    readonly response: ThemeSettings;
  };
  /**
   * Replace a theme’s settings.
   * Needs `If-Match`. Every value is checked against the theme’s schema: 422 with each problem’s path. For the published instance, this is its working copy when it has one: changes to it are kept there, created on the first change, until it is published.
   * Needs the permission `themes:write`.
   */
  readonly updateThemeSettings: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
      readonly body: UpdateThemeSettingsRequest;
      readonly expectedVersion: number;
    };
    readonly response: ThemeSettings;
  };
  /**
   * Change a theme’s settings.
   * Applies a JSON Patch to `settings`. Needs `If-Match`: the version the patch was made for. The outcome is checked as a whole and problems are named by their path in it; an operation that cannot be applied is 422 at `patch[n]`, with the code `cannot_apply` or `test_failed`. For the published instance, this is its working copy when it has one: changes to it are kept there, created on the first change, until it is published.
   * Needs the permission `themes:write`.
   */
  readonly patchThemeSettings: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
      readonly body: PatchThemeSettingsRequest;
      readonly expectedVersion: number;
    };
    readonly response: ThemeSettings;
  };
  /**
   * Get a theme’s manifest.
   * The schemas of the instance’s theme version, and its text in the language asked for, or in the theme’s own language when it has no catalog in that one.
   * Needs the permission `themes:read`.
   */
  readonly getThemeManifest: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
      readonly query?: {
        /** A BCP 47 tag, such as `de` or `pt-BR`; its language is used when needed. */
        readonly locale?: string;
      };
    };
    readonly response: ThemeManifestAnswer;
  };
  /**
   * List a theme’s templates.
   * For the published instance, this is its working copy when it has one: changes to it are kept there, created on the first change, until it is published.
   * Needs the permission `themes:read`.
   */
  readonly listThemeTemplates: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
    };
    readonly response: ThemeTemplateList;
  };
  /**
   * Create an alternate template.
   * Another layout for some products, collections, pages, blogs or articles, which name it as their `templateSuffix`. 409 when the theme has one of that name, or too many. For the published instance, this is its working copy when it has one: changes to it are kept there, created on the first change, until it is published.
   * Needs the permission `themes:write`.
   */
  readonly createThemeTemplate: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
      readonly body: CreateThemeTemplateRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: ThemeTemplate;
  };
  /**
   * Get a template.
   * For the published instance, this is its working copy when it has one: changes to it are kept there, created on the first change, until it is published.
   * Needs the permission `themes:read`.
   */
  readonly getThemeTemplate: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
        /** A template type, an alternate such as `product.gift`, or a section group. */
        readonly key: string;
      };
    };
    readonly response: ThemeTemplate;
  };
  /**
   * Replace a template.
   * Needs `If-Match`. The document is checked against the theme’s manifest and the limits: 422 with each problem’s path, such as `document.sections.hero.settings.height`, and its code. For the published instance, this is its working copy when it has one: changes to it are kept there, created on the first change, until it is published.
   * Needs the permission `themes:write`.
   */
  readonly updateThemeTemplate: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
        /** A template type, an alternate such as `product.gift`, or a section group. */
        readonly key: string;
      };
      readonly body: UpdateThemeTemplateRequest;
      readonly expectedVersion: number;
    };
    readonly response: ThemeTemplate;
  };
  /**
   * Change a template.
   * Applies a JSON Patch to `document`. Needs `If-Match`: the version the patch was made for. The outcome is checked as a whole and problems are named by their path in it; an operation that cannot be applied is 422 at `patch[n]`, with the code `cannot_apply` or `test_failed`. For the published instance, this is its working copy when it has one: changes to it are kept there, created on the first change, until it is published.
   * Needs the permission `themes:write`.
   */
  readonly patchThemeTemplate: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
        /** A template type, an alternate such as `product.gift`, or a section group. */
        readonly key: string;
      };
      readonly body: PatchThemeTemplateRequest;
      readonly expectedVersion: number;
    };
    readonly response: ThemeTemplate;
  };
  /**
   * Delete an alternate template.
   * Needs `If-Match`. What names it is shown with the usual template. The usual ones cannot be deleted: 409. For the published instance, this is its working copy when it has one: changes to it are kept there, created on the first change, until it is published.
   * Needs the permission `themes:write`.
   */
  readonly deleteThemeTemplate: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
        /** A template type, an alternate such as `product.gift`, or a section group. */
        readonly key: string;
      };
      readonly expectedVersion: number;
    };
    readonly response: undefined;
  };
  /**
   * Publish a theme.
   * For a draft: it becomes the published theme, and the one published before becomes a draft. For the published theme: its working copy replaces it, and is removed. In one transaction, with a revision recorded and `theme.published` sent. Nothing to publish answers 409; a template or setting no longer valid against the theme answers 422 with its path.
   * Needs the permission `themes:publish`.
   */
  readonly publishTheme: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
      readonly idempotencyKey?: string;
    };
    readonly response: ThemeInstance;
  };
  /**
   * Get what publishing would change.
   * For the published theme, how its unpublished changes differ from what shoppers see; for a draft, which theme it would replace. With the problems that keep it from being published.
   * Needs the permission `themes:read`.
   */
  readonly getThemeChanges: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
    };
    readonly response: ThemeChanges;
  };
  /**
   * Discard a theme’s unpublished changes.
   * Deletes the working copy: the theme is again as it was last published. Its settings and templates get new versions where they differed, so that an earlier `ETag` of theirs is refused. Without unpublished changes, 409.
   * Needs the permission `themes:write`.
   */
  readonly discardThemeChanges: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
      readonly idempotencyKey?: string;
    };
    readonly response: ThemeInstance;
  };
  /**
   * Duplicate a theme.
   * Adds a draft with the settings and templates of the theme, its unpublished changes included. Beyond the plan’s number of themes, 403 `plan_limit_exceeded`.
   * Needs the permission `themes:write`.
   */
  readonly duplicateTheme: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
      readonly body: DuplicateThemeRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: ThemeInstance;
  };
  /**
   * Update a theme to its newest major version.
   * Adds a draft of the newest major with the settings and templates of the theme, its unpublished changes included, converted for it. The theme itself stays as it is; publish the draft once it looks right. 409 with `meta.reason` `no_theme_update` when there is none, or `theme_update_failed` when the design could not be converted. Beyond the plan’s number of themes, 403 `plan_limit_exceeded`.
   * Needs the permission `themes:write`.
   */
  readonly prepareThemeUpdate: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
      readonly body: PrepareThemeUpdateRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: ThemeInstance;
  };
  /**
   * List a theme’s revisions.
   * Newest first.
   * Needs the permission `themes:read`.
   */
  readonly listThemeRevisions: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
      };
    };
    readonly response: ThemeRevisionList;
  };
  /**
   * Save a version of a theme.
   * Keeps the theme as it is now, its unpublished changes included, under a name, to be restored later. A theme has at most 100 saved versions: 409.
   * Needs the permission `themes:write`.
   */
  readonly createThemeRevision: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
      readonly body: CreateThemeRevisionRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: ThemeRevision;
  };
  /**
   * Restore a revision.
   * Makes the revision the theme’s unpublished state, to review and publish; shoppers see nothing of it before. The unpublished state it replaces is kept as an `autosave` revision.
   * Needs the permission `themes:write`.
   */
  readonly restoreThemeRevision: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
        readonly revisionId: string;
      };
      readonly idempotencyKey?: string;
    };
    readonly response: ThemeInstance;
  };
  /**
   * List a theme’s preview links.
   * Needs the permission `themes:read`.
   */
  readonly listPreviewLinks: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
    };
    readonly response: PreviewLinkList;
  };
  /**
   * Create a preview link.
   * A token with which anyone sees the store in this theme, its unpublished changes included, until it expires or is revoked. A theme has at most 20 valid links: 409.
   * Needs the permission `themes:write`.
   */
  readonly createPreviewLink: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
      };
      readonly body: CreatePreviewLinkRequest;
    };
    readonly response: CreatedPreviewLink;
  };
  /**
   * Revoke a preview link.
   * Whoever has the link sees nothing of the theme from now on.
   * Needs the permission `themes:write`.
   */
  readonly revokePreviewLink: {
    readonly request: {
      readonly params: {
        readonly themeId: string;
        readonly linkId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * Submit a theme for review.
   * From a development store of a partner; elsewhere 403 with `meta.reason` `development_store_required`. The files are checked, and never run: 422 lists what is wrong, each with its file and line. 409 with `meta.reason` `theme_name_taken` when another partner has a theme of this name. One that still waits for its review is replaced.
   * Needs the permission `themes:write`.
   */
  readonly submitTheme: {
    readonly request: {
      readonly body: SubmitThemeRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: ThemeSubmission;
  };
  /**
   * List menus.
   * The store’s menus by title.
   * Needs the permission `content:read`.
   */
  readonly listMenus: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
      };
    };
    readonly response: MenuList;
  };
  /**
   * Create a menu.
   * A taken `handle` answers 409, and so does a store’s 51th menu. Items deeper than three levels, or too many, answer 422 with their path.
   * Needs the permission `content:write`.
   */
  readonly createMenu: {
    readonly request: {
      readonly body: CreateMenuRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: Menu;
  };
  /**
   * Get a menu.
   * Needs the permission `content:read`.
   */
  readonly getMenu: {
    readonly request: {
      readonly params: {
        readonly menuId: string;
      };
    };
    readonly response: Menu;
  };
  /**
   * Replace a menu.
   * Needs `If-Match`. Replaces the title, the handle and every item; items get new identifiers. A taken `handle` answers 409; items deeper than three levels, or too many, 422.
   * Needs the permission `content:write`.
   */
  readonly replaceMenu: {
    readonly request: {
      readonly params: {
        readonly menuId: string;
      };
      readonly body: ReplaceMenuRequest;
      readonly expectedVersion: number;
    };
    readonly response: Menu;
  };
  /**
   * Delete a menu.
   * Needs `If-Match`. A theme setting that names it then shows nothing, or the theme’s own fallback.
   * Needs the permission `content:write`.
   */
  readonly deleteMenu: {
    readonly request: {
      readonly params: {
        readonly menuId: string;
      };
      readonly expectedVersion: number;
    };
    readonly response: undefined;
  };
  /**
   * List the policies.
   * Every type, and whether the store has written it.
   * Needs the permission `content:read`.
   */
  readonly listPolicies: {
    readonly request: { readonly params?: never };
    readonly response: PolicyList;
  };
  /**
   * Get a policy.
   * One that was never saved is answered empty, at version 1.
   * Needs the permission `content:read`.
   */
  readonly getPolicy: {
    readonly request: {
      readonly params: {
        readonly policyType: 'refund' | 'privacy' | 'terms' | 'shipping';
      };
    };
    readonly response: Policy;
  };
  /**
   * Replace a policy.
   * Needs `If-Match`. Without any text the policy is taken down. Shoppers see the change at once.
   * Needs the permission `content:write`.
   */
  readonly replacePolicy: {
    readonly request: {
      readonly params: {
        readonly policyType: 'refund' | 'privacy' | 'terms' | 'shipping';
      };
      readonly body: ReplacePolicyRequest;
      readonly expectedVersion: number;
    };
    readonly response: Policy;
  };
  /**
   * Get a policy’s starter template.
   * Nothing is saved.
   * Needs the permission `content:write`.
   */
  readonly getPolicyTemplate: {
    readonly request: {
      readonly params: {
        readonly policyType: 'refund' | 'privacy' | 'terms' | 'shipping';
      };
    };
    readonly response: PolicyTemplate;
  };
  /**
   * List pages.
   * Needs the permission `content:read`.
   */
  readonly listPages: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** `field` sorts ascending, `-field` descending. Default: `-updatedAt`. */
        readonly sort?: 'updatedAt' | '-updatedAt' | 'title' | '-title';
        /** Part of the title. */
        readonly q?: string;
        /** Comma-separated identifiers, at most 100: only these. */
        readonly ids?: string;
      };
    };
    readonly response: PageList;
  };
  /**
   * Create a page.
   * A taken `handle` answers 409.
   * Needs the permission `content:write`.
   */
  readonly createPage: {
    readonly request: {
      readonly body: CreatePageRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: Page;
  };
  /**
   * Get a page.
   * Needs the permission `content:read`.
   */
  readonly getPage: {
    readonly request: {
      readonly params: {
        readonly pageId: string;
      };
    };
    readonly response: Page;
  };
  /**
   * Change a page.
   * Needs `If-Match`. A taken `handle` answers 409. A new one keeps the old address alive with a redirect.
   * Needs the permission `content:write`.
   */
  readonly updatePage: {
    readonly request: {
      readonly params: {
        readonly pageId: string;
      };
      readonly body: UpdatePageRequest;
      readonly expectedVersion: number;
    };
    readonly response: Page;
  };
  /**
   * Delete a page.
   * Needs `If-Match`.
   * Needs the permission `content:write`.
   */
  readonly deletePage: {
    readonly request: {
      readonly params: {
        readonly pageId: string;
      };
      readonly expectedVersion: number;
    };
    readonly response: undefined;
  };
  /**
   * List blogs.
   * By title; a store has at most 20.
   * Needs the permission `content:read`.
   */
  readonly listBlogs: {
    readonly request: { readonly params?: never };
    readonly response: BlogList;
  };
  /**
   * Create a blog.
   * A taken `handle` answers 409, and so does a store’s 21th blog.
   * Needs the permission `content:write`.
   */
  readonly createBlog: {
    readonly request: {
      readonly body: CreateBlogRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: Blog;
  };
  /**
   * Get a blog.
   * Needs the permission `content:read`.
   */
  readonly getBlog: {
    readonly request: {
      readonly params: {
        readonly blogId: string;
      };
    };
    readonly response: Blog;
  };
  /**
   * Change a blog.
   * Needs `If-Match`. A taken `handle` answers 409. A new one keeps the old address alive with a redirect.
   * Needs the permission `content:write`.
   */
  readonly updateBlog: {
    readonly request: {
      readonly params: {
        readonly blogId: string;
      };
      readonly body: UpdateBlogRequest;
      readonly expectedVersion: number;
    };
    readonly response: Blog;
  };
  /**
   * Delete a blog.
   * Needs `If-Match`. Its articles go with it.
   * Needs the permission `content:write`.
   */
  readonly deleteBlog: {
    readonly request: {
      readonly params: {
        readonly blogId: string;
      };
      readonly expectedVersion: number;
    };
    readonly response: undefined;
  };
  /**
   * List a blog’s articles.
   * The last changed first.
   * Needs the permission `content:read`.
   */
  readonly listArticles: {
    readonly request: {
      readonly params: {
        readonly blogId: string;
      };
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** Part of the title. */
        readonly q?: string;
      };
    };
    readonly response: ArticleList;
  };
  /**
   * Create an article.
   * A `handle` that another article of the blog has answers 409.
   * Needs the permission `content:write`.
   */
  readonly createArticle: {
    readonly request: {
      readonly params: {
        readonly blogId: string;
      };
      readonly body: CreateArticleRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: Article;
  };
  /**
   * Get an article.
   * Needs the permission `content:read`.
   */
  readonly getArticle: {
    readonly request: {
      readonly params: {
        readonly blogId: string;
        readonly articleId: string;
      };
    };
    readonly response: Article;
  };
  /**
   * Change an article.
   * Needs `If-Match`. A taken `handle` answers 409. A new one keeps the old address alive with a redirect.
   * Needs the permission `content:write`.
   */
  readonly updateArticle: {
    readonly request: {
      readonly params: {
        readonly blogId: string;
        readonly articleId: string;
      };
      readonly body: UpdateArticleRequest;
      readonly expectedVersion: number;
    };
    readonly response: Article;
  };
  /**
   * Delete an article.
   * Needs `If-Match`.
   * Needs the permission `content:write`.
   */
  readonly deleteArticle: {
    readonly request: {
      readonly params: {
        readonly blogId: string;
        readonly articleId: string;
      };
      readonly expectedVersion: number;
    };
    readonly response: undefined;
  };
  /**
   * List redirects.
   * By the old address.
   * Needs the permission `content:read`.
   */
  readonly listRedirects: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** Part of either address. */
        readonly q?: string;
      };
    };
    readonly response: RedirectList;
  };
  /**
   * Create a redirect.
   * An old address that has one already answers 409; one that would lead to itself, 422.
   * Needs the permission `content:write`.
   */
  readonly createRedirect: {
    readonly request: {
      readonly body: CreateRedirectRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: Redirect;
  };
  /**
   * Delete a redirect.
   * Needs the permission `content:write`.
   */
  readonly deleteRedirect: {
    readonly request: {
      readonly params: {
        readonly redirectId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * Import redirects.
   * Adds the redirects of a CSV file and replaces those whose old address has one. Rows that cannot be used are left out and named; the others are kept.
   * Needs the permission `content:write`.
   */
  readonly importRedirects: {
    readonly request: {
      readonly body: ImportRedirectsRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: RedirectImport;
  };
  /**
   * Get how much sample data the store has.
   * Needs the permission `products:read`.
   */
  readonly getSampleData: {
    readonly request: { readonly params?: never };
    readonly response: SampleData;
  };
  /**
   * Add sample products and collections.
   * In the store’s language and currency. 409 while the store has some.
   * Needs the permission `products:write`.
   */
  readonly addSampleData: {
    readonly request: {
      readonly idempotencyKey?: string;
    };
    readonly response: SampleData;
  };
  /**
   * Remove the sample products and collections.
   * Those that are left, changed or not, and nothing else.
   * Needs the permission `products:delete`.
   */
  readonly removeSampleData: {
    readonly request: { readonly params?: never };
    readonly response: undefined;
  };
  /**
   * Check whether the store is ready to launch.
   * Needs the permission `store:read`.
   */
  readonly getLaunchReadiness: {
    readonly request: { readonly params?: never };
    readonly response: LaunchReadiness;
  };
  /**
   * Get whether the store takes real payments.
   * For anyone in the store, who may not see its payment methods.
   * Needs the permission `store:read`.
   */
  readonly getPaymentMode: {
    readonly request: { readonly params?: never };
    readonly response: PaymentModeAnswer;
  };
  /**
   * Get how much of its plan the store uses.
   * Needs the permission `store:read`.
   */
  readonly getUsage: {
    readonly request: { readonly params?: never };
    readonly response: StoreUsage;
  };
  /**
   * List the audit log.
   * What was done in the store and in its organization, newest first. `createBulkJob` with `audit_export` gives the same entries as a file.
   * Needs the permission `audit:read`.
   */
  readonly listAuditLog: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** Only what this person did. */
        readonly actorId?: string;
        /** What was acted on: the part of `action` before the dot. */
        readonly area?: string;
        readonly occurredFrom?: string;
        readonly occurredBefore?: string;
      };
    };
    readonly response: AuditLogEntryList;
  };
  /**
   * List publishable keys.
   * Needs the permission `settings:read`.
   */
  readonly listPublishableKeys: {
    readonly request: { readonly params?: never };
    readonly response: PublishableKeyList;
  };
  /**
   * Create a publishable key.
   * A store has at most 20; one more answers 409.
   * Needs the permission `settings:write`.
   */
  readonly createPublishableKey: {
    readonly request: {
      readonly body: CreatePublishableKeyRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: PublishableKey;
  };
  /**
   * Delete a publishable key.
   * Storefronts that use it are refused from then on.
   * Needs the permission `settings:write`.
   */
  readonly deletePublishableKey: {
    readonly request: {
      readonly params: {
        readonly publishableKeyId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * List customers.
   * Needs the permission `customers:read`.
   */
  readonly listCustomers: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** `field` sorts ascending, `-field` descending. Default: `-createdAt`. */
        readonly sort?: 'createdAt' | '-createdAt' | 'updatedAt' | '-updatedAt';
        /** Part of the name, email or phone; a phone however its digits are spaced. */
        readonly q?: string;
        readonly state?: 'guest' | 'registered' | 'disabled';
        /** `subscribed`: those who agreed to marketing emails. */
        readonly marketing?: 'subscribed' | 'not_subscribed';
        readonly tag?: string;
        /** Only the customers of the segment; 422 for one the store does not have. */
        readonly segmentId?: string;
      };
    };
    readonly response: {
      readonly data: readonly CustomerSummary[];
      readonly page: PageInfo;
    };
  };
  /**
   * Create a customer.
   * A guest until the first sign-in. 409 when the store has a customer of this email.
   * Needs the permission `customers:write`.
   */
  readonly createCustomer: {
    readonly request: {
      readonly body: CreateCustomerBody;
      readonly idempotencyKey?: string;
    };
    readonly response: Customer;
  };
  /**
   * Get a customer.
   * Needs the permission `customers:read`.
   */
  readonly getCustomer: {
    readonly request: {
      readonly params: {
        readonly customerId: string;
      };
    };
    readonly response: Customer;
  };
  /**
   * Change a customer.
   * Omitted fields stay as they are. A changed email or `disabled: true` signs the customer out everywhere.
   * Needs the permission `customers:write`.
   */
  readonly updateCustomer: {
    readonly request: {
      readonly params: {
        readonly customerId: string;
      };
      readonly body: UpdateCustomerBody;
      readonly expectedVersion: number;
    };
    readonly response: Customer;
  };
  /**
   * Add an address to a customer.
   * Needs the permission `customers:write`.
   */
  readonly createCustomerAddress: {
    readonly request: {
      readonly params: {
        readonly customerId: string;
      };
      readonly body: CustomerAddressInput;
      readonly idempotencyKey?: string;
    };
    readonly response: CustomerAddress;
  };
  /**
   * Change a customer’s address.
   * Needs the permission `customers:write`.
   */
  readonly updateCustomerAddress: {
    readonly request: {
      readonly params: {
        readonly customerId: string;
        readonly addressId: string;
      };
      readonly body: UpdateCustomerAddressBody;
    };
    readonly response: CustomerAddress;
  };
  /**
   * Delete a customer’s address.
   * The oldest address left becomes the default when the default goes.
   * Needs the permission `customers:write`.
   */
  readonly deleteCustomerAddress: {
    readonly request: {
      readonly params: {
        readonly customerId: string;
        readonly addressId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * List a customer’s timeline.
   * The newest first. It begins in Phase 6: what was before is not in it.
   * Needs the permission `customers:read`.
   */
  readonly listCustomerEvents: {
    readonly request: {
      readonly params: {
        readonly customerId: string;
      };
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
      };
    };
    readonly response: {
      readonly data: readonly CustomerEvent[];
      readonly page: PageInfo;
    };
  };
  /**
   * Add a note to a customer’s timeline.
   * For staff only; the customer never sees it. A note is never changed or deleted.
   * Needs the permission `customers:write`.
   */
  readonly createCustomerComment: {
    readonly request: {
      readonly params: {
        readonly customerId: string;
      };
      readonly body: CreateCustomerCommentBody;
      readonly idempotencyKey?: string;
    };
    readonly response: CustomerEvent;
  };
  /**
   * Export everything a store holds about a customer.
   * For a customer who asks for a copy of their data. Also covers orders placed with their email before they had an account.
   * Needs the permission `customers:export`.
   */
  readonly exportCustomerData: {
    readonly request: {
      readonly params: {
        readonly customerId: string;
      };
      readonly idempotencyKey?: string;
    };
    readonly response: CustomerDataCopy;
  };
  /**
   * List customer segments.
   * Needs the permission `customers:read`.
   */
  readonly listSegments: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** `field` sorts ascending, `-field` descending. Default: `name`. */
        readonly sort?: 'name' | '-name' | 'createdAt' | '-createdAt';
        /** Part of the name. */
        readonly q?: string;
      };
    };
    readonly response: {
      readonly data: readonly Segment[];
      readonly page: PageInfo;
    };
  };
  /**
   * Create a customer segment.
   * 409 when the store has a segment of this name. At most 200.
   * Needs the permission `customers:write`.
   */
  readonly createSegment: {
    readonly request: {
      readonly body: CreateSegmentBody;
      readonly idempotencyKey?: string;
    };
    readonly response: Segment;
  };
  /**
   * Count the customers conditions match.
   * The live count of the segment editor. Nothing is saved.
   * Needs the permission `customers:read`.
   */
  readonly countSegmentMatches: {
    readonly request: {
      readonly query: {
        /** A JSON array of `SegmentCondition`. */
        readonly conditions: string;
        /** Whether every condition holds, or one. */
        readonly match?: 'all' | 'any';
      };
    };
    readonly response: SegmentMatches;
  };
  /**
   * Get a customer segment.
   * Who is in it: `listCustomers` with `segmentId`.
   * Needs the permission `customers:read`.
   */
  readonly getSegment: {
    readonly request: {
      readonly params: {
        readonly segmentId: string;
      };
    };
    readonly response: Segment;
  };
  /**
   * Change a customer segment.
   * Omitted fields stay as they are. The count is made again.
   * Needs the permission `customers:write`.
   */
  readonly updateSegment: {
    readonly request: {
      readonly params: {
        readonly segmentId: string;
      };
      readonly body: UpdateSegmentBody;
      readonly expectedVersion: number;
    };
    readonly response: Segment;
  };
  /**
   * Delete a customer segment.
   * The customers stay. 409 while a discount is limited to the segment.
   * Needs the permission `customers:write`.
   */
  readonly deleteSegment: {
    readonly request: {
      readonly params: {
        readonly segmentId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * List the shipping zones with their rates.
   * Needs the permission `settings:read`.
   */
  readonly listShippingZones: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
      };
    };
    readonly response: {
      readonly data: readonly ShippingZone[];
      readonly page: PageInfo;
    };
  };
  /**
   * Create a shipping zone.
   * 409 when a country is in another zone already, or the store has 50 zones.
   * Needs the permission `settings:write`.
   */
  readonly createShippingZone: {
    readonly request: {
      readonly body: CreateShippingZoneBody;
      readonly idempotencyKey?: string;
    };
    readonly response: ShippingZone;
  };
  /**
   * Get a shipping zone with its rates.
   * Needs the permission `settings:read`.
   */
  readonly getShippingZone: {
    readonly request: {
      readonly params: {
        readonly shippingZoneId: string;
      };
    };
    readonly response: ShippingZone;
  };
  /**
   * Update a shipping zone.
   * `countries` replaces them all. 409 when one is in another zone already.
   * Needs the permission `settings:write`.
   */
  readonly updateShippingZone: {
    readonly request: {
      readonly params: {
        readonly shippingZoneId: string;
      };
      readonly body: UpdateShippingZoneBody;
    };
    readonly response: ShippingZone;
  };
  /**
   * Delete a shipping zone with its rates.
   * Needs the permission `settings:write`.
   */
  readonly deleteShippingZone: {
    readonly request: {
      readonly params: {
        readonly shippingZoneId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * List the rates of a zone, the cheapest first.
   * All of them: a zone has at most 50.
   * Needs the permission `settings:read`.
   */
  readonly listShippingRates: {
    readonly request: {
      readonly params: {
        readonly shippingZoneId: string;
      };
    };
    readonly response: {
      readonly data: readonly ShippingRate[];
    };
  };
  /**
   * Add a rate to a zone.
   * Needs the permission `settings:write`.
   */
  readonly createShippingRate: {
    readonly request: {
      readonly params: {
        readonly shippingZoneId: string;
      };
      readonly body: CreateShippingRateBody;
      readonly idempotencyKey?: string;
    };
    readonly response: ShippingRate;
  };
  /**
   * Update a shipping rate.
   * Needs the permission `settings:write`.
   */
  readonly updateShippingRate: {
    readonly request: {
      readonly params: {
        readonly shippingRateId: string;
      };
      readonly body: UpdateShippingRateBody;
    };
    readonly response: ShippingRate;
  };
  /**
   * Delete a shipping rate.
   * Needs the permission `settings:write`.
   */
  readonly deleteShippingRate: {
    readonly request: {
      readonly params: {
        readonly shippingRateId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * List the places of pickup and the areas of local delivery.
   * All of them: a store has at most 50.
   * Needs the permission `settings:read`.
   */
  readonly listDeliveryOptions: {
    readonly request: { readonly params?: never };
    readonly response: {
      readonly data: readonly DeliveryOption[];
    };
  };
  /**
   * Offer pickup or local delivery.
   * Needs the permission `settings:write`.
   */
  readonly createDeliveryOption: {
    readonly request: {
      readonly body: CreateDeliveryOptionBody;
      readonly idempotencyKey?: string;
    };
    readonly response: DeliveryOption;
  };
  /**
   * Change a place of pickup or an area of local delivery.
   * Needs the permission `settings:write`.
   */
  readonly updateDeliveryOption: {
    readonly request: {
      readonly params: {
        readonly deliveryOptionId: string;
      };
      readonly body: UpdateDeliveryOptionBody;
    };
    readonly response: DeliveryOption;
  };
  /**
   * Delete a place of pickup or an area of local delivery.
   * Needs the permission `settings:write`.
   */
  readonly deleteDeliveryOption: {
    readonly request: {
      readonly params: {
        readonly deliveryOptionId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * List the tax rates by country, region and name.
   * Needs the permission `settings:read`.
   */
  readonly listTaxRates: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
      };
    };
    readonly response: {
      readonly data: readonly TaxRate[];
      readonly page: PageInfo;
    };
  };
  /**
   * Add a tax rate.
   * 409 when the country and region have a rate of this name, or the store has 500 rates.
   * Needs the permission `settings:write`.
   */
  readonly createTaxRate: {
    readonly request: {
      readonly body: CreateTaxRateBody;
      readonly idempotencyKey?: string;
    };
    readonly response: TaxRate;
  };
  /**
   * Update a tax rate.
   * Needs the permission `settings:write`.
   */
  readonly updateTaxRate: {
    readonly request: {
      readonly params: {
        readonly taxRateId: string;
      };
      readonly body: UpdateTaxRateBody;
    };
    readonly response: TaxRate;
  };
  /**
   * Delete a tax rate.
   * Needs the permission `settings:write`.
   */
  readonly deleteTaxRate: {
    readonly request: {
      readonly params: {
        readonly taxRateId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * List discounts.
   * Needs the permission `discounts:read`.
   */
  readonly listDiscounts: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** `field` sorts ascending, `-field` descending. Default: `-createdAt`. */
        readonly sort?: 'createdAt' | '-createdAt' | 'updatedAt' | '-updatedAt';
        /** Part of the code or title. */
        readonly q?: string;
        readonly state?: 'active' | 'scheduled' | 'expired' | 'disabled';
        /** Only those, or only codes. */
        readonly automatic?: string;
      };
    };
    readonly response: {
      readonly data: readonly Discount[];
      readonly page: PageInfo;
    };
  };
  /**
   * Create a discount.
   * 409 when the store has a discount with this code, or as many automatic discounts turned on as it may have.
   * Needs the permission `discounts:write`.
   */
  readonly createDiscount: {
    readonly request: {
      readonly body: CreateDiscountBody;
      readonly idempotencyKey?: string;
    };
    readonly response: Discount;
  };
  /**
   * Get a discount.
   * Needs the permission `discounts:read`.
   */
  readonly getDiscount: {
    readonly request: {
      readonly params: {
        readonly discountId: string;
      };
    };
    readonly response: Discount;
  };
  /**
   * Change a discount.
   * Omitted fields stay as they are. A limit below what is already used stops further uses and takes none back. Orders keep the discount they were placed with.
   * Needs the permission `discounts:write`.
   */
  readonly updateDiscount: {
    readonly request: {
      readonly params: {
        readonly discountId: string;
      };
      readonly body: UpdateDiscountBody;
      readonly expectedVersion: number;
    };
    readonly response: Discount;
  };
  /**
   * Delete a discount.
   * Needs `If-Match`. 409 when it has been used: turn it off instead, so that its uses stay known.
   * Needs the permission `discounts:write`.
   */
  readonly deleteDiscount: {
    readonly request: {
      readonly params: {
        readonly discountId: string;
      };
      readonly expectedVersion: number;
    };
    readonly response: undefined;
  };
  /**
   * Generate unique discount codes.
   * Of a discount with `uniqueCodes`. Each code is random and works for one order. 409 for another discount, and beyond 100000 codes of one discount.
   * Needs the permission `discounts:write`.
   */
  readonly createDiscountCodes: {
    readonly request: {
      readonly params: {
        readonly discountId: string;
      };
      readonly body: CreateDiscountCodesRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: DiscountCodeBatch;
  };
  /**
   * List the batches of unique codes of a discount.
   * Newest first; all of them.
   * Needs the permission `discounts:read`.
   */
  readonly listDiscountCodeBatches: {
    readonly request: {
      readonly params: {
        readonly discountId: string;
      };
    };
    readonly response: {
      readonly data: readonly DiscountCodeBatch[];
    };
  };
  /**
   * Get every code of a batch.
   * Not paged: a batch has a limit.
   * Needs the permission `discounts:read`.
   */
  readonly listDiscountCodes: {
    readonly request: {
      readonly params: {
        readonly discountId: string;
        readonly batchId: string;
      };
    };
    readonly response: {
      readonly data: readonly {
        readonly code: string;
        /** By an order, or by a cart being paid for. */
        readonly used: boolean;
      }[];
    };
  };
  /**
   * Withdraw the unused codes of a batch.
   * They stop working for good. Codes that were used stay for their orders.
   * Needs the permission `discounts:write`.
   */
  readonly withdrawDiscountCodes: {
    readonly request: {
      readonly params: {
        readonly discountId: string;
        readonly batchId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * Report the use of discounts.
   * Of the orders placed in a period of whole days in the store’s time zone, those cancelled and test orders left out; the 500 discounts with the most revenue.
   * Needs the permission `discounts:read`.
   */
  readonly getDiscountReport: {
    readonly request: {
      readonly query: {
        /** The first day. */
        readonly from: string;
        /** The last day, included; at most 366 days after the first. */
        readonly to: string;
      };
    };
    readonly response: DiscountReport;
  };
  /**
   * List the saved views of a list.
   * By name. Needs the permission to read what the list shows, too.
   * Needs the permission `store:read`.
   */
  readonly listSavedViews: {
    readonly request: {
      readonly query: {
        readonly list: 'products' | 'orders' | 'customers';
      };
    };
    readonly response: SavedViewList;
  };
  /**
   * Save a view of a list.
   * Everybody who may see the list sees it. 409 for a name the list has, case aside, and beyond 30 views.
   * Needs the permission `store:read`.
   */
  readonly createSavedView: {
    readonly request: {
      readonly body: CreateSavedViewRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: SavedView;
  };
  /**
   * Delete a saved view.
   * By the person who saved it, or with `store:manage`; 403 for others.
   * Needs the permission `store:read`.
   */
  readonly deleteSavedView: {
    readonly request: {
      readonly params: {
        readonly savedViewId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * List the saved sections.
   * All of them, by name.
   * Needs the permission `themes:read`.
   */
  readonly listSavedSections: {
    readonly request: { readonly params?: never };
    readonly response: SavedSectionList;
  };
  /**
   * Save sections to use again.
   * One section, or several that belong together. 409 for a name that is taken, case aside, and beyond 100.
   * Needs the permission `themes:write`.
   */
  readonly createSavedSection: {
    readonly request: {
      readonly body: CreateSavedSectionRequest;
      readonly idempotencyKey?: string;
    };
    readonly response: SavedSection;
  };
  /**
   * Rename a saved section.
   * 409 for a name that is taken, case aside.
   * Needs the permission `themes:write`.
   */
  readonly renameSavedSection: {
    readonly request: {
      readonly params: {
        readonly savedSectionId: string;
      };
      readonly body: RenameSavedSectionRequest;
    };
    readonly response: SavedSection;
  };
  /**
   * Delete a saved section.
   * Pages it was put into keep their copies.
   * Needs the permission `themes:write`.
   */
  readonly deleteSavedSection: {
    readonly request: {
      readonly params: {
        readonly savedSectionId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * List orders.
   * `q` finds a part of the number, the email or the name on the addresses.
   * Needs the permission `orders:read`.
   */
  readonly listOrders: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** `field` sorts ascending, `-field` descending. Default: `-placedAt`. */
        readonly sort?: 'placedAt' | '-placedAt';
        /** Free-text search. */
        readonly q?: string;
        readonly status?: 'open' | 'archived' | 'cancelled';
        readonly financialStatus?:
          'pending' | 'authorized' | 'paid' | 'partially_refunded' | 'refunded' | 'voided';
        readonly fulfillmentStatus?:
          'unfulfilled' | 'partially_fulfilled' | 'fulfilled' | 'not_required';
        readonly tag?: string;
        readonly customerId?: string;
        readonly 'placedAt[gte]'?: string;
        readonly 'placedAt[gt]'?: string;
        readonly 'placedAt[lte]'?: string;
        readonly 'placedAt[lt]'?: string;
      };
    };
    readonly response: {
      readonly data: readonly OrderSummary[];
      readonly page: PageInfo;
    };
  };
  /**
   * Get an order.
   * Needs the permission `orders:read`.
   */
  readonly getOrder: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
    };
    readonly response: Order;
  };
  /**
   * Change an order’s tags.
   * Needs the permission `orders:write`.
   */
  readonly updateOrder: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly body: UpdateOrderBody;
      readonly expectedVersion: number;
    };
    readonly response: Order;
  };
  /**
   * Cancel an order.
   * While it is open and not wholly fulfilled. What was not fulfilled is no longer committed: with `restock` it can be sold again, without it the units leave the stock. An order that was never paid is voided; what was paid stays paid until it is refunded (`refundOrder`).
   * Needs the permission `orders:write`.
   */
  readonly cancelOrder: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly body: CancelOrderBody;
      readonly idempotencyKey?: string;
    };
    readonly response: Order;
  };
  /**
   * Archive an order.
   * Puts a finished order out of sight. An open one only.
   * Needs the permission `orders:write`.
   */
  readonly archiveOrder: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly idempotencyKey?: string;
    };
    readonly response: Order;
  };
  /**
   * Open an archived order again.
   * Needs the permission `orders:write`.
   */
  readonly unarchiveOrder: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly idempotencyKey?: string;
    };
    readonly response: Order;
  };
  /**
   * Record that an order was paid.
   * For cash on delivery and bank transfers: the whole total, received outside the platform. Only while the payment is pending and the order is not cancelled.
   * Needs the permission `orders:write`.
   */
  readonly markOrderPaid: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly idempotencyKey?: string;
    };
    readonly response: Order;
  };
  /**
   * Take the money of a held payment.
   * The whole of it. The answer says `paymentAction`: the order is `paid` once the provider has done it, usually within seconds.
   * Needs the permission `orders:write`.
   */
  readonly captureOrderPayment: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly idempotencyKey?: string;
    };
    readonly response: Order;
  };
  /**
   * Give a held payment up.
   * The shopper keeps their money; the order can then be cancelled.
   * Needs the permission `orders:write`.
   */
  readonly voidOrderPayment: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly idempotencyKey?: string;
    };
    readonly response: Order;
  };
  /**
   * List an order’s timeline.
   * The newest first.
   * Needs the permission `orders:read`.
   */
  readonly listOrderEvents: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
      };
    };
    readonly response: {
      readonly data: readonly OrderEvent[];
      readonly page: PageInfo;
    };
  };
  /**
   * Add a note to an order’s timeline.
   * For staff only; the shopper never sees it. A note is never changed or deleted.
   * Needs the permission `orders:write`.
   */
  readonly createOrderComment: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly body: CreateOrderCommentBody;
      readonly idempotencyKey?: string;
    };
    readonly response: OrderEvent;
  };
  /**
   * Record what was sent of an order.
   * Some or all of the units still to be sent; they leave the stock. While the order is open, whether paid or not. A line that needs no shipping cannot be sent. While a refund is pending, 409: it decides what is left to send.
   * Needs the permission `orders:fulfill`.
   */
  readonly fulfillOrder: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly body: FulfillOrderBody;
      readonly idempotencyKey?: string;
    };
    readonly response: Order;
  };
  /**
   * Change the tracking of what was sent.
   * What is absent stays as it is.
   * Needs the permission `orders:fulfill`.
   */
  readonly updateFulfillment: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
        readonly fulfillmentId: string;
      };
      readonly body: UpdateFulfillmentBody;
    };
    readonly response: Order;
  };
  /**
   * Preview a refund.
   * What the units and the shipping come to. Changes nothing.
   * Needs the permission `orders:refund`.
   */
  readonly calculateOrderRefund: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly body: CalculateOrderRefundBody;
      readonly idempotencyKey?: string;
    };
    readonly response: RefundPreview;
  };
  /**
   * Refund an order in full or in part.
   * With `provider`, the payment’s provider gives the money back to where it came from; the refund answers `pending`, and the order follows once the provider has answered. With `manual`, staff do it themselves and this records it at once. One refund at a time.
   * Needs the permission `orders:refund`.
   */
  readonly refundOrder: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly body: RefundOrderBody;
      readonly idempotencyKey?: string;
    };
    readonly response: Order;
  };
  /**
   * Record a dispute of an order’s payment.
   * For what the bank tells the merchant and not the platform. 409 for an order nobody paid, and beyond 20 disputes. No money moves by it.
   * Needs the permission `orders:write`.
   */
  readonly recordOrderDispute: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly body: RecordOrderDisputeBody;
      readonly idempotencyKey?: string;
    };
    readonly response: Order;
  };
  /**
   * Change a dispute that staff recorded.
   * 409 for one that the payment provider reports.
   * Needs the permission `orders:write`.
   */
  readonly updateOrderDispute: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
        readonly disputeId: string;
      };
      readonly body: UpdateOrderDisputeBody;
    };
    readonly response: Order;
  };
  /**
   * Make a document of an order.
   * An invoice gets its number and its date the first time, and keeps both. The document says what the order is now.
   * Needs the permission `orders:read`.
   */
  readonly createOrderDocument: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
        readonly documentType: 'invoice' | 'packing_slip';
      };
      readonly idempotencyKey?: string;
    };
    readonly response: OrderDocument;
  };
  /**
   * List draft orders.
   * The newest first. `q` finds a part of the number, the email or the name.
   * Needs the permission `orders:read`.
   */
  readonly listDraftOrders: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** Free-text search. */
        readonly q?: string;
        readonly status?: 'open' | 'sent' | 'completed';
      };
    };
    readonly response: {
      readonly data: readonly DraftOrderSummary[];
      readonly page: PageInfo;
    };
  };
  /**
   * Create a draft order.
   * Holds no stock: that happens when the customer pays.
   * Needs the permission `orders:write`.
   */
  readonly createDraftOrder: {
    readonly request: {
      readonly body: DraftOrderInput;
      readonly idempotencyKey?: string;
    };
    readonly response: DraftOrder;
  };
  /**
   * Get a draft order.
   * Needs the permission `orders:read`.
   */
  readonly getDraftOrder: {
    readonly request: {
      readonly params: {
        readonly draftOrderId: string;
      };
    };
    readonly response: DraftOrder;
  };
  /**
   * Change a draft order.
   * Replaces all of it. 409 while its customer is paying for it, and once it is completed.
   * Needs the permission `orders:write`.
   */
  readonly replaceDraftOrder: {
    readonly request: {
      readonly params: {
        readonly draftOrderId: string;
      };
      readonly body: DraftOrderInput;
      readonly expectedVersion: number;
    };
    readonly response: DraftOrder;
  };
  /**
   * Delete a draft order.
   * Its link leads nowhere from then on. 409 while it is being paid for.
   * Needs the permission `orders:write`.
   */
  readonly deleteDraftOrder: {
    readonly request: {
      readonly params: {
        readonly draftOrderId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * Email the payment link of a draft order.
   * To the email address of the draft. Again, it is sent again.
   * Needs the permission `orders:write`.
   */
  readonly sendDraftOrder: {
    readonly request: {
      readonly params: {
        readonly draftOrderId: string;
      };
      readonly body: SendDraftOrderBody;
      readonly idempotencyKey?: string;
    };
    readonly response: DraftOrder;
  };
  /**
   * Make an order of a draft.
   * For what is paid outside the platform, now (`paid`) or later. Needs an email address, and an address and a shipping price when something ships.
   * Needs the permission `orders:write`.
   */
  readonly completeDraftOrder: {
    readonly request: {
      readonly params: {
        readonly draftOrderId: string;
      };
      readonly body: CompleteDraftOrderBody;
      readonly idempotencyKey?: string;
    };
    readonly response: DraftOrder;
  };
  /**
   * Get the settings of invoices.
   * Needs the permission `settings:read`.
   */
  readonly getInvoiceSettings: {
    readonly request: { readonly params?: never };
    readonly response: InvoiceSettings;
  };
  /**
   * Update the settings of invoices.
   * Needs `If-Match` with the version read; 412 with the current settings when they changed since. The settings groups of a store share one version. Invoices made before stay as they are.
   * Needs the permission `settings:write`.
   */
  readonly updateInvoiceSettings: {
    readonly request: {
      readonly body: UpdateInvoiceSettingsRequest;
      readonly expectedVersion: number;
    };
    readonly response: InvoiceSettings;
  };
  /**
   * List abandoned checkouts.
   * The newest first. One without an order is deleted 90 days after the last visit.
   * Needs the permission `orders:read`.
   */
  readonly listAbandonedCheckouts: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** `recovered`: an order was made of it after its shopper followed the recovery email. `completed`: an order was made of it without that. */
        readonly status?: 'open' | 'recovered' | 'completed';
      };
    };
    readonly response: {
      readonly data: readonly AbandonedCheckout[];
      readonly page: PageInfo;
    };
  };
  /**
   * Get the key figures of a period.
   * Needs the permission `analytics:read`.
   */
  readonly getAnalyticsOverview: {
    readonly request: {
      readonly query: {
        /** The first day. */
        readonly from: string;
        /** The last day, included; at most 366 days after the first. */
        readonly to: string;
      };
    };
    readonly response: AnalyticsOverview;
  };
  /**
   * Get a report.
   * Sales as on the overview, except by product and collection: those are the lines’ totals after discounts, before refunds and without shipping. `inventory` shows the stock of now, with what was sold in the period. 403 `plan_limit_exceeded` when the plan has no reports.
   * Needs the permission `analytics:read`.
   */
  readonly getAnalyticsReport: {
    readonly request: {
      readonly params: {
        readonly report:
          | 'sales_by_day'
          | 'sales_by_product'
          | 'sales_by_collection'
          | 'sales_by_discount'
          | 'sales_by_country'
          | 'sales_by_channel'
          | 'sales_by_source'
          | 'customers'
          | 'sessions_by_source'
          | 'inventory';
      };
      readonly query: {
        /** The first day. */
        readonly from: string;
        /** The last day, included; at most 366 days after the first. */
        readonly to: string;
      };
    };
    readonly response: AnalyticsReport;
  };
  /**
   * Get the settings of tracking and consent.
   * Needs the permission `settings:read`.
   */
  readonly getTrackingSettings: {
    readonly request: { readonly params?: never };
    readonly response: TrackingSettings;
  };
  /**
   * Update the settings of tracking and consent.
   * Needs `If-Match` with the version read; 412 with the current settings when they changed since. The settings groups of a store share one version.
   * Needs the permission `settings:write`.
   */
  readonly updateTrackingSettings: {
    readonly request: {
      readonly body: UpdateTrackingSettingsRequest;
      readonly expectedVersion: number;
    };
    readonly response: TrackingSettings;
  };
  /**
   * List the product feeds.
   * One for each channel, made or not.
   * Needs the permission `settings:read`.
   */
  readonly listProductFeeds: {
    readonly request: { readonly params?: never };
    readonly response: ProductFeedList;
  };
  /**
   * Turn a product feed on or off.
   * Turned on, it is made within a minute and again every six hours.
   * Needs the permission `settings:write`.
   */
  readonly updateProductFeed: {
    readonly request: {
      readonly params: {
        readonly channel: 'google' | 'meta';
      };
      readonly body: UpdateProductFeedRequest;
    };
    readonly response: ProductFeed;
  };
  /**
   * Get the store’s own sender address.
   * `null` while emails come from the platform’s address.
   * Needs the permission `settings:read`.
   */
  readonly getSenderAddress: {
    readonly request: { readonly params?: never };
    readonly response: SenderAddressAnswer;
  };
  /**
   * Send emails from an address of one’s own.
   * Answers with the DNS record to create. The platform looks for it by itself and uses the address from then on. Another address at the same domain needs no new record.
   * Needs the permission `settings:write`.
   */
  readonly setSenderAddress: {
    readonly request: {
      readonly body: SetSenderAddressRequest;
    };
    readonly response: SenderAddress;
  };
  /**
   * Send emails from the platform’s address again.
   * Needs the permission `settings:write`.
   */
  readonly removeSenderAddress: {
    readonly request: { readonly params?: never };
    readonly response: undefined;
  };
  /**
   * Look for the DNS record again.
   * Within moments: read the address again to see what was found.
   * Needs the permission `settings:write`.
   */
  readonly checkSenderAddress: {
    readonly request: {
      readonly idempotencyKey?: string;
    };
    readonly response: SenderAddress;
  };
  /**
   * List the emails a store sends.
   * Needs the permission `settings:read`.
   */
  readonly listNotificationTemplates: {
    readonly request: { readonly params?: never };
    readonly response: NotificationTemplateList;
  };
  /**
   * Preview an email.
   * With the store’s name, logo, color and language, and a made-up order.
   * Needs the permission `settings:read`.
   */
  readonly previewNotification: {
    readonly request: {
      readonly params: {
        readonly type: NotificationType;
      };
      readonly query?: {
        /** BCP 47 language. */
        readonly locale?: string;
      };
    };
    readonly response: NotificationPreview;
  };
  /**
   * Preview an email with other words.
   * Nothing is saved.
   * Needs the permission `settings:read`.
   */
  readonly previewEmailTemplate: {
    readonly request: {
      readonly params: {
        readonly type: NotificationType;
        /** BCP 47 language. */
        readonly locale: string;
      };
      readonly body: EmailText;
      readonly idempotencyKey?: string;
    };
    readonly response: NotificationPreview;
  };
  /**
   * Get the words of an email.
   * In a language without words of the store’s own: the default, at version 1.
   * Needs the permission `settings:read`.
   */
  readonly getEmailTemplate: {
    readonly request: {
      readonly params: {
        readonly type: NotificationType;
        /** BCP 47 language. */
        readonly locale: string;
      };
    };
    readonly response: EmailTemplate;
  };
  /**
   * Write an email in the store’s own words.
   * Needs `If-Match`. Emails sent from now on have them.
   * Needs the permission `settings:write`.
   */
  readonly replaceEmailTemplate: {
    readonly request: {
      readonly params: {
        readonly type: NotificationType;
        /** BCP 47 language. */
        readonly locale: string;
      };
      readonly body: EmailText;
      readonly expectedVersion: number;
    };
    readonly response: EmailTemplate;
  };
  /**
   * Restore the default words of an email.
   * Answers the default. Again, it changes nothing.
   * Needs the permission `settings:write`.
   */
  readonly restoreEmailTemplate: {
    readonly request: {
      readonly params: {
        readonly type: NotificationType;
        /** BCP 47 language. */
        readonly locale: string;
      };
    };
    readonly response: EmailTemplate;
  };
  /**
   * List the emails that were sent.
   * The newest first, for 90 days.
   * Needs the permission `orders:read`.
   */
  readonly listEmailMessages: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        readonly status?: 'queued' | 'sending' | 'sent' | 'failed' | 'bounced' | 'complained';
        readonly type?: NotificationType;
      };
    };
    readonly response: {
      readonly data: readonly EmailMessage[];
      readonly page: PageInfo;
    };
  };
  /**
   * List the fields of a store’s own.
   * All of them, by name: at most 50 for each kind of owner.
   * Needs the permission `store:read`.
   */
  readonly listMetafieldDefinitions: {
    readonly request: {
      readonly query?: {
        readonly ownerType?: 'product' | 'variant' | 'collection' | 'customer' | 'order';
      };
    };
    readonly response: {
      readonly data: readonly MetafieldDefinition[];
    };
  };
  /**
   * Define a field.
   * 409 when another field of the same kind of owner has the key.
   * Needs the permission `settings:write`.
   */
  readonly createMetafieldDefinition: {
    readonly request: {
      readonly body: CreateMetafieldDefinitionBody;
      readonly idempotencyKey?: string;
    };
    readonly response: MetafieldDefinition;
  };
  /**
   * Change a field.
   * Its owner, key and type stay.
   * Needs the permission `settings:write`.
   */
  readonly updateMetafieldDefinition: {
    readonly request: {
      readonly params: {
        readonly metafieldDefinitionId: string;
      };
      readonly body: UpdateMetafieldDefinitionBody;
      readonly expectedVersion: number;
    };
    readonly response: MetafieldDefinition;
  };
  /**
   * Delete a field and all its values.
   * Needs the permission `settings:write`.
   */
  readonly deleteMetafieldDefinition: {
    readonly request: {
      readonly params: {
        readonly metafieldDefinitionId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * Get the custom data of a product.
   * Needs the permission `products:read`.
   */
  readonly getProductMetafields: {
    readonly request: {
      readonly params: {
        readonly productId: string;
      };
    };
    readonly response: Metafields;
  };
  /**
   * Change the custom data of a product.
   * All or nothing: a value its field does not take answers 422 at `values.<key>`, as does an unknown key.
   * Needs the permission `products:write`.
   */
  readonly updateProductMetafields: {
    readonly request: {
      readonly params: {
        readonly productId: string;
      };
      readonly body: MetafieldChanges;
    };
    readonly response: Metafields;
  };
  /**
   * Get the custom data of a variant.
   * Needs the permission `products:read`.
   */
  readonly getVariantMetafields: {
    readonly request: {
      readonly params: {
        readonly variantId: string;
      };
    };
    readonly response: Metafields;
  };
  /**
   * Change the custom data of a variant.
   * All or nothing: a value its field does not take answers 422 at `values.<key>`, as does an unknown key.
   * Needs the permission `products:write`.
   */
  readonly updateVariantMetafields: {
    readonly request: {
      readonly params: {
        readonly variantId: string;
      };
      readonly body: MetafieldChanges;
    };
    readonly response: Metafields;
  };
  /**
   * Get the custom data of a collection.
   * Needs the permission `collections:read`.
   */
  readonly getCollectionMetafields: {
    readonly request: {
      readonly params: {
        readonly collectionId: string;
      };
    };
    readonly response: Metafields;
  };
  /**
   * Change the custom data of a collection.
   * All or nothing: a value its field does not take answers 422 at `values.<key>`, as does an unknown key.
   * Needs the permission `collections:write`.
   */
  readonly updateCollectionMetafields: {
    readonly request: {
      readonly params: {
        readonly collectionId: string;
      };
      readonly body: MetafieldChanges;
    };
    readonly response: Metafields;
  };
  /**
   * Get the custom data of a customer.
   * Needs the permission `customers:read`.
   */
  readonly getCustomerMetafields: {
    readonly request: {
      readonly params: {
        readonly customerId: string;
      };
    };
    readonly response: Metafields;
  };
  /**
   * Change the custom data of a customer.
   * All or nothing: a value its field does not take answers 422 at `values.<key>`, as does an unknown key.
   * Needs the permission `customers:write`.
   */
  readonly updateCustomerMetafields: {
    readonly request: {
      readonly params: {
        readonly customerId: string;
      };
      readonly body: MetafieldChanges;
    };
    readonly response: Metafields;
  };
  /**
   * Get the custom data of an order.
   * Needs the permission `orders:read`.
   */
  readonly getOrderMetafields: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
    };
    readonly response: Metafields;
  };
  /**
   * Change the custom data of an order.
   * All or nothing: a value its field does not take answers 422 at `values.<key>`, as does an unknown key.
   * Needs the permission `orders:write`.
   */
  readonly updateOrderMetafields: {
    readonly request: {
      readonly params: {
        readonly orderId: string;
      };
      readonly body: MetafieldChanges;
    };
    readonly response: Metafields;
  };
  /**
   * List reviews.
   * The newest first. `q` finds a part of the text or of the author’s name.
   * Needs the permission `products:read`.
   */
  readonly listReviews: {
    readonly request: {
      readonly query?: {
        /** Items per page, at most 100. */
        readonly limit?: number;
        /** The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the list changes; a cursor belongs to the sort it was issued for. */
        readonly cursor?: string;
        /** Free-text search. */
        readonly q?: string;
        readonly status?: 'pending' | 'published' | 'rejected';
        readonly rating?: number;
        readonly productId?: string;
      };
    };
    readonly response: {
      readonly data: readonly Review[];
      readonly page: PageInfo;
    };
  };
  /**
   * Show a review to shoppers, or not.
   * Its words are the shopper’s: nobody can change them.
   * Needs the permission `products:write`.
   */
  readonly moderateReview: {
    readonly request: {
      readonly params: {
        readonly reviewId: string;
      };
      readonly body: ModerateReviewBody;
    };
    readonly response: Review;
  };
  /**
   * Delete a review.
   * For good, such as when its author asks for it.
   * Needs the permission `products:write`.
   */
  readonly deleteReview: {
    readonly request: {
      readonly params: {
        readonly reviewId: string;
      };
    };
    readonly response: undefined;
  };
  /**
   * Get the settings of reviews.
   * Needs the permission `settings:read`.
   */
  readonly getReviewSettings: {
    readonly request: { readonly params?: never };
    readonly response: ReviewSettings;
  };
  /**
   * Update the settings of reviews.
   * Needs `If-Match` with the version read; 412 with the current settings when they changed since. The settings groups of a store share one version.
   * Needs the permission `settings:write`.
   */
  readonly updateReviewSettings: {
    readonly request: {
      readonly body: UpdateReviewSettingsRequest;
      readonly expectedVersion: number;
    };
    readonly response: ReviewSettings;
  };
}

export const OPERATIONS = {
  getStore: { method: 'GET', path: '/admin/v1/stores/{storeId}' },
  getGeneralSettings: { method: 'GET', path: '/admin/v1/stores/{storeId}/settings/general' },
  updateGeneralSettings: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/settings/general' },
  getCustomerAccountsSettings: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/settings/customer-accounts',
  },
  updateCustomerAccountsSettings: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/settings/customer-accounts',
  },
  getCheckoutSettings: { method: 'GET', path: '/admin/v1/stores/{storeId}/settings/checkout' },
  updateCheckoutSettings: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/settings/checkout' },
  getStorefrontSettings: { method: 'GET', path: '/admin/v1/stores/{storeId}/settings/storefront' },
  updateStorefrontSettings: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/settings/storefront',
  },
  getNotificationSettings: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/settings/notifications',
  },
  updateNotificationSettings: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/settings/notifications',
  },
  getTaxSettings: { method: 'GET', path: '/admin/v1/stores/{storeId}/settings/taxes' },
  updateTaxSettings: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/settings/taxes' },
  createMediaUpload: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/media/uploads',
    idempotent: true,
  },
  completeMediaUpload: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/media/{mediaId}/complete',
    idempotent: true,
  },
  listMedia: { method: 'GET', path: '/admin/v1/stores/{storeId}/media' },
  getMedia: { method: 'GET', path: '/admin/v1/stores/{storeId}/media/{mediaId}' },
  updateMedia: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/media/{mediaId}' },
  deleteMedia: { method: 'DELETE', path: '/admin/v1/stores/{storeId}/media/{mediaId}' },
  listProducts: { method: 'GET', path: '/admin/v1/stores/{storeId}/products' },
  createProduct: { method: 'POST', path: '/admin/v1/stores/{storeId}/products', idempotent: true },
  getProduct: { method: 'GET', path: '/admin/v1/stores/{storeId}/products/{productId}' },
  updateProduct: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/products/{productId}' },
  deleteProduct: { method: 'DELETE', path: '/admin/v1/stores/{storeId}/products/{productId}' },
  duplicateProduct: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/products/{productId}/duplicate',
    idempotent: true,
  },
  listLocations: { method: 'GET', path: '/admin/v1/stores/{storeId}/locations' },
  listInventoryLevels: { method: 'GET', path: '/admin/v1/stores/{storeId}/inventory/levels' },
  adjustInventory: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/inventory/adjustments',
    idempotent: true,
  },
  listInventoryMovements: { method: 'GET', path: '/admin/v1/stores/{storeId}/inventory/movements' },
  listCollections: { method: 'GET', path: '/admin/v1/stores/{storeId}/collections' },
  createCollection: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/collections',
    idempotent: true,
  },
  getCollection: { method: 'GET', path: '/admin/v1/stores/{storeId}/collections/{collectionId}' },
  updateCollection: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/collections/{collectionId}',
  },
  deleteCollection: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/collections/{collectionId}',
  },
  listCollectionProducts: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/collections/{collectionId}/products',
  },
  setCollectionProducts: {
    method: 'PUT',
    path: '/admin/v1/stores/{storeId}/collections/{collectionId}/products',
  },
  previewCollectionRules: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/collections/rule-matches',
  },
  listBulkJobs: { method: 'GET', path: '/admin/v1/stores/{storeId}/bulk-jobs' },
  createBulkJob: { method: 'POST', path: '/admin/v1/stores/{storeId}/bulk-jobs', idempotent: true },
  getBulkJob: { method: 'GET', path: '/admin/v1/stores/{storeId}/bulk-jobs/{jobId}' },
  startBulkJob: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/bulk-jobs/{jobId}/start',
    idempotent: true,
  },
  cancelBulkJob: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/bulk-jobs/{jobId}/cancel',
    idempotent: true,
  },
  getThemeCatalog: { method: 'GET', path: '/admin/v1/stores/{storeId}/themes/catalog' },
  listThemes: { method: 'GET', path: '/admin/v1/stores/{storeId}/themes' },
  installTheme: { method: 'POST', path: '/admin/v1/stores/{storeId}/themes', idempotent: true },
  getTheme: { method: 'GET', path: '/admin/v1/stores/{storeId}/themes/{themeId}' },
  updateTheme: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/themes/{themeId}' },
  deleteTheme: { method: 'DELETE', path: '/admin/v1/stores/{storeId}/themes/{themeId}' },
  getThemeSettings: { method: 'GET', path: '/admin/v1/stores/{storeId}/themes/{themeId}/settings' },
  updateThemeSettings: {
    method: 'PUT',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/settings',
  },
  patchThemeSettings: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/settings',
  },
  getThemeManifest: { method: 'GET', path: '/admin/v1/stores/{storeId}/themes/{themeId}/manifest' },
  listThemeTemplates: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/templates',
  },
  createThemeTemplate: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/templates',
    idempotent: true,
  },
  getThemeTemplate: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/templates/{key}',
  },
  updateThemeTemplate: {
    method: 'PUT',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/templates/{key}',
  },
  patchThemeTemplate: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/templates/{key}',
  },
  deleteThemeTemplate: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/templates/{key}',
  },
  publishTheme: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/publish',
    idempotent: true,
  },
  getThemeChanges: { method: 'GET', path: '/admin/v1/stores/{storeId}/themes/{themeId}/changes' },
  discardThemeChanges: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/discard',
    idempotent: true,
  },
  duplicateTheme: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/duplicate',
    idempotent: true,
  },
  prepareThemeUpdate: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/update',
    idempotent: true,
  },
  listThemeRevisions: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/revisions',
  },
  createThemeRevision: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/revisions',
    idempotent: true,
  },
  restoreThemeRevision: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/revisions/{revisionId}/restore',
    idempotent: true,
  },
  listPreviewLinks: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/preview-links',
  },
  createPreviewLink: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/preview-links',
  },
  revokePreviewLink: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/themes/{themeId}/preview-links/{linkId}',
  },
  submitTheme: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/theme-submissions',
    idempotent: true,
  },
  listMenus: { method: 'GET', path: '/admin/v1/stores/{storeId}/menus' },
  createMenu: { method: 'POST', path: '/admin/v1/stores/{storeId}/menus', idempotent: true },
  getMenu: { method: 'GET', path: '/admin/v1/stores/{storeId}/menus/{menuId}' },
  replaceMenu: { method: 'PUT', path: '/admin/v1/stores/{storeId}/menus/{menuId}' },
  deleteMenu: { method: 'DELETE', path: '/admin/v1/stores/{storeId}/menus/{menuId}' },
  listPolicies: { method: 'GET', path: '/admin/v1/stores/{storeId}/policies' },
  getPolicy: { method: 'GET', path: '/admin/v1/stores/{storeId}/policies/{policyType}' },
  replacePolicy: { method: 'PUT', path: '/admin/v1/stores/{storeId}/policies/{policyType}' },
  getPolicyTemplate: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/policies/{policyType}/template',
  },
  listPages: { method: 'GET', path: '/admin/v1/stores/{storeId}/pages' },
  createPage: { method: 'POST', path: '/admin/v1/stores/{storeId}/pages', idempotent: true },
  getPage: { method: 'GET', path: '/admin/v1/stores/{storeId}/pages/{pageId}' },
  updatePage: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/pages/{pageId}' },
  deletePage: { method: 'DELETE', path: '/admin/v1/stores/{storeId}/pages/{pageId}' },
  listBlogs: { method: 'GET', path: '/admin/v1/stores/{storeId}/blogs' },
  createBlog: { method: 'POST', path: '/admin/v1/stores/{storeId}/blogs', idempotent: true },
  getBlog: { method: 'GET', path: '/admin/v1/stores/{storeId}/blogs/{blogId}' },
  updateBlog: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/blogs/{blogId}' },
  deleteBlog: { method: 'DELETE', path: '/admin/v1/stores/{storeId}/blogs/{blogId}' },
  listArticles: { method: 'GET', path: '/admin/v1/stores/{storeId}/blogs/{blogId}/articles' },
  createArticle: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/blogs/{blogId}/articles',
    idempotent: true,
  },
  getArticle: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/blogs/{blogId}/articles/{articleId}',
  },
  updateArticle: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/blogs/{blogId}/articles/{articleId}',
  },
  deleteArticle: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/blogs/{blogId}/articles/{articleId}',
  },
  listRedirects: { method: 'GET', path: '/admin/v1/stores/{storeId}/redirects' },
  createRedirect: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/redirects',
    idempotent: true,
  },
  deleteRedirect: { method: 'DELETE', path: '/admin/v1/stores/{storeId}/redirects/{redirectId}' },
  importRedirects: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/redirects/import',
    idempotent: true,
  },
  getSampleData: { method: 'GET', path: '/admin/v1/stores/{storeId}/sample-data' },
  addSampleData: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/sample-data',
    idempotent: true,
  },
  removeSampleData: { method: 'DELETE', path: '/admin/v1/stores/{storeId}/sample-data' },
  getLaunchReadiness: { method: 'GET', path: '/admin/v1/stores/{storeId}/launch-readiness' },
  getPaymentMode: { method: 'GET', path: '/admin/v1/stores/{storeId}/payments/mode' },
  getUsage: { method: 'GET', path: '/admin/v1/stores/{storeId}/usage' },
  listAuditLog: { method: 'GET', path: '/admin/v1/stores/{storeId}/audit-log' },
  listPublishableKeys: { method: 'GET', path: '/admin/v1/stores/{storeId}/publishable-keys' },
  createPublishableKey: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/publishable-keys',
    idempotent: true,
  },
  deletePublishableKey: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/publishable-keys/{publishableKeyId}',
  },
  listCustomers: { method: 'GET', path: '/admin/v1/stores/{storeId}/customers' },
  createCustomer: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/customers',
    idempotent: true,
  },
  getCustomer: { method: 'GET', path: '/admin/v1/stores/{storeId}/customers/{customerId}' },
  updateCustomer: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/customers/{customerId}' },
  createCustomerAddress: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/customers/{customerId}/addresses',
    idempotent: true,
  },
  updateCustomerAddress: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/customers/{customerId}/addresses/{addressId}',
  },
  deleteCustomerAddress: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/customers/{customerId}/addresses/{addressId}',
  },
  listCustomerEvents: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/customers/{customerId}/events',
  },
  createCustomerComment: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/customers/{customerId}/events',
    idempotent: true,
  },
  exportCustomerData: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/customers/{customerId}/actions/export-data',
    idempotent: true,
  },
  listSegments: { method: 'GET', path: '/admin/v1/stores/{storeId}/segments' },
  createSegment: { method: 'POST', path: '/admin/v1/stores/{storeId}/segments', idempotent: true },
  countSegmentMatches: { method: 'GET', path: '/admin/v1/stores/{storeId}/segments/matches' },
  getSegment: { method: 'GET', path: '/admin/v1/stores/{storeId}/segments/{segmentId}' },
  updateSegment: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/segments/{segmentId}' },
  deleteSegment: { method: 'DELETE', path: '/admin/v1/stores/{storeId}/segments/{segmentId}' },
  listShippingZones: { method: 'GET', path: '/admin/v1/stores/{storeId}/shipping/zones' },
  createShippingZone: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/shipping/zones',
    idempotent: true,
  },
  getShippingZone: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/shipping/zones/{shippingZoneId}',
  },
  updateShippingZone: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/shipping/zones/{shippingZoneId}',
  },
  deleteShippingZone: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/shipping/zones/{shippingZoneId}',
  },
  listShippingRates: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/shipping/zones/{shippingZoneId}/rates',
  },
  createShippingRate: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/shipping/zones/{shippingZoneId}/rates',
    idempotent: true,
  },
  updateShippingRate: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/shipping/rates/{shippingRateId}',
  },
  deleteShippingRate: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/shipping/rates/{shippingRateId}',
  },
  listDeliveryOptions: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/shipping/delivery-options',
  },
  createDeliveryOption: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/shipping/delivery-options',
    idempotent: true,
  },
  updateDeliveryOption: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/shipping/delivery-options/{deliveryOptionId}',
  },
  deleteDeliveryOption: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/shipping/delivery-options/{deliveryOptionId}',
  },
  listTaxRates: { method: 'GET', path: '/admin/v1/stores/{storeId}/taxes/rates' },
  createTaxRate: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/taxes/rates',
    idempotent: true,
  },
  updateTaxRate: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/taxes/rates/{taxRateId}' },
  deleteTaxRate: { method: 'DELETE', path: '/admin/v1/stores/{storeId}/taxes/rates/{taxRateId}' },
  listDiscounts: { method: 'GET', path: '/admin/v1/stores/{storeId}/discounts' },
  createDiscount: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/discounts',
    idempotent: true,
  },
  getDiscount: { method: 'GET', path: '/admin/v1/stores/{storeId}/discounts/{discountId}' },
  updateDiscount: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/discounts/{discountId}' },
  deleteDiscount: { method: 'DELETE', path: '/admin/v1/stores/{storeId}/discounts/{discountId}' },
  createDiscountCodes: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/discounts/{discountId}/code-batches',
    idempotent: true,
  },
  listDiscountCodeBatches: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/discounts/{discountId}/code-batches',
  },
  listDiscountCodes: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/discounts/{discountId}/code-batches/{batchId}/codes',
  },
  withdrawDiscountCodes: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/discounts/{discountId}/code-batches/{batchId}',
  },
  getDiscountReport: { method: 'GET', path: '/admin/v1/stores/{storeId}/discount-report' },
  listSavedViews: { method: 'GET', path: '/admin/v1/stores/{storeId}/saved-views' },
  createSavedView: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/saved-views',
    idempotent: true,
  },
  deleteSavedView: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/saved-views/{savedViewId}',
  },
  listSavedSections: { method: 'GET', path: '/admin/v1/stores/{storeId}/saved-sections' },
  createSavedSection: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/saved-sections',
    idempotent: true,
  },
  renameSavedSection: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/saved-sections/{savedSectionId}',
  },
  deleteSavedSection: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/saved-sections/{savedSectionId}',
  },
  listOrders: { method: 'GET', path: '/admin/v1/stores/{storeId}/orders' },
  getOrder: { method: 'GET', path: '/admin/v1/stores/{storeId}/orders/{orderId}' },
  updateOrder: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/orders/{orderId}' },
  cancelOrder: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/cancel',
    idempotent: true,
  },
  archiveOrder: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/archive',
    idempotent: true,
  },
  unarchiveOrder: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/unarchive',
    idempotent: true,
  },
  markOrderPaid: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/mark-paid',
    idempotent: true,
  },
  captureOrderPayment: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/capture',
    idempotent: true,
  },
  voidOrderPayment: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/void',
    idempotent: true,
  },
  listOrderEvents: { method: 'GET', path: '/admin/v1/stores/{storeId}/orders/{orderId}/events' },
  createOrderComment: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/events',
    idempotent: true,
  },
  fulfillOrder: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/fulfillments',
    idempotent: true,
  },
  updateFulfillment: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/fulfillments/{fulfillmentId}',
  },
  calculateOrderRefund: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/refunds/calculate',
    idempotent: true,
  },
  refundOrder: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/refunds',
    idempotent: true,
  },
  recordOrderDispute: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/disputes',
    idempotent: true,
  },
  updateOrderDispute: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/disputes/{disputeId}',
  },
  createOrderDocument: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/documents/{documentType}',
    idempotent: true,
  },
  listDraftOrders: { method: 'GET', path: '/admin/v1/stores/{storeId}/draft-orders' },
  createDraftOrder: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/draft-orders',
    idempotent: true,
  },
  getDraftOrder: { method: 'GET', path: '/admin/v1/stores/{storeId}/draft-orders/{draftOrderId}' },
  replaceDraftOrder: {
    method: 'PUT',
    path: '/admin/v1/stores/{storeId}/draft-orders/{draftOrderId}',
  },
  deleteDraftOrder: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/draft-orders/{draftOrderId}',
  },
  sendDraftOrder: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/draft-orders/{draftOrderId}/send',
    idempotent: true,
  },
  completeDraftOrder: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/draft-orders/{draftOrderId}/complete',
    idempotent: true,
  },
  getInvoiceSettings: { method: 'GET', path: '/admin/v1/stores/{storeId}/settings/invoices' },
  updateInvoiceSettings: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/settings/invoices' },
  listAbandonedCheckouts: { method: 'GET', path: '/admin/v1/stores/{storeId}/abandoned-checkouts' },
  getAnalyticsOverview: { method: 'GET', path: '/admin/v1/stores/{storeId}/analytics/overview' },
  getAnalyticsReport: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/analytics/reports/{report}',
  },
  getTrackingSettings: { method: 'GET', path: '/admin/v1/stores/{storeId}/settings/tracking' },
  updateTrackingSettings: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/settings/tracking' },
  listProductFeeds: { method: 'GET', path: '/admin/v1/stores/{storeId}/product-feeds' },
  updateProductFeed: { method: 'PUT', path: '/admin/v1/stores/{storeId}/product-feeds/{channel}' },
  getSenderAddress: { method: 'GET', path: '/admin/v1/stores/{storeId}/sender-address' },
  setSenderAddress: { method: 'PUT', path: '/admin/v1/stores/{storeId}/sender-address' },
  removeSenderAddress: { method: 'DELETE', path: '/admin/v1/stores/{storeId}/sender-address' },
  checkSenderAddress: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/sender-address/actions/check',
    idempotent: true,
  },
  listNotificationTemplates: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/notifications/templates',
  },
  previewNotification: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/notifications/templates/{type}/preview',
  },
  previewEmailTemplate: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/notifications/templates/{type}/locales/{locale}/preview',
    idempotent: true,
  },
  getEmailTemplate: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/notifications/templates/{type}/locales/{locale}',
  },
  replaceEmailTemplate: {
    method: 'PUT',
    path: '/admin/v1/stores/{storeId}/notifications/templates/{type}/locales/{locale}',
  },
  restoreEmailTemplate: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/notifications/templates/{type}/locales/{locale}',
  },
  listEmailMessages: { method: 'GET', path: '/admin/v1/stores/{storeId}/notifications/messages' },
  listMetafieldDefinitions: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/metafield-definitions',
  },
  createMetafieldDefinition: {
    method: 'POST',
    path: '/admin/v1/stores/{storeId}/metafield-definitions',
    idempotent: true,
  },
  updateMetafieldDefinition: {
    method: 'PATCH',
    path: '/admin/v1/stores/{storeId}/metafield-definitions/{metafieldDefinitionId}',
  },
  deleteMetafieldDefinition: {
    method: 'DELETE',
    path: '/admin/v1/stores/{storeId}/metafield-definitions/{metafieldDefinitionId}',
  },
  getProductMetafields: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/products/{productId}/metafields',
  },
  updateProductMetafields: {
    method: 'PUT',
    path: '/admin/v1/stores/{storeId}/products/{productId}/metafields',
  },
  getVariantMetafields: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/variants/{variantId}/metafields',
  },
  updateVariantMetafields: {
    method: 'PUT',
    path: '/admin/v1/stores/{storeId}/variants/{variantId}/metafields',
  },
  getCollectionMetafields: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/collections/{collectionId}/metafields',
  },
  updateCollectionMetafields: {
    method: 'PUT',
    path: '/admin/v1/stores/{storeId}/collections/{collectionId}/metafields',
  },
  getCustomerMetafields: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/customers/{customerId}/metafields',
  },
  updateCustomerMetafields: {
    method: 'PUT',
    path: '/admin/v1/stores/{storeId}/customers/{customerId}/metafields',
  },
  getOrderMetafields: {
    method: 'GET',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/metafields',
  },
  updateOrderMetafields: {
    method: 'PUT',
    path: '/admin/v1/stores/{storeId}/orders/{orderId}/metafields',
  },
  listReviews: { method: 'GET', path: '/admin/v1/stores/{storeId}/reviews' },
  moderateReview: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/reviews/{reviewId}' },
  deleteReview: { method: 'DELETE', path: '/admin/v1/stores/{storeId}/reviews/{reviewId}' },
  getReviewSettings: { method: 'GET', path: '/admin/v1/stores/{storeId}/settings/reviews' },
  updateReviewSettings: { method: 'PATCH', path: '/admin/v1/stores/{storeId}/settings/reviews' },
} as const;
