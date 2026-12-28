import type { Type } from '@nestjs/common';

// The business modules of the API (system architecture §6.1), registered with the HTTP
// application. `pnpm gen:module <name>` adds an import after the first marker and an entry after
// the second; keep both markers.
// gen:module imports
import { WebhooksModule } from './webhooks/index.ts';
import { AppsModule } from './apps/index.ts';
import { MetafieldsModule } from './metafields/index.ts';
import { ReviewsModule } from './reviews/index.ts';
import { AnalyticsModule } from './analytics/index.ts';
import { NotificationsModule } from './notifications/index.ts';
import { CheckoutModule } from './checkout/index.ts';
import { OrdersModule } from './orders/index.ts';
import { PaymentsModule } from './payments/index.ts';
import { DiscountsModule } from './discounts/index.ts';
import { TaxModule } from './tax/index.ts';
import { ShippingModule } from './shipping/index.ts';
import { CustomersModule } from './customers/index.ts';
import { CartModule } from './cart/index.ts';
import { ContentModule } from './content/index.ts';
import { StorefrontModule } from './storefront/index.ts';
import { ThemesModule } from './themes/index.ts';
import { BulkModule } from './bulk/index.ts';
import { SearchModule } from './search/index.ts';
import { InventoryModule } from './inventory/index.ts';
import { CatalogModule } from './catalog/index.ts';
import { MediaModule } from './media/index.ts';
import { PlatformModule } from './platform/index.ts';
import { BillingApiModule } from './billing/index.ts';
import { DomainsModule } from './domains/index.ts';
import { AuditModule } from './audit/index.ts';
import { TenancyModule } from './tenancy/index.ts';
import { IdentityModule } from './identity/index.ts';

export const BUSINESS_MODULES: readonly Type[] = [
  // gen:module entries
  WebhooksModule,
  AppsModule,
  MetafieldsModule,
  ReviewsModule,
  AnalyticsModule,
  NotificationsModule,
  CheckoutModule,
  OrdersModule,
  PaymentsModule,
  DiscountsModule,
  TaxModule,
  ShippingModule,
  CustomersModule,
  CartModule,
  ContentModule,
  StorefrontModule,
  ThemesModule,
  BulkModule,
  SearchModule,
  InventoryModule,
  CatalogModule,
  MediaModule,
  PlatformModule,
  BillingApiModule,
  DomainsModule,
  AuditModule,
  TenancyModule,
  IdentityModule,
];
