// The customer of an order (CUS-001): whoever placed it is found by the account they were signed
// in to, else by their email, or becomes a customer of the store. In the order's own unit of work.
import type { Uuid } from '@sb/core';

import { answerConsent } from '../domain/customer.ts';
import { happeningsOf, type OrderHappening } from '../domain/timeline.ts';
import { newCustomer } from './customers.ts';
import type { CustomerDependencies, CustomerRecord, OrderTotals, TimelineEntry } from './ports.ts';

export interface OrderContact {
  /** The account the shopper was signed in to; `null` for a guest. */
  readonly customerId: Uuid | null;
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly phone: string;
  /** Whether they asked for marketing. Not asking withdraws nothing they agreed to before. */
  readonly acceptsMarketing: boolean;
  readonly locale: string;
}

export class OrderCustomers {
  readonly #deps: CustomerDependencies;

  constructor(deps: CustomerDependencies) {
    this.#deps = deps;
  }

  /**
   * A guest's order may name any email, so it only fills in what the store does not know of that
   * customer yet, and never replaces it.
   */
  async customerOf(contact: OrderContact): Promise<Uuid> {
    const now = this.#deps.clock.now();
    const customers = this.#deps.customers();
    const known =
      (contact.customerId === null
        ? null
        : await customers.find(contact.customerId, { lock: true })) ??
      (await customers.findByEmail(contact.email));
    if (known === null) {
      const created = this.#completed(
        newCustomer(this.#deps.ids.next(), contact.email, 'guest', now),
        contact,
        now,
      );
      if (await customers.insert(created)) {
        await this.#deps.events.record(
          'created',
          created.id,
          'shopper',
          now,
          happeningsOf(null, created),
        );
        return created.id;
      }
      // Created meanwhile, by another order or a sign-in: theirs is the customer now.
      return this.customerOf(contact);
    }
    const next = this.#completed(known, contact, now);
    if (next === known) return known.id;
    await customers.update({ ...next, version: known.version + 1, updatedAt: now });
    await this.#deps.events.record('updated', known.id, 'shopper', now, happeningsOf(known, next));
    return known.id;
  }

  /**
   * Keeps what the customer's orders add up to (P4.8.6). The customer is locked first and the
   * orders are counted after, so that of two events at once the later one counts what the earlier
   * one saw, and repeating either changes nothing. An erased customer keeps no totals.
   */
  async recount(customerId: Uuid, count: () => Promise<OrderTotals>): Promise<void> {
    const customers = this.#deps.customers();
    if ((await customers.find(customerId, { lock: true })) === null) return;
    await customers.setOrderTotals(customerId, await count());
  }

  /**
   * Writes an order's news into the timeline of its customer (CUS-004); `key` names the event, so
   * that one delivered again adds nothing.
   */
  async tell(
    customerId: Uuid,
    news: {
      readonly type: OrderHappening;
      readonly orderId: Uuid;
      readonly orderName: string;
      readonly key: string;
      readonly at: Date;
      readonly actor: TimelineEntry['actor'];
    },
  ): Promise<void> {
    const customers = this.#deps.customers();
    if ((await customers.find(customerId, { lock: false })) === null) return;
    const { type, orderId, orderName, key, at, actor } = news;
    await customers.insertEntry(
      customerId,
      {
        id: this.#deps.ids.next(),
        type,
        message: null,
        data: { orderId, orderName },
        actor,
        createdAt: at,
      },
      key,
    );
  }

  #completed(customer: CustomerRecord, contact: OrderContact, now: Date): CustomerRecord {
    const isNamed = customer.firstName !== '' || customer.lastName !== '';
    const consent = contact.acceptsMarketing
      ? answerConsent(customer.consent, true, 'checkout', now)
      : customer.consent;
    const next = {
      ...customer,
      firstName: isNamed ? customer.firstName : contact.firstName,
      lastName: isNamed ? customer.lastName : contact.lastName,
      phone: customer.phone === '' ? contact.phone : customer.phone,
      locale: customer.locale ?? contact.locale,
      consent,
    };
    const isSame =
      next.firstName === customer.firstName &&
      next.lastName === customer.lastName &&
      next.phone === customer.phone &&
      next.locale === customer.locale &&
      next.consent === customer.consent;
    return isSame ? customer : next;
  }
}
