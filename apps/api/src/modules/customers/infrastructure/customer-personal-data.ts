// What the customers module itself holds of a person (P7.6.1): the customer, their addresses and
// timeline, the codes and sessions of their sign-ins. The row of the customer stays, without
// anything of the person, for the orders that refer to it.
import type { Clock } from '@sb/core';
import {
  customerAddresses,
  customerAuthCodes,
  customerEvents,
  customers,
  customerSessions,
} from '@sb/db';
import { and, asc, eq } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { DataSubject, PersonalDataHolder } from '../application/personal-data.ts';

class Customers extends TenantRepository {
  async read({ customerId }: DataSubject): Promise<readonly Record<string, unknown>[]> {
    const rows = await this.tx
      .select({
        email: customers.email,
        firstName: customers.firstName,
        lastName: customers.lastName,
        phone: customers.phone,
        locale: customers.locale,
        state: customers.state,
        acceptsMarketing: customers.acceptsEmailMarketing,
        marketingAnsweredAt: customers.marketingConsentAt,
        marketingAnsweredThrough: customers.marketingConsentSource,
        tags: customers.tags,
        note: customers.note,
        createdAt: customers.createdAt,
      })
      .from(customers)
      .where(and(this.ofStore(customers.storeId), eq(customers.id, customerId)));
    const addresses = await this.tx
      .select({
        firstName: customerAddresses.firstName,
        lastName: customerAddresses.lastName,
        company: customerAddresses.company,
        address1: customerAddresses.address1,
        address2: customerAddresses.address2,
        city: customerAddresses.city,
        regionCode: customerAddresses.regionCode,
        postalCode: customerAddresses.postalCode,
        countryCode: customerAddresses.countryCode,
        phone: customerAddresses.phone,
      })
      .from(customerAddresses)
      .where(
        and(this.ofStore(customerAddresses.storeId), eq(customerAddresses.customerId, customerId)),
      )
      .orderBy(asc(customerAddresses.createdAt), asc(customerAddresses.id));
    const timeline = await this.tx
      .select({
        type: customerEvents.type,
        message: customerEvents.message,
        at: customerEvents.createdAt,
      })
      .from(customerEvents)
      .where(and(this.ofStore(customerEvents.storeId), eq(customerEvents.customerId, customerId)))
      .orderBy(asc(customerEvents.createdAt), asc(customerEvents.id));
    const signIns = await this.tx
      .select({
        at: customerSessions.createdAt,
        ip: customerSessions.ip,
        browser: customerSessions.userAgent,
      })
      .from(customerSessions)
      .where(
        and(this.ofStore(customerSessions.storeId), eq(customerSessions.customerId, customerId)),
      )
      .orderBy(asc(customerSessions.createdAt), asc(customerSessions.id));
    return rows.map((customer) => ({ ...customer, addresses, timeline, signIns }));
  }

  async erase({ customerId, email }: DataSubject, now: Date): Promise<void> {
    for (const table of [customerAddresses, customerEvents, customerSessions]) {
      await this.tx
        .delete(table)
        .where(and(this.ofStore(table.storeId), eq(table.customerId, customerId)));
    }
    await this.tx
      .delete(customerAuthCodes)
      .where(and(this.ofStore(customerAuthCodes.storeId), eq(customerAuthCodes.email, email)));
    await this.tx
      .update(customers)
      .set({
        state: 'erased',
        email: null,
        phone: null,
        firstName: '',
        lastName: '',
        locale: null,
        acceptsEmailMarketing: false,
        marketingConsentAt: null,
        marketingConsentSource: null,
        tags: [],
        note: '',
        ordersCount: 0,
        totalSpentAmount: 0,
        lastOrderAt: null,
        updatedAt: now,
      })
      .where(and(this.ofStore(customers.storeId), eq(customers.id, customerId)));
  }
}

export function customerPersonalData(units: UnitOfWork, clock: Clock): PersonalDataHolder {
  return {
    read: (subject) => new Customers(units.scope).read(subject),
    erase: (subject) => new Customers(units.scope).erase(subject, clock.now()),
  };
}
