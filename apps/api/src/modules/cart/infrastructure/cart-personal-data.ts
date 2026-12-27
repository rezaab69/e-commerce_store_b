// What carts hold of a person (P7.6.1). A cart that became an order stays for its payment, without
// anything of the person; every other one goes, with a draft order that was made of it.
import { cartLines, carts } from '@sb/db';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { DataSubject, PersonalDataHolder } from '../../customers/index.ts';

class Carts extends TenantRepository {
  /** Of the account, or with the email at the checkout. */
  #of({ customerId, email }: DataSubject) {
    return and(
      this.ofStore(carts.storeId),
      or(eq(carts.customerId, customerId), sql`lower(${carts.email}) = lower(${email})`),
    );
  }

  async read(subject: DataSubject): Promise<readonly Record<string, unknown>[]> {
    const rows = await this.tx
      .select({
        id: carts.id,
        status: carts.status,
        email: carts.email,
        phone: carts.phone,
        shippingAddress: carts.shippingAddress,
        billingAddress: carts.billingAddress,
        note: carts.note,
        attributes: carts.attributes,
        createdAt: carts.createdAt,
        updatedAt: carts.updatedAt,
      })
      .from(carts)
      .where(this.#of(subject))
      .orderBy(asc(carts.createdAt), asc(carts.id));
    const lines = await this.tx
      .select({
        cartId: cartLines.cartId,
        product: cartLines.productTitle,
        variant: cartLines.variantTitle,
        quantity: cartLines.quantity,
        properties: cartLines.properties,
      })
      .from(cartLines)
      .where(
        and(
          this.ofStore(cartLines.storeId),
          inArray(
            cartLines.cartId,
            rows.map(({ id }) => id),
          ),
        ),
      )
      .orderBy(asc(cartLines.id));
    return rows.map(({ id, ...cart }) => ({
      ...cart,
      lines: lines.flatMap(({ cartId, ...line }) => (cartId === id ? [line] : [])),
    }));
  }

  /** Locks them: a payment that starts after this has to wait, and finds the cart gone. */
  async isPaying(subject: DataSubject): Promise<boolean> {
    const rows = await this.tx
      .select({ status: carts.status })
      .from(carts)
      .where(this.#of(subject))
      .orderBy(asc(carts.id))
      .for('update');
    return rows.some(({ status }) => status === 'locked');
  }

  async erase(subject: DataSubject): Promise<void> {
    await this.tx
      .delete(carts)
      .where(and(this.#of(subject), inArray(carts.status, ['active', 'expired'])));
    const finished = this.tx.select({ id: carts.id }).from(carts).where(this.#of(subject));
    await this.tx
      .update(cartLines)
      .set({ properties: [] })
      .where(and(this.ofStore(cartLines.storeId), inArray(cartLines.cartId, finished)));
    await this.tx
      .update(carts)
      .set({
        customerId: null,
        email: null,
        phone: null,
        shippingAddress: null,
        billingAddress: null,
        note: null,
        attributes: [],
        attribution: null,
        recoveryTokenHash: null,
      })
      .where(this.#of(subject));
  }
}

export function cartPersonalData(units: UnitOfWork): PersonalDataHolder {
  return {
    read: (subject) => new Carts(units.scope).read(subject),
    erase: (subject) => new Carts(units.scope).erase(subject),
    obstacle: async (subject) =>
      (await new Carts(units.scope).isPaying(subject)) ? 'payment_in_progress' : null,
  };
}
