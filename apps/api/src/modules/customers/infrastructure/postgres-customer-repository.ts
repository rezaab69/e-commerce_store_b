// `tenant.customers` and `tenant.customer_addresses` (data model §5), in the open unit of work of a
// store. An erased customer is kept for the orders that refer to it, and is never found here.
import type { Uuid } from '@sb/core';
import { customerAddresses, customers } from '@sb/db';
import { and, asc, desc, eq, ne, or, sql } from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  AddressFields,
  AddressRecord,
  CustomerListQuery,
  CustomerRecord,
  CustomerRepository,
  OrderTotals,
} from '../application/ports.ts';

const LISTED = ne(customers.state, 'erased');

function customerOf(row: typeof customers.$inferSelect): CustomerRecord {
  return {
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: row.id as Uuid,
    email: row.email,
    phone: row.phone ?? '',
    firstName: row.firstName,
    lastName: row.lastName,
    locale: row.locale,
    state: row.state,
    consent: {
      accepted: row.acceptsEmailMarketing,
      changedAt: row.marketingConsentAt,
      source: row.marketingConsentSource,
    },
    tags: row.tags,
    note: row.note,
    ordersCount: row.ordersCount,
    totalSpentAmount: row.totalSpentAmount,
    lastOrderAt: row.lastOrderAt,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** What a change of a customer may write; the orders' aggregates are not among it. */
function writableOf(customer: CustomerRecord) {
  return {
    email: customer.email,
    phone: customer.phone === '' ? null : customer.phone,
    firstName: customer.firstName,
    lastName: customer.lastName,
    locale: customer.locale,
    state: customer.state,
    acceptsEmailMarketing: customer.consent.accepted,
    marketingConsentAt: customer.consent.changedAt,
    marketingConsentSource: customer.consent.source,
    tags: [...customer.tags],
    note: customer.note,
    version: customer.version,
    updatedAt: customer.updatedAt,
  };
}

function fieldsOf(address: AddressFields): AddressFields {
  return {
    firstName: address.firstName,
    lastName: address.lastName,
    company: address.company,
    address1: address.address1,
    address2: address.address2,
    city: address.city,
    regionCode: address.regionCode,
    postalCode: address.postalCode,
    countryCode: address.countryCode,
    phone: address.phone,
  };
}

/** A `LIKE` pattern that finds `text` anywhere: `%`, `_` and `\` in it match themselves. */
function containing(text: string): string {
  return `%${text.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`;
}

class PostgresCustomerRepository extends TenantRepository implements CustomerRepository {
  async list(query: CustomerListQuery): Promise<readonly CustomerRecord[]> {
    const { field, direction } = query.sort;
    const sort = [field === 'createdAt' ? customers.createdAt : customers.updatedAt, customers.id];
    const pattern = query.search === null ? null : containing(query.search);
    const rows = await this.tx
      .select()
      .from(customers)
      .where(
        and(
          this.ofStore(customers.storeId),
          LISTED,
          keysetAfter(
            sort,
            direction,
            query.after === null ? null : [query.after.value, query.after.id],
          ),
          pattern === null
            ? undefined
            : or(
                sql`${customers.email}::text ilike ${pattern}`,
                sql`${customers.firstName} || ' ' || ${customers.lastName} ilike ${pattern}`,
                sql`${customers.phone} ilike ${pattern}`,
              ),
          query.state === null ? undefined : eq(customers.state, query.state),
        ),
      )
      .orderBy(...keysetOrder(sort, direction))
      .limit(query.limit);
    return rows.map(customerOf);
  }

  async find(id: Uuid, { lock }: { readonly lock: boolean }): Promise<CustomerRecord | null> {
    const query = this.tx
      .select()
      .from(customers)
      .where(and(this.ofStore(customers.storeId), eq(customers.id, id), LISTED));
    const [row] = lock ? await query.for('update') : await query;
    return row === undefined ? null : customerOf(row);
  }

  async findByEmail(email: string): Promise<CustomerRecord | null> {
    const [row] = await this.tx
      .select()
      .from(customers)
      .where(and(this.ofStore(customers.storeId), eq(customers.email, email)))
      .for('update');
    return row === undefined ? null : customerOf(row);
  }

  async insert(customer: CustomerRecord): Promise<boolean> {
    const inserted = await this.tx
      .insert(customers)
      .values({
        ...writableOf(customer),
        id: customer.id,
        storeId: this.storeId,
        createdAt: customer.createdAt,
      })
      .onConflictDoNothing({ target: [customers.storeId, customers.email] })
      .returning({ id: customers.id });
    return inserted.length === 1;
  }

  async update(customer: CustomerRecord): Promise<boolean> {
    if (customer.email !== null) {
      const [other] = await this.tx
        .select({ id: customers.id })
        .from(customers)
        .where(
          and(
            this.ofStore(customers.storeId),
            eq(customers.email, customer.email),
            ne(customers.id, customer.id),
          ),
        );
      if (other !== undefined) return false;
    }
    try {
      // A savepoint: a customer who takes the email at this very moment fails only this statement.
      await this.tx.transaction(async (savepoint) => {
        await savepoint
          .update(customers)
          .set(writableOf(customer))
          .where(and(this.ofStore(customers.storeId), eq(customers.id, customer.id)));
      });
      return true;
    } catch (error) {
      if (violates(error, 'customers_store_id_email_key')) return false;
      throw error;
    }
  }

  async setOrderTotals(id: Uuid, totals: OrderTotals): Promise<void> {
    await this.tx
      .update(customers)
      .set({ ...totals })
      .where(and(this.ofStore(customers.storeId), eq(customers.id, id)));
  }

  async addresses(customerId: Uuid): Promise<readonly AddressRecord[]> {
    const rows = await this.tx
      .select()
      .from(customerAddresses)
      .where(
        and(this.ofStore(customerAddresses.storeId), eq(customerAddresses.customerId, customerId)),
      )
      .orderBy(
        desc(customerAddresses.isDefault),
        asc(customerAddresses.createdAt),
        asc(customerAddresses.id),
      );
    return rows.map((row) => ({
      ...fieldsOf(row),
      id: row.id as Uuid,
      isDefault: row.isDefault,
      createdAt: row.createdAt,
    }));
  }

  async insertAddress(customerId: Uuid, address: AddressRecord): Promise<void> {
    await this.tx.insert(customerAddresses).values({
      ...fieldsOf(address),
      id: address.id,
      storeId: this.storeId,
      customerId,
      isDefault: address.isDefault,
      createdAt: address.createdAt,
      updatedAt: address.createdAt,
    });
  }

  async updateAddress(id: Uuid, address: AddressFields, now: Date): Promise<void> {
    await this.tx
      .update(customerAddresses)
      .set({ ...fieldsOf(address), updatedAt: now })
      .where(and(this.ofStore(customerAddresses.storeId), eq(customerAddresses.id, id)));
  }

  async setDefaultAddress(customerId: Uuid, id: Uuid, now: Date): Promise<void> {
    const own = and(
      this.ofStore(customerAddresses.storeId),
      eq(customerAddresses.customerId, customerId),
    );
    // The former default first: at no moment may a customer have two.
    await this.tx
      .update(customerAddresses)
      .set({ isDefault: false, updatedAt: now })
      .where(and(own, eq(customerAddresses.isDefault, true), ne(customerAddresses.id, id)));
    await this.tx
      .update(customerAddresses)
      .set({ isDefault: true, updatedAt: now })
      .where(and(own, eq(customerAddresses.id, id)));
  }

  async deleteAddress(id: Uuid): Promise<void> {
    await this.tx
      .delete(customerAddresses)
      .where(and(this.ofStore(customerAddresses.storeId), eq(customerAddresses.id, id)));
  }
}

/** Whether `error` (or what it wraps) is a violation of the unique constraint `name`. */
function violates(error: unknown, name: string): boolean {
  if (!(error instanceof Error)) return false;
  if ('code' in error && error.code === '23505' && 'constraint' in error) {
    return error.constraint === name;
  }
  return violates(error.cause, name);
}

export function customerRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => CustomerRepository {
  return () => new PostgresCustomerRepository(units.scope);
}
