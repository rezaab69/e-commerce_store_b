// What happens to each table of a store whose data is deleted (security §9; TEN-009). A new tenant
// table has to be placed in one of the lists, which a test checks, and before the tables it refers
// to. Table names only, as the statements name them.

/** Deleted 30 days after the store closed. */
export const DELETED_TABLES = Object.freeze([
  'analytics_events',
  'api_token_usage',
  'api_tokens',
  'articles',
  'bulk_jobs',
  'cart_lines',
  'collection_products',
  'consent_records',
  'customer_addresses',
  'customer_auth_codes',
  'customer_events',
  'customer_sessions',
  'daily_metrics',
  'delivery_options',
  'discount_customers',
  'discount_get_targets',
  'discount_redemptions',
  'discount_segments',
  'discount_targets',
  'draft_orders',
  'email_messages',
  'sender_domains',
  'form_submissions',
  'inventory_levels',
  'inventory_movements',
  'inventory_reservations',
  'low_stock_notices',
  'media_storage_usage',
  'menu_items',
  'metafield_values',
  'notification_preferences',
  'notification_templates',
  'order_events',
  'pages',
  'payment_notifications',
  'policies',
  'preview_links',
  'product_feeds',
  'product_media',
  'product_options',
  'product_ratings',
  'redirects',
  'review_requests',
  'reviews',
  'sample_records',
  'search_index_queue',
  'shipping_rates',
  'store_counters',
  'store_settings',
  'tax_rates',
  'theme_revisions',
  'theme_templates',
  'blogs',
  'carts',
  'collections',
  'customer_segments',
  'discounts',
  'locations',
  'menus',
  'metafield_definitions',
  'product_variants',
  'shipping_zones',
  'theme_instances',
  'customers',
  'media',
  'products',
] as const);

/**
 * What tax and commercial law has a merchant keep: orders, payments and invoices, for ten years.
 * Without the credentials of the providers and without what only the storefront used.
 */
export const FINANCIAL_TABLES = Object.freeze([
  'invoices',
  'refund_lines',
  'refunds',
  'transactions',
  'payment_sessions',
  'payment_provider_configs',
  'fulfillment_lines',
  'fulfillments',
  'order_tax_lines',
  'order_discount_lines',
  'order_shipping_lines',
  'order_lines',
  'orders',
] as const);

/** Expire by themselves, a month at a time: who did what stays known for their 24 months. */
export const EXPIRING_TABLES = Object.freeze(['audit_logs'] as const);

/** The store's rows in the control plane; its own roles go after the members who hold them. */
export const DELETED_PLATFORM_TABLES = Object.freeze([
  'domains',
  'entitlement_overrides',
  'impersonations',
  'invitations',
  'publishable_keys',
  'store_members',
  'roles',
  'subscriptions',
  'onboarding_emails',
] as const);
