// Sending one email of the log (P4.10.1, P4.10.3), in the worker: a short unit of work takes it and
// writes it from what the store and the order are now, the mail server is asked outside any unit,
// and another unit records the answer. An email is sent once: taking it keeps other workers away,
// and one that was sent is never taken again. Only a worker that stops between the server's answer
// and its record sends an email twice, with the same `Message-ID`.
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

import {
  EmailRefusedError,
  type EmailProvider,
  type SignedSender,
} from '../../../runtime/email/email.ts';
import type { StoreStep } from '../../../runtime/queue/tenant-job.ts';
import type { DraftInvoices } from '../../checkout/index.ts';
import type { ContactMessage } from '../../content/index.ts';
import type { IssuedCode } from '../../customers/index.ts';
import type { LowStock } from '../../inventory/index.ts';
import type { OrderNotice } from '../../orders/index.ts';
import { referenceOf } from '../domain/mail-report.ts';
import type { Notification } from './notification.ts';
import type { StoreLook } from '../domain/notification.ts';
import type { InviteReviews } from './inviting-reviews.ts';
import type { RecoverCheckouts } from './recovering.ts';
import { sampleNotification } from './sample.ts';
import type { Claim, EmailRecord, NotificationDependencies } from './ports.ts';
import { audienceOf, writeEmail, type WrittenEmail } from './rendering.ts';
import type {
  KeyVault,
  SealedKey,
  SenderDomain,
  SenderDomainRepository,
} from './sender-domains.ts';
import { wordsFor } from './templates.ts';

export interface DeliveryDependencies extends Omit<
  NotificationDependencies,
  'requests' | 'preferences'
> {
  readonly provider: Pick<EmailProvider, 'name' | 'send'>;
  readonly orders: { find(orderId: Uuid): Promise<OrderNotice | null> };
  readonly codes: { issue(codeId: Uuid): Promise<IssuedCode | null> };
  /** The contact form's messages. */
  readonly messages: { find(id: Uuid): Promise<ContactMessage | null> };
  /** Checkouts that were left (CHK-010). */
  readonly recovery: Pick<RecoverCheckouts, 'prepare' | 'settled'>;
  /** Orders staff prepared, whose customers are sent a link to pay (ORD-008). */
  readonly drafts: Pick<DraftInvoices, 'invoiceOf'>;
  /** Orders whose shopper is asked for reviews (CAT-011). */
  readonly invitations: Pick<InviteReviews, 'prepare'>;
  /** What runs out (INV-005). */
  readonly stock: Pick<LowStock, 'digested'>;
  /** The store's own address (NTF-003). */
  readonly senders: () => Pick<SenderDomainRepository, 'current' | 'privateKey'>;
  readonly vault: Pick<KeyVault, 'open'>;
  readonly measures: EmailMeasures;
  /** Where staff see an order. */
  readonly adminUrl: string;
}

/** `refused`: at once, by the mail server; `failed`: given up. */
export interface EmailMeasures {
  count(outcome: 'sent' | 'refused' | 'failed' | 'bounced' | 'complained'): void;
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
  /** What another module keeps of how it ended, in the unit that records it. */
  readonly settled: ((status: 'sent' | 'failed') => Promise<void>) | undefined;
  readonly unsubscribeUrl: string | undefined;
  /** The merchant's own address, with its key still sealed. */
  readonly sender: { readonly domain: SenderDomain; readonly key: SealedKey } | null;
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
        await this.#deps.copying();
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
      const sample = sampleNotification(email.type, look);
      return this.#ready(email, sample, look, email.locale ?? look.locale);
    }
    if (email.related?.type === 'form_submission') {
      const message = await this.#deps.messages.find(email.related.id);
      if (message === null) return null;
      const notification = { type: 'staff_contact_message' as const, ...message };
      return this.#ready(email, notification, look, look.locale);
    }
    if (email.type === 'order_invoice') {
      const draft =
        email.related?.type === 'cart' ? await this.#deps.drafts.invoiceOf(email.related.id) : null;
      if (draft === null) return null;
      const { token, cartId, ...invoice } = draft;
      const url = `${look.url}/cart/restore/${encodeTypeId(ID_PREFIXES.cart, cartId)}/${token}`;
      const notification = { type: 'order_invoice' as const, ...invoice, url };
      return this.#ready(email, notification, look, look.locale);
    }
    if (email.related?.type === 'cart') {
      const { id } = email.related;
      const notification = await this.#deps.recovery.prepare(storeId, id, look);
      if (notification === null) return null;
      const ready = await this.#ready(email, notification, look, look.locale);
      return { ...ready, settled: (status) => this.#deps.recovery.settled(id, status) };
    }
    if (email.related?.type === 'low_stock') {
      return this.#lowStock(storeId, email, email.related.id, look);
    }
    if (email.related?.type !== 'order') return null;
    if (email.type === 'review_request') {
      const prepared = await this.#deps.invitations.prepare(storeId, email.related.id, look);
      return prepared === null
        ? null
        : this.#ready(email, prepared.invitation, look, prepared.locale);
    }
    const notice = await this.#deps.orders.find(email.related.id);
    if (notice === null) return null;
    if (email.type !== 'staff_new_order' && email.type !== 'staff_capture_reminder') {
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

  /** `null` once everything is there again, or for someone who left the store. */
  async #lowStock(
    storeId: Uuid,
    email: EmailRecord,
    digestId: Uuid,
    look: StoreLook,
  ): Promise<Ready | null> {
    const staff = await this.#deps.stores.staff(storeId);
    const recipient = staff.find((person) => person.email === email.toEmail);
    const digest = await this.#deps.stock.digested(digestId);
    if (recipient === undefined || digest.items.length === 0) return null;
    const path = `/stores/${encodeTypeId(ID_PREFIXES.store, storeId)}/inventory`;
    const url = new URL(path, this.#deps.adminUrl).href;
    return this.#ready(email, { type: 'staff_low_stock', ...digest, url }, look, recipient.locale);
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
      case 'shipping_update':
      case 'ready_for_pickup': {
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
      case 'staff_capture_reminder':
      case 'staff_low_stock':
      case 'abandoned_checkout':
      case 'order_invoice':
      case 'review_request':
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
    const { language, template } = await wordsFor(
      this.#deps.templates(),
      notification.type,
      locale,
    );
    return {
      kind: 'ready',
      id,
      to: toEmail,
      written: writeEmail(notification, look, language, { test: isTest, template }),
      fromName: senderName === '' ? look.storeName : senderName,
      replyTo: replyToOf(notification, contactEmail),
      settled: undefined,
      unsubscribeUrl: 'unsubscribeUrl' in notification ? notification.unsubscribeUrl : undefined,
      sender: audienceOf(notification.type) === 'shopper' ? await this.#sender() : null,
    };
  }

  async #sender(): Promise<Ready['sender']> {
    const senders = this.#deps.senders();
    const domain = await senders.current();
    if (domain?.status !== 'verified') return null;
    const key = await senders.privateKey(domain.id);
    return key === null ? null : { domain, key };
  }

  /** Opened outside the unit of work: the key service may be another machine. */
  async #signedBy(storeId: Uuid, sender: Ready['sender']): Promise<SignedSender | undefined> {
    if (sender === null) return undefined;
    const { address, domain, id, selector } = sender.domain;
    const privateKey = await this.#deps.vault.open(storeId, id, sender.key);
    return { address, domain, selector, privateKey };
  }

  async #finish(
    { storeId, inStore }: Store,
    ready: Ready | DeliveryOutcome,
    last: boolean,
  ): Promise<DeliveryOutcome> {
    if (ready.kind !== 'ready') return ready;
    const { id, to, written, fromName, replyTo, settled, unsubscribeUrl } = ready;
    const { provider, clock, measures } = this.#deps;
    let messageId: string;
    try {
      messageId = await provider.send({
        to,
        subject: written.subject,
        text: written.text,
        html: written.html,
        fromName,
        replyTo,
        unsubscribeUrl,
        reference: referenceOf(storeId, id),
        sender: await this.#signedBy(storeId, ready.sender),
      });
    } catch (error) {
      const refused = error instanceof EmailRefusedError;
      const said = refused ? error.message.slice(0, ERROR_MAX_LENGTH) : null;
      const status = refused || last ? 'failed' : 'queued';
      await inStore(async () => {
        await this.#deps.emails().release(id, status, said, clock.now());
        if (status === 'failed') await settled?.('failed');
      });
      if (status === 'failed') measures.count(refused ? 'refused' : 'failed');
      if (refused) return { kind: 'refused' };
      throw error;
    }
    await inStore(async () => {
      const details = { subject: written.loggedSubject, provider: provider.name, messageId };
      await this.#deps.emails().sent(id, details, clock.now());
      await settled?.('sent');
    });
    measures.count('sent');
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
