// Sending one email of the log (P4.10.1, P4.10.3), in the worker: a short unit of work takes it and
// writes it from what the store and the order are now, the mail server is asked outside any unit,
// and another unit records the answer. An email is sent once: taking it keeps other workers away,
// and one that was sent is never taken again. Only a worker that stops between the server's answer
// and its record sends an email twice, with the same `Message-ID`.
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

import { EmailRefusedError, type EmailProvider } from '../../../runtime/email/email.ts';
import type { StoreStep } from '../../../runtime/queue/tenant-job.ts';
import type { ContactMessage } from '../../content/index.ts';
import type { IssuedCode } from '../../customers/index.ts';
import type { OrderNotice } from '../../orders/index.ts';
import { referenceOf } from '../domain/mail-report.ts';
import type { Notification } from './notification.ts';
import type { StoreLook } from '../domain/notification.ts';
import { sampleNotification } from './sample.ts';
import type { Claim, EmailRecord, NotificationDependencies } from './ports.ts';
import { audienceOf, emailLanguage, writeEmail, type WrittenEmail } from './rendering.ts';

export interface DeliveryDependencies extends Omit<
  NotificationDependencies,
  'requests' | 'preferences'
> {
  readonly provider: Pick<EmailProvider, 'name' | 'send'>;
  readonly orders: { find(orderId: Uuid): Promise<OrderNotice | null> };
  readonly codes: { issue(codeId: Uuid): Promise<IssuedCode | null> };
  /** The contact form's messages. */
  readonly messages: { find(id: Uuid): Promise<ContactMessage | null> };
  /** Where staff see an order. */
  readonly adminUrl: string;
}

export type DeliveryOutcome =
  | { readonly kind: 'sent' | 'refused' | 'skipped' | 'missing' }
  /** Another worker holds it. */
  | { readonly kind: 'busy'; readonly until: Date };

interface Store {
  readonly storeId: Uuid;
  readonly inStore: StoreStep;
}

/** How long a worker may take to send an email before another one takes over. */
const LEASE_MS = 2 * 60_000;
const ERROR_MAX_LENGTH = 500;

interface Ready {
  readonly kind: 'ready';
  readonly id: Uuid;
  readonly to: string;
  readonly written: WrittenEmail;
  readonly fromName: string;
  readonly replyTo: string | undefined;
}

export class DeliverEmails {
  readonly #deps: DeliveryDependencies;

  constructor(deps: DeliveryDependencies) {
    this.#deps = deps;
  }

  /**
   * @param last whether a failure is final.
   * @throws when the mail server cannot be asked now: the job tries again.
   */
  async deliver(store: Store, id: Uuid, last: boolean): Promise<DeliveryOutcome> {
    return this.#finish(
      store,
      await store.inStore(async () => {
        const claim = await this.#claim({ id });
        if (claim.kind !== 'claimed') return outcomeOf(claim);
        const ready = await this.#prepare(store.storeId, claim.email);
        if (ready !== null) return ready;
        await this.#deps.emails().release(id, 'failed', null, this.#deps.clock.now());
        return { kind: 'skipped' };
      }),
      last,
    );
  }

  /** The code is made here, and is in the email alone: neither the log nor the queue has it. */
  async deliverCode(store: Store, codeId: Uuid, last: boolean): Promise<DeliveryOutcome> {
    const dedupeKey = `sign_in_code:${codeId}`;
    return this.#finish(
      store,
      await store.inStore(async () => {
        const emails = this.#deps.emails();
        const first = await this.#claim({ dedupeKey });
        if (first.kind === 'busy' || first.kind === 'done') return outcomeOf(first);
        const look = await this.#deps.stores.look(store.storeId);
        const issued = look === null ? null : await this.#deps.codes.issue(codeId);
        const now = this.#deps.clock.now();
        if (look === null || issued === null) {
          if (first.kind === 'claimed') {
            await emails.release(first.email.id, 'failed', null, now);
          }
          return { kind: 'skipped' };
        }
        let claim: Claim = first;
        if (first.kind === 'missing') {
          await emails.add(
            {
              id: this.#deps.ids.next(),
              type: 'sign_in_code',
              isTest: false,
              toEmail: issued.email,
              related: { type: 'sign_in_code', id: codeId },
              detailId: null,
              dedupeKey,
            },
            now,
          );
          claim = await this.#claim({ dedupeKey });
        }
        if (claim.kind !== 'claimed') return outcomeOf(claim);
        const notification = { type: 'sign_in_code' as const, code: issued.code };
        return this.#ready(claim.email, notification, look, issued.locale ?? look.locale);
      }),
      last,
    );
  }

  #claim(by: Parameters<ReturnType<DeliveryDependencies['emails']>['claim']>[0]): Promise<Claim> {
    const now = this.#deps.clock.now();
    return this.#deps.emails().claim(by, now, new Date(now.getTime() + LEASE_MS));
  }

  /** `null` when there is nothing to tell any more, or nobody. */
  async #prepare(storeId: Uuid, email: EmailRecord): Promise<Ready | null> {
    const look = await this.#deps.stores.look(storeId);
    if (look === null) return null;
    if (email.isTest) {
      return this.#ready(email, sampleNotification(email.type, look), look, look.locale);
    }
    if (email.related?.type === 'form_submission') {
      const message = await this.#deps.messages.find(email.related.id);
      if (message === null) return null;
      const notification = { type: 'staff_contact_message' as const, ...message };
      return this.#ready(email, notification, look, look.locale);
    }
    if (email.related?.type !== 'order') return null;
    const notice = await this.#deps.orders.find(email.related.id);
    if (notice === null) return null;
    if (email.type !== 'staff_new_order') {
      const notification = this.#toShopper(email, notice, look);
      return notification === null ? null : this.#ready(email, notification, look, notice.locale);
    }
    // Someone who left since the order was placed is not told about it.
    const staff = await this.#deps.stores.staff(storeId);
    const recipient = staff.find((person) => person.email === email.toEmail);
    if (recipient === undefined) return null;
    const path = [
      encodeTypeId(ID_PREFIXES.store, storeId),
      encodeTypeId(ID_PREFIXES.order, notice.id),
    ];
    const url = new URL(`/stores/${path.join('/orders/')}`, this.#deps.adminUrl).href;
    return this.#ready(
      email,
      { type: email.type, order: notice.order, url },
      look,
      recipient.locale,
    );
  }

  #toShopper(
    { type, detailId }: EmailRecord,
    { order, statusToken, cancelReason, shipments, refunds }: OrderNotice,
    look: StoreLook,
  ): Notification | null {
    const about = { order, url: `${look.url}/orders/${statusToken}` };
    switch (type) {
      case 'order_confirmation':
        return { type, ...about };
      case 'order_cancelled':
        return { type, ...about, reason: cancelReason ?? 'other' };
      case 'shipping_confirmation':
      case 'shipping_update': {
        const shipment = detailId === null ? undefined : shipments.get(detailId);
        return shipment === undefined ? null : { type, ...about, shipment };
      }
      case 'order_refunded': {
        const refund = detailId === null ? undefined : refunds.get(detailId);
        return refund === undefined ? null : { type, ...about, refund };
      }
      case 'sign_in_code':
      case 'staff_new_order':
      case 'staff_contact_message':
        return null;
    }
  }

  async #ready(
    { id, toEmail, isTest }: EmailRecord,
    notification: Notification,
    look: StoreLook,
    locale: string,
  ): Promise<Ready> {
    const { senderName, contactEmail } = await this.#deps.stores.sender();
    return {
      kind: 'ready',
      id,
      to: toEmail,
      written: writeEmail(notification, look, emailLanguage(locale), { test: isTest }),
      fromName: senderName === '' ? look.storeName : senderName,
      replyTo: replyToOf(notification, contactEmail),
    };
  }

  async #finish(
    { storeId, inStore }: Store,
    ready: Ready | DeliveryOutcome,
    last: boolean,
  ): Promise<DeliveryOutcome> {
    if (ready.kind !== 'ready') return ready;
    const { id, to, written, fromName, replyTo } = ready;
    const { provider, clock } = this.#deps;
    let messageId: string;
    try {
      messageId = await provider.send({
        to,
        subject: written.subject,
        text: written.text,
        html: written.html,
        fromName,
        replyTo,
        reference: referenceOf(storeId, id),
      });
    } catch (error) {
      const refused = error instanceof EmailRefusedError;
      const said = refused ? error.message.slice(0, ERROR_MAX_LENGTH) : null;
      await inStore(() =>
        this.#deps.emails().release(id, refused || last ? 'failed' : 'queued', said, clock.now()),
      );
      if (refused) return { kind: 'refused' };
      throw error;
    }
    await inStore(() =>
      this.#deps
        .emails()
        .sent(
          id,
          { subject: written.loggedSubject, provider: provider.name, messageId },
          clock.now(),
        ),
    );
    return { kind: 'sent' };
  }
}

/** Whom an answer reaches: the store for a shopper, and the shopper who wrote for the store. */
function replyToOf(notification: Notification, contactEmail: string): string | undefined {
  if (notification.type === 'staff_contact_message') return notification.email;
  return audienceOf(notification.type) === 'shopper' && contactEmail !== ''
    ? contactEmail
    : undefined;
}

function outcomeOf(claim: Exclude<Claim, { readonly kind: 'claimed' }>): DeliveryOutcome {
  return claim.kind === 'done' ? { kind: 'skipped' } : claim;
}
