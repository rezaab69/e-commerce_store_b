import { configDefaults, defineConfig } from 'vitest/config';

// Unit tests: no backing service is needed. Vite's Oxc transformer compiles the decorators and
// emits their metadata, which dependency injection needs, because tsconfig.json enables it.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: [
      ...configDefaults.exclude,
      'src/**/*.int.test.ts',
      // Against the providers' own servers: vitest.sandbox.config.ts.
      'src/**/*.sandbox.test.ts',
    ],
    // Tests run with telemetry, as the processes do.
    setupFiles: ['reflect-metadata', 'test/telemetry-setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      exclude: [
        'src/**/*.test.ts',
        // The modules' READMEs and sample files are not code.
        'src/**/*.md',
        'src/**/*.csv',
        // Entry points: they wire real connections and signals; the integration tests and
        // `pnpm dev` run them.
        'src/main.ts',
        'src/worker.ts',
        'src/telemetry.ts',
        'src/runtime/lifecycle/startup.ts',
        // Adapters of real connections, covered by the integration tests.
        'src/runtime/database/**',
        'src/runtime/valkey/**',
        'src/runtime/events/delivery-store.ts',
        'src/system/system.module.ts',
        // The platform CLI's database side (platform-cli.int.test.ts, collections.int.test.ts,
        // search.int.test.ts); its
        // command is unit-tested.
        'src/system/platform-cli.ts',
        'src/system/platform-directory.ts',
        'src/system/staff-repository.ts',
        'src/system/store-status.ts',
        'src/system/collection-rebuild.ts',
        'src/system/search-reindex.ts',
        // The media module's database, and the object storage it shares with the bulk module
        // (media.int.test.ts, bulk.int.test.ts).
        'src/modules/media/infrastructure/postgres-media-repository.ts',
        'src/runtime/storage/s3-object-storage.ts',
        // The catalog's database (catalog.int.test.ts, catalog-performance.int.test.ts,
        // collections.int.test.ts, storefront.int.test.ts).
        'src/modules/catalog/infrastructure/postgres-product-repository.ts',
        'src/modules/catalog/infrastructure/postgres-collection-repository.ts',
        'src/modules/catalog/infrastructure/catalog-products.ts',
        'src/modules/catalog/infrastructure/storefront-catalog.ts',
        // The storefront module's database (storefront.int.test.ts).
        'src/modules/storefront/infrastructure/postgres-publishable-keys.ts',
        // The search module's engine and queue table (search.int.test.ts).
        'src/modules/search/infrastructure/meilisearch-engine.ts',
        'src/modules/search/infrastructure/postgres-index-queue.ts',
        // The customers module's database (customers.int.test.ts, isolation.int.test.ts).
        'src/modules/customers/infrastructure/postgres-customer-repository.ts',
        // The shipping and tax modules' databases (shipping-tax.int.test.ts).
        'src/modules/shipping/infrastructure/postgres-shipping-repository.ts',
        'src/modules/tax/infrastructure/postgres-tax-rate-repository.ts',
        'src/modules/customers/infrastructure/postgres-sign-in-repository.ts',
        // The discounts module's database (discounts.int.test.ts).
        'src/modules/discounts/infrastructure/postgres-discount-code-repository.ts',
        'src/modules/discounts/infrastructure/postgres-discount-repository.ts',
        // The payments module's database and wiring to the queue (payments.int.test.ts).
        'src/modules/payments/infrastructure/postgres-payment-repositories.ts',
        // The content module's documents and redirects (pages.int.test.ts, isolation.int.test.ts).
        'src/modules/content/infrastructure/postgres-pages.ts',
        'src/modules/content/infrastructure/postgres-redirects.ts',
        // The domains module's database (domains.int.test.ts).
        'src/modules/domains/infrastructure/postgres-custom-domains.ts',
        // The databases of Phase 6: segments (segments.int.test.ts), custom data, reviews and
        // delivery options (catalog-enrichment.int.test.ts, order-operations.int.test.ts), visits and
        // consent (analytics.int.test.ts, tracking.int.test.ts), abandoned carts, draft orders,
        // invoices, order reports and product feeds.
        'src/modules/customers/infrastructure/postgres-segment-repository.ts',
        'src/modules/customers/infrastructure/segment-conditions.ts',
        'src/modules/metafields/infrastructure/postgres-metafields.ts',
        'src/modules/reviews/infrastructure/postgres-reviews.ts',
        'src/modules/shipping/infrastructure/postgres-delivery-options.ts',
        'src/modules/analytics/infrastructure/postgres-analytics-store.ts',
        'src/modules/analytics/infrastructure/postgres-consent-records.ts',
        'src/modules/analytics/infrastructure/valkey-visit-sessions.ts',
        'src/modules/cart/infrastructure/postgres-abandoned-carts.ts',
        'src/modules/checkout/infrastructure/postgres-draft-orders.ts',
        'src/modules/orders/infrastructure/order-lookups.ts',
        'src/modules/orders/infrastructure/postgres-invoices.ts',
        'src/modules/orders/infrastructure/postgres-order-reports.ts',
        'src/modules/storefront/infrastructure/postgres-product-feeds.ts',
        // The databases of Phase 7: plans, invoices and credit (plan-changes.int.test.ts and
        // subscription-billing.int.test.ts), the audit log (audit.int.test.ts), the platform
        // console (system/console/console.int.test.ts), the end of closed stores
        // (store-lifecycle.int.test.ts) and a lost second factor (platform-cli.int.test.ts).
        'src/modules/billing/infrastructure/postgres-billing-ledger.ts',
        'src/modules/billing/infrastructure/postgres-plan-catalog.ts',
        'src/modules/billing/infrastructure/postgres-staff-billing.ts',
        'src/modules/audit/infrastructure/postgres-audit-trail.ts',
        'src/modules/platform/infrastructure/postgres-staff-sessions.ts',
        'src/system/console/abuse-reports.ts',
        'src/system/console/app-reviews.ts',
        'src/system/console/theme-reviews.ts',
        'src/system/review-emails.ts',
        'src/system/console/console-directory.ts',
        'src/system/console/oversight.ts',
        'src/system/console/theme-shelf.ts',
        'src/system/platform-metrics.ts',
        // The onboarding emails and the announcements (onboarding.int.test.ts,
        // console.int.test.ts).
        'src/system/onboarding.ts',
        'src/system/announcements.ts',
        'src/system/funnel.ts',
        'src/system/second-factor-reset.ts',
        'src/system/store-deletion.ts',
        // Privacy (P7-WP6): what each module holds of a person (personal-data.int.test.ts), what a
        // store's archive reads (store-archive.int.test.ts), and retention (retention.int.test.ts).
        'src/modules/*/infrastructure/*-personal-data.ts',
        'src/runtime/database/personal-data-lock.ts',
        'src/system/retention.ts',
        // Trust and safety (P7-WP8): the signals of misuse (trust-signals.int.test.ts), new keys for
        // what is sealed (key-rotation.int.test.ts) and the stores' own sender addresses
        // (notifications.int.test.ts, key-rotation.int.test.ts).
        'src/system/trust-signals.ts',
        'src/system/key-rotation.ts',
        'src/modules/notifications/infrastructure/postgres-sender-domains.ts',
        // Saved views of the admin's lists (staff.int.test.ts, isolation.int.test.ts).
        'src/modules/tenancy/infrastructure/postgres-saved-views.ts',
        // Saved sections (themes.int.test.ts, isolation.int.test.ts).
        'src/modules/themes/infrastructure/postgres-saved-sections.ts',
        // API tokens and their usage (api-tokens.int.test.ts, isolation.int.test.ts).
        'src/modules/apps/infrastructure/postgres-api-tokens.ts',
        // Partner themes sent for review (partner-theme.int.test.ts, console.int.test.ts).
        'src/modules/themes/infrastructure/postgres-submissions.ts',
        // Apps, their installations and their tokens (apps.int.test.ts, isolation.int.test.ts).
        'src/modules/apps/infrastructure/postgres-apps.ts',
        'src/modules/apps/infrastructure/postgres-app-installations.ts',
        // Webhooks and their deliveries (webhooks.int.test.ts, isolation.int.test.ts).
        'src/modules/webhooks/infrastructure/postgres-webhooks.ts',
        // The bulk module's database (bulk.int.test.ts).
        'src/modules/bulk/infrastructure/postgres-bulk-repository.ts',
      ],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      // Testing strategy §4: at least 80% line coverage outside the money and domain code.
      thresholds: { branches: 80, functions: 80, lines: 80, statements: 80 },
    },
  },
});
