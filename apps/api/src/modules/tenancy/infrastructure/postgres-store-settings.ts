// The settings row of a store (`tenant.store_settings`, data model §7) through a tenant
// repository of the current unit of work, so the store filter and row-level security apply.
// A change is written only while the row has the version the caller read (data model §2).
import { storeSettings } from '@sb/db';
import { and, eq, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  CheckoutSettingsRecord,
  CustomerAccountsRecord,
  GeneralSettingsRecord,
  NotificationSettingsRecord,
  StorefrontSettingsRecord,
  StoreSettingsRepository,
  TaxSettingsRecord,
  InvoiceSettingsRecord,
  ReviewSettingsRecord,
  TrackingSettingsRecord,
} from '../application/ports.ts';
import {
  type NotificationDocument,
  readNotificationDocument,
} from '../domain/notification-settings.ts';
import { type CheckoutDocument, readCheckoutDocument } from '../domain/checkout-settings.ts';
import { type GeneralDocument, readGeneralDocument } from '../domain/general-settings.ts';
import { type InvoiceDocument, readInvoiceDocument } from '../domain/invoice-settings.ts';
import { readReviewDocument, type ReviewDocument } from '../domain/review-settings.ts';
import { readTrackingDocument, type TrackingDocument } from '../domain/tracking-settings.ts';

const generalColumns = {
  general: storeSettings.general,
  weightUnit: storeSettings.weightUnit,
  orderNumberPrefix: storeSettings.orderNumberPrefix,
  orderNumberSuffix: storeSettings.orderNumberSuffix,
  version: storeSettings.version,
};

interface GeneralRow {
  readonly general: unknown;
  readonly weightUnit: GeneralSettingsRecord['weightUnit'];
  readonly orderNumberPrefix: string;
  readonly orderNumberSuffix: string;
  readonly version: number;
}

function recordOf(row: GeneralRow): GeneralSettingsRecord {
  return {
    ...readGeneralDocument(row.general, row.weightUnit),
    weightUnit: row.weightUnit,
    orderNumberPrefix: row.orderNumberPrefix,
    orderNumberSuffix: row.orderNumberSuffix,
    version: row.version,
  };
}

const customerAccountsColumns = {
  document: storeSettings.customerAccounts,
  version: storeSettings.version,
};

const notificationColumns = {
  document: storeSettings.notifications,
  version: storeSettings.version,
};

const checkoutColumns = {
  document: storeSettings.checkout,
  version: storeSettings.version,
};

const trackingColumns = {
  document: storeSettings.tracking,
  version: storeSettings.version,
};

const invoiceColumns = {
  document: storeSettings.invoices,
  version: storeSettings.version,
};

const reviewColumns = {
  document: storeSettings.reviews,
  version: storeSettings.version,
};

const taxColumns = {
  pricesIncludeTax: storeSettings.pricesIncludeTax,
  taxShipping: storeSettings.taxShipping,
  version: storeSettings.version,
};

const storefrontColumns = {
  document: storeSettings.seo,
  isPasswordEnabled: storeSettings.storefrontPasswordEnabled,
  passwordHash: storeSettings.storefrontPasswordHash,
  version: storeSettings.version,
};

function storefrontOf({
  document,
  ...row
}: {
  readonly document: unknown;
  readonly isPasswordEnabled: boolean;
  readonly passwordHash: string | null;
  readonly version: number;
}): StorefrontSettingsRecord {
  const seo: Record<string, unknown> =
    typeof document === 'object' && document !== null ? { ...document } : {};
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return { ...row, homeTitle: text(seo.homeTitle), homeDescription: text(seo.homeDescription) };
}

/** Accounts are on until the merchant turns them off. */
function customerAccountsOf(row: {
  readonly document: unknown;
  readonly version: number;
}): CustomerAccountsRecord {
  const { document } = row;
  const off =
    typeof document === 'object' &&
    document !== null &&
    'enabled' in document &&
    document.enabled === false;
  return { enabled: !off, version: row.version };
}

function notificationsOf(row: {
  readonly document: unknown;
  readonly version: number;
}): NotificationSettingsRecord {
  return { ...readNotificationDocument(row.document), version: row.version };
}

class PostgresStoreSettingsRepository extends TenantRepository implements StoreSettingsRepository {
  async readGeneral(): Promise<GeneralSettingsRecord | null> {
    const [row] = await this.tx
      .select(generalColumns)
      .from(storeSettings)
      .where(this.ofStore(storeSettings.storeId));
    return row === undefined ? null : recordOf(row);
  }

  async writeGeneral(
    settings: Omit<GeneralSettingsRecord, 'version'>,
    expectedVersion: number,
    now: Date,
  ): Promise<GeneralSettingsRecord | null> {
    const document: GeneralDocument = {
      contactEmail: settings.contactEmail,
      legalName: settings.legalName,
      address: settings.address,
      unitSystem: settings.unitSystem,
    };
    const [row] = await this.tx
      .update(storeSettings)
      .set({
        // Merged, so that keys a later phase adds to the document are kept.
        general: sql`${storeSettings.general} || ${JSON.stringify(document)}::jsonb`,
        weightUnit: settings.weightUnit,
        orderNumberPrefix: settings.orderNumberPrefix,
        orderNumberSuffix: settings.orderNumberSuffix,
        version: sql`${storeSettings.version} + 1`,
        updatedAt: now,
      })
      .where(and(this.ofStore(storeSettings.storeId), eq(storeSettings.version, expectedVersion)))
      .returning(generalColumns);
    return row === undefined ? null : recordOf(row);
  }

  async readCustomerAccounts(): Promise<CustomerAccountsRecord | null> {
    const [row] = await this.tx
      .select(customerAccountsColumns)
      .from(storeSettings)
      .where(this.ofStore(storeSettings.storeId));
    return row === undefined ? null : customerAccountsOf(row);
  }

  async writeCustomerAccounts(
    { enabled }: Omit<CustomerAccountsRecord, 'version'>,
    expectedVersion: number,
    now: Date,
  ): Promise<CustomerAccountsRecord | null> {
    const [row] = await this.tx
      .update(storeSettings)
      .set({
        // Merged, so that keys a later phase adds to the document are kept.
        customerAccounts: sql`${storeSettings.customerAccounts} || ${JSON.stringify({ enabled })}::jsonb`,
        version: sql`${storeSettings.version} + 1`,
        updatedAt: now,
      })
      .where(and(this.ofStore(storeSettings.storeId), eq(storeSettings.version, expectedVersion)))
      .returning(customerAccountsColumns);
    return row === undefined ? null : customerAccountsOf(row);
  }

  async readNotifications(): Promise<NotificationSettingsRecord | null> {
    const [row] = await this.tx
      .select(notificationColumns)
      .from(storeSettings)
      .where(this.ofStore(storeSettings.storeId));
    return row === undefined ? null : notificationsOf(row);
  }

  async writeNotifications(
    { senderName, logoId, color, footer }: NotificationDocument,
    expectedVersion: number,
    now: Date,
  ): Promise<NotificationSettingsRecord | null> {
    const [row] = await this.tx
      .update(storeSettings)
      .set({
        // Merged, so that keys a later phase adds to the document are kept.
        notifications: sql`${storeSettings.notifications} || ${JSON.stringify({ senderName, logoId, color, footer })}::jsonb`,
        version: sql`${storeSettings.version} + 1`,
        updatedAt: now,
      })
      .where(and(this.ofStore(storeSettings.storeId), eq(storeSettings.version, expectedVersion)))
      .returning(notificationColumns);
    return row === undefined ? null : notificationsOf(row);
  }

  async readStorefront(): Promise<StorefrontSettingsRecord | null> {
    const [row] = await this.tx
      .select(storefrontColumns)
      .from(storeSettings)
      .where(this.ofStore(storeSettings.storeId));
    return row === undefined ? null : storefrontOf(row);
  }

  async writeStorefront(
    {
      homeTitle,
      homeDescription,
      isPasswordEnabled,
      passwordHash,
    }: Omit<StorefrontSettingsRecord, 'version'>,
    expectedVersion: number,
    now: Date,
  ): Promise<StorefrontSettingsRecord | null> {
    const [row] = await this.tx
      .update(storeSettings)
      .set({
        // Merged, so that keys a later phase adds to the document are kept.
        seo: sql`${storeSettings.seo} || ${JSON.stringify({ homeTitle, homeDescription })}::jsonb`,
        storefrontPasswordEnabled: isPasswordEnabled,
        storefrontPasswordHash: passwordHash,
        version: sql`${storeSettings.version} + 1`,
        updatedAt: now,
      })
      .where(and(this.ofStore(storeSettings.storeId), eq(storeSettings.version, expectedVersion)))
      .returning(storefrontColumns);
    return row === undefined ? null : storefrontOf(row);
  }

  async openStorefront(now: Date): Promise<void> {
    await this.tx
      .update(storeSettings)
      .set({
        storefrontPasswordEnabled: false,
        version: sql`${storeSettings.version} + 1`,
        updatedAt: now,
      })
      .where(this.ofStore(storeSettings.storeId));
  }

  async readCheckout(): Promise<CheckoutSettingsRecord | null> {
    const [row] = await this.tx
      .select(checkoutColumns)
      .from(storeSettings)
      .where(this.ofStore(storeSettings.storeId));
    return row === undefined
      ? null
      : { ...readCheckoutDocument(row.document), version: row.version };
  }

  async writeCheckout(
    settings: CheckoutDocument,
    expectedVersion: number,
    now: Date,
  ): Promise<CheckoutSettingsRecord | null> {
    const [row] = await this.tx
      .update(storeSettings)
      .set({
        // Merged, so that keys a later phase adds to the document are kept.
        checkout: sql`${storeSettings.checkout} || ${JSON.stringify(settings)}::jsonb`,
        version: sql`${storeSettings.version} + 1`,
        updatedAt: now,
      })
      .where(and(this.ofStore(storeSettings.storeId), eq(storeSettings.version, expectedVersion)))
      .returning(checkoutColumns);
    return row === undefined
      ? null
      : { ...readCheckoutDocument(row.document), version: row.version };
  }

  async readTracking(): Promise<TrackingSettingsRecord | null> {
    const [row] = await this.tx
      .select(trackingColumns)
      .from(storeSettings)
      .where(this.ofStore(storeSettings.storeId));
    return row === undefined
      ? null
      : { ...readTrackingDocument(row.document), version: row.version };
  }

  async writeTracking(
    settings: TrackingDocument,
    expectedVersion: number,
    now: Date,
  ): Promise<TrackingSettingsRecord | null> {
    const [row] = await this.tx
      .update(storeSettings)
      .set({
        // Merged, so that keys a later phase adds to the document are kept.
        tracking: sql`${storeSettings.tracking} || ${JSON.stringify(settings)}::jsonb`,
        version: sql`${storeSettings.version} + 1`,
        updatedAt: now,
      })
      .where(and(this.ofStore(storeSettings.storeId), eq(storeSettings.version, expectedVersion)))
      .returning(trackingColumns);
    return row === undefined
      ? null
      : { ...readTrackingDocument(row.document), version: row.version };
  }

  async readInvoices(): Promise<InvoiceSettingsRecord | null> {
    const [row] = await this.tx
      .select(invoiceColumns)
      .from(storeSettings)
      .where(this.ofStore(storeSettings.storeId));
    return row === undefined
      ? null
      : { ...readInvoiceDocument(row.document), version: row.version };
  }

  async writeInvoices(
    settings: InvoiceDocument,
    expectedVersion: number,
    now: Date,
  ): Promise<InvoiceSettingsRecord | null> {
    const [row] = await this.tx
      .update(storeSettings)
      .set({
        // Merged, so that keys a later phase adds to the document are kept.
        invoices: sql`${storeSettings.invoices} || ${JSON.stringify(settings)}::jsonb`,
        version: sql`${storeSettings.version} + 1`,
        updatedAt: now,
      })
      .where(and(this.ofStore(storeSettings.storeId), eq(storeSettings.version, expectedVersion)))
      .returning(invoiceColumns);
    return row === undefined
      ? null
      : { ...readInvoiceDocument(row.document), version: row.version };
  }

  async readReviews(): Promise<ReviewSettingsRecord | null> {
    const [row] = await this.tx
      .select(reviewColumns)
      .from(storeSettings)
      .where(this.ofStore(storeSettings.storeId));
    return row === undefined ? null : { ...readReviewDocument(row.document), version: row.version };
  }

  async writeReviews(
    settings: ReviewDocument,
    expectedVersion: number,
    now: Date,
  ): Promise<ReviewSettingsRecord | null> {
    const [row] = await this.tx
      .update(storeSettings)
      .set({
        // Merged, so that keys a later phase adds to the document are kept.
        reviews: sql`${storeSettings.reviews} || ${JSON.stringify(settings)}::jsonb`,
        version: sql`${storeSettings.version} + 1`,
        updatedAt: now,
      })
      .where(and(this.ofStore(storeSettings.storeId), eq(storeSettings.version, expectedVersion)))
      .returning(reviewColumns);
    return row === undefined ? null : { ...readReviewDocument(row.document), version: row.version };
  }

  async readTaxes(): Promise<TaxSettingsRecord | null> {
    const [row] = await this.tx
      .select(taxColumns)
      .from(storeSettings)
      .where(this.ofStore(storeSettings.storeId));
    return row ?? null;
  }

  async writeTaxes(
    { pricesIncludeTax, taxShipping }: Omit<TaxSettingsRecord, 'version'>,
    expectedVersion: number,
    now: Date,
  ): Promise<TaxSettingsRecord | null> {
    const [row] = await this.tx
      .update(storeSettings)
      .set({
        pricesIncludeTax,
        taxShipping,
        version: sql`${storeSettings.version} + 1`,
        updatedAt: now,
      })
      .where(and(this.ofStore(storeSettings.storeId), eq(storeSettings.version, expectedVersion)))
      .returning(taxColumns);
    return row ?? null;
  }

  async touch(now: Date): Promise<void> {
    await this.tx
      .update(storeSettings)
      .set({ version: sql`${storeSettings.version} + 1`, updatedAt: now })
      .where(this.ofStore(storeSettings.storeId));
  }
}

/** The settings repository of the current unit's store; outside a unit it throws. */
export function storeSettingsOf(units: UnitOfWork): () => StoreSettingsRepository {
  return () => new PostgresStoreSettingsRepository(units.scope);
}
