/**
 * The prefix of each entity's public identifier (data model §2). A prefix is presentation only;
 * the database stores the plain UUID. Once published, a prefix is never changed or reused, and a
 * new one is added to the data model in the same change.
 */
export const ID_PREFIXES = Object.freeze({
  user: 'usr',
  /** A merchant's or staff member's signed-in session (`platform.sessions`). */
  session: 'ses',
  /** An entry of the audit log (`audit_logs` of either schema). */
  auditEntry: 'aud',
  /** A sign-in to an account (`platform.sign_ins`). */
  signIn: 'sin',
  /** An account at an external identity provider (`platform.user_identities`). */
  externalAccount: 'xac',
  passkey: 'pky',
  discountCodeBatch: 'dcb',
  /** A visit of platform staff to a store's admin (`platform.impersonations`). */
  impersonation: 'imp',
  /** Something reported about a store (`platform.abuse_reports`). */
  abuseReport: 'abr',
  /** What the platform tells everybody who runs a store (`platform.announcements`). */
  announcement: 'ann',
  organization: 'org',
  store: 'store',
  domain: 'dom',
  role: 'role',
  invitation: 'inv',
  plan: 'plan',
  subscription: 'sub',
  /** What the platform asks a store to pay (`platform.billing_invoices`). */
  billingInvoice: 'binv',
  product: 'prod',
  variant: 'var',
  collection: 'col',
  media: 'med',
  location: 'loc',
  customer: 'cus',
  customerAddress: 'addr',
  /** An entry of a customer's timeline (`tenant.customer_events`). */
  customerEvent: 'cev',
  /** A saved filter over customers (`tenant.customer_segments`). */
  segment: 'seg',
  cart: 'cart',
  cartLine: 'cl',
  /** A payment method a store has set up (`tenant.payment_provider_configs`). */
  paymentProvider: 'pm',
  paymentSession: 'ps',
  paymentDispute: 'pdp',
  order: 'ord',
  orderLine: 'ol',
  orderEvent: 'oev',
  transaction: 'txn',
  fulfillment: 'ful',
  refund: 'rfnd',
  discount: 'disc',
  /** An order staff prepare (`tenant.draft_orders`). */
  draftOrder: 'dord',
  /** A place to collect orders from, or an area they are brought to (`tenant.delivery_options`). */
  deliveryOption: 'dopt',
  /** A field a merchant defines (`tenant.metafield_definitions`). */
  metafieldDefinition: 'mfd',
  /** A shopper's review of a product (`tenant.reviews`). */
  review: 'rev',
  /** An email in a store's log (`tenant.email_messages`). */
  emailMessage: 'msg',
  theme: 'theme',
  themeInstance: 'thi',
  /** A state of a theme kept in its history (`tenant.theme_revisions`). */
  themeRevision: 'trev',
  /** Sections kept to be used again (`tenant.saved_sections`). */
  savedSection: 'ssec',
  /** A link that shows an unpublished theme (`tenant.preview_links`). */
  previewLink: 'pvl',
  /** An app's listing that a partner sent for review (`platform.app_submissions`). */
  appSubmission: 'asub',
  /** A theme that a partner sent for review (`platform.theme_submissions`). */
  themeSubmission: 'tsub',
  template: 'tpl',
  page: 'page',
  blog: 'blog',
  article: 'art',
  /** Where an old address leads (`tenant.redirects`). */
  redirect: 'rdr',
  /** What a shopper sent with a form (`tenant.form_submissions`). */
  formSubmission: 'fsub',
  menu: 'menu',
  menuItem: 'mi',
  policy: 'pol',
  savedView: 'view',
  bulkJob: 'job',
  event: 'evt',
  shippingZone: 'sz',
  shippingRate: 'sr',
  taxRate: 'tax',
  apiToken: 'tok',
  /** A key headless storefronts identify their store with (`platform.publishable_keys`). */
  publishableKey: 'pkey',
  webhook: 'wh',
  webhookDelivery: 'whd',
  app: 'app',
  /** An app in a store (`tenant.app_installations`). */
  appInstallation: 'apin',
  /** An API request: not stored, but returned in `X-Request-Id` and in problem details. */
  request: 'req',
} as const);

export type IdEntity = keyof typeof ID_PREFIXES;

export type IdPrefix = (typeof ID_PREFIXES)[IdEntity];
