// `tenant.invoices` (data model §8): the number and the date an order's invoice got the first time.
import type { Uuid } from '@sb/core';
import { invoices } from '@sb/db';
import { and, eq } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { InvoiceRecord, InvoiceRepository } from '../application/documents.ts';

class PostgresInvoices extends TenantRepository implements InvoiceRepository {
  async ofOrder(orderId: Uuid): Promise<InvoiceRecord | null> {
    const [row] = await this.tx
      .select()
      .from(invoices)
      .where(and(this.ofStore(invoices.storeId), eq(invoices.orderId, orderId)));
    if (row === undefined) return null;
    const { number, name, issuedAt } = row;
    // Verified boundary: identifiers are the UUIDs the database holds.
    return { id: row.id as Uuid, orderId, number, name, issuedAt };
  }

  async insert(invoice: InvoiceRecord): Promise<void> {
    await this.tx.insert(invoices).values({ ...invoice, storeId: this.storeId });
  }
}

export function invoicesOf(units: Pick<UnitOfWork, 'scope'>): () => InvoiceRepository {
  return () => new PostgresInvoices(units.scope);
}
