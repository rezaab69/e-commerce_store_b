// What the notifications use cases need (engineering standards §4): the email log, staff's choices,
// the queue of the worker, and what other modules know of a store and an order.
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type { NotificationType, StoreLook } from '../domain/notification.ts';
import type { TemplateRepository } from './templates.ts';

type EmailStatus = 'queued' | 'sending' | 'sent' | 'failed' | 'bounced' | 'complained';

interface RelatedTo {
  readonly type: 'order' | 'sign_in_code' | 'form_submission' | 'cart' | 'low_stock';
  readonly id: Uuid;
}

/** An email to one recipient, as the log keeps it. */
export interface EmailRecord {
  readonly id: Uuid;
  readonly type: NotificationType;
  readonly isTest: boolean;
  readonly toEmail: string;
  /** Without the code of a sign-in. */
  readonly subject: string | null;
  readonly status: EmailStatus;
  readonly error: string | null;
  readonly related: RelatedTo | null;
  /** The shipment or the refund of the order. */
  readonly detailId: Uuid | null;
  /** The language of a test. */
  readonly locale: string | null;
  readonly createdAt: Date;
  readonly sentAt: Date | null;
}

export type NewEmail = Pick<
  EmailRecord,
  'id' | 'type' | 'isTest' | 'toEmail' | 'related' | 'detailId'
> & {
  readonly locale?: string;
  /** What may be sent once: the event and the recipient, never their address. */
  readonly dedupeKey: string;
};

export type Claim =
  | { readonly kind: 'claimed'; readonly email: EmailRecord }
  /** Another worker is sending it, or was when it stopped. */
  | { readonly kind: 'busy'; readonly until: Date }
  /** Sent, or given up. */
  | { readonly kind: 'done' }
  | { readonly kind: 'missing' };

interface EmailPosition {
  readonly at: Date;
  readonly id: Uuid;
}

export interface EmailLog {
  /** False when an email with the key exists: this one is not sent. */
  add(email: NewEmail, now: Date): Promise<boolean>;
  /** Takes the email for this worker, until `until`. */
  claim(
    by: { readonly id: Uuid } | { readonly dedupeKey: string },
    now: Date,
    until: Date,
  ): Promise<Claim>;
  /** Of a claimed email; one that has come back in the meantime stays so. */
  sent(
    id: Uuid,
    details: { readonly subject: string; readonly provider: string; readonly messageId: string },
    now: Date,
  ): Promise<void>;
  /** Lets go of a claimed email: `queued` to try again, `failed` for good. */
  release(id: Uuid, status: 'queued' | 'failed', error: string | null, now: Date): Promise<void>;
  /** An email that was sent came back; false when there is no such email. */
  returned(
    id: Uuid,
    status: 'bounced' | 'complained',
    error: string | null,
    now: Date,
  ): Promise<boolean>;
  /** The newest first. */
  list(query: {
    readonly limit: number;
    readonly after: EmailPosition | null;
    readonly status?: EmailStatus | undefined;
    readonly type?: NotificationType | undefined;
  }): Promise<readonly EmailRecord[]>;
  find(id: Uuid): Promise<EmailRecord | null>;
  /** Tests sent since. */
  testsSince(since: Date): Promise<number>;
  deleteBefore(before: Date, limit: number): Promise<number>;
}

/** What a member of staff can be told of (NTF-004); `null` while they have not chosen. */
export interface Choices {
  readonly newOrder: boolean | null;
  readonly lowStock: boolean | null;
}

export interface Preferences {
  /** Who chose, and what. */
  all(): Promise<ReadonlyMap<Uuid, Choices>>;
  set(
    userId: Uuid,
    chosen: { readonly newOrder: boolean; readonly lowStock?: boolean | undefined },
    now: Date,
  ): Promise<void>;
}

/** Hands an email of the log to the worker. */
export interface EmailRequests {
  request(id: Uuid): Promise<void>;
}

export interface Recipient {
  readonly userId: Uuid;
  readonly email: string;
  readonly locale: string;
  readonly owner: boolean;
}

/** What the store is, for its emails; in its open unit of work. */
export interface StoreSource {
  /** `null` for a store that is gone. */
  look(storeId: Uuid): Promise<StoreLook | null>;
  sender(): Promise<{ readonly senderName: string; readonly contactEmail: string }>;
  /** Staff who may see orders. */
  staff(storeId: Uuid): Promise<readonly Recipient[]>;
}

export interface NotificationDependencies {
  /** Called before an address is read that will be written into the log (P7.6.1). */
  readonly copying: () => Promise<void>;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly emails: () => EmailLog;
  readonly preferences: () => Preferences;
  readonly templates: () => TemplateRepository;
  readonly requests: EmailRequests;
  readonly stores: StoreSource;
}
