// The notifications use cases over memory: the email log with its key, claims and leases as the
// database keeps them, a store, and a mail server that does what a test says.
import { type ManualClock, manualClock, money, type Uuid } from '@sb/core';

import type { EmailMessage, EmailProvider } from '../../../runtime/email/email.ts';
import type { StoreStep } from '../../../runtime/queue/tenant-job.ts';
import type { AbandonedCart } from '../../cart/index.ts';
import type { ContactMessage } from '../../content/index.ts';
import type { OrderNotice } from '../../orders/index.ts';
import type { StoreLook } from '../domain/notification.ts';
import { sampleNotification } from '../application/sample.ts';
import type { SavedTemplate } from '../application/templates.ts';
import type { EmailMeasures } from '../application/delivering.ts';
import type {
  Choices,
  EmailLog,
  EmailRecord,
  NotificationDependencies,
  Recipient,
} from '../application/ports.ts';

export const STORE = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;
export const ORDER = '0193a9c4-1a2b-7c3d-8e4f-0000000000b1' as Uuid;
export const SHIPMENT = '0193a9c4-1a2b-7c3d-8e4f-0000000000c1' as Uuid;
export const REFUND = '0193a9c4-1a2b-7c3d-8e4f-0000000000d1' as Uuid;
export const CART = '0193a9c4-1a2b-7c3d-8e4f-0000000000e1' as Uuid;
export const NOW = new Date('2026-12-22T10:00:00.000Z');

export const LOOK: StoreLook = {
  storeName: 'Lamps <& Co>',
  url: 'https://lamps.example.com',
  locale: 'en',
  timeZone: 'UTC',
  currencyCode: 'EUR',
  logo: null,
  footer: '',
  color: '#0a7d4f',
  textColor: '#ffffff',
};

const CHANGED = new Date('2026-12-21T20:00:00.000Z');

export const LEFT: AbandonedCart = {
  id: CART,
  email: 'ada@example.com',
  customerName: 'Ada Lovelace',
  marketingOptIn: true,
  currencyCode: 'EUR',
  discountCodes: [],
  isCompleted: false,
  isLive: true,
  lines: [
    {
      title: 'Lamp <1>',
      variantTitle: 'Blue',
      quantity: 2,
      total: money(9_000, 'EUR'),
    },
  ],
  value: money(9_000, 'EUR'),
  recoveryEmail: null,
  openedAt: null,
  abandonedAt: NOW,
  changedAt: CHANGED,
  status: 'open',
};

type Stored = EmailRecord & { dedupeKey: string; leasedUntil: Date | null; attempts: number };

/** The log, in memory. */
class MemoryEmailLog implements EmailLog {
  readonly rows: Stored[] = [];

  add(email: Parameters<EmailLog['add']>[0], now: Date): Promise<boolean> {
    if (this.rows.some(({ dedupeKey }) => dedupeKey === email.dedupeKey)) {
      return Promise.resolve(false);
    }
    this.rows.push({
      ...email,
      locale: email.locale ?? null,
      subject: null,
      status: 'queued',
      error: null,
      createdAt: now,
      sentAt: null,
      leasedUntil: null,
      attempts: 0,
    });
    return Promise.resolve(true);
  }

  claim(
    by: Parameters<EmailLog['claim']>[0],
    now: Date,
    until: Date,
  ): ReturnType<EmailLog['claim']> {
    const row = this.rows.find((each) =>
      'id' in by ? each.id === by.id : each.dedupeKey === by.dedupeKey,
    );
    if (row === undefined) return Promise.resolve({ kind: 'missing' });
    if (row.leasedUntil !== null && row.leasedUntil > now) {
      return Promise.resolve({ kind: 'busy', until: row.leasedUntil });
    }
    if (!['queued', 'sending', 'failed'].includes(row.status)) {
      return Promise.resolve({ kind: 'done' });
    }
    this.#set(row.id, { status: 'sending', leasedUntil: until, attempts: row.attempts + 1 });
    return Promise.resolve({ kind: 'claimed', email: this.#row(row.id) });
  }

  sent(id: Uuid, { subject }: { readonly subject: string }, now: Date): Promise<void> {
    this.#set(id, { status: 'sent', subject, sentAt: now, leasedUntil: null, error: null });
    return Promise.resolve();
  }

  release(id: Uuid, status: 'queued' | 'failed', error: string | null): Promise<void> {
    this.#set(id, { status, error, leasedUntil: null });
    return Promise.resolve();
  }

  returned(id: Uuid, status: 'bounced' | 'complained', error: string | null): Promise<boolean> {
    if (!this.rows.some((row) => row.id === id)) return Promise.resolve(false);
    this.#set(id, { status, error });
    return Promise.resolve(true);
  }

  list(): Promise<readonly EmailRecord[]> {
    return Promise.resolve(this.rows.toReversed());
  }

  find(id: Uuid): Promise<EmailRecord | null> {
    return Promise.resolve(this.rows.find((row) => row.id === id) ?? null);
  }

  testsSince(since: Date): Promise<number> {
    return Promise.resolve(
      this.rows.filter(({ isTest, createdAt }) => isTest && createdAt >= since).length,
    );
  }

  deleteBefore(): Promise<number> {
    return Promise.resolve(0);
  }

  #row(id: Uuid): Stored {
    const row = this.rows.find((each) => each.id === id);
    if (row === undefined) throw new Error('No such email');
    return row;
  }

  #set(id: Uuid, changes: Partial<Stored>): void {
    this.rows[this.rows.indexOf(this.#row(id))] = { ...this.#row(id), ...changes };
  }
}

/** The sample order, as the orders module would tell it. */
export function noticeOf(changes: Partial<OrderNotice> = {}): OrderNotice {
  const shipped = sampleNotification('shipping_confirmation', LOOK);
  const refunded = sampleNotification('order_refunded', LOOK);
  if (shipped.type !== 'shipping_confirmation' || refunded.type !== 'order_refunded') {
    throw new Error('The samples are of their types');
  }
  return {
    id: ORDER,
    locale: 'en',
    statusToken: 'status-token',
    order: shipped.order,
    cancelReason: null,
    shipments: new Map([[SHIPMENT, shipped.shipment]]),
    refunds: new Map([[REFUND, refunded.refund]]),
    ...changes,
  };
}

export function person(email: string, owner = false, locale = 'en'): Recipient {
  const digits = Buffer.from(email).toString('hex');
  return {
    userId: `0193a9c4-1a2b-7c3d-8e4f-${digits.slice(0, 12).padEnd(12, '0')}` as Uuid,
    email,
    locale,
    owner,
  };
}

interface NotificationTestbed {
  readonly clock: ManualClock;
  readonly log: MemoryEmailLog;
  /** Whether each member of staff wants to be told of new orders, where they chose. */
  readonly chosen: Map<Uuid, Choices>;
  /** The store's own words, by type and language. */
  readonly templates: Map<string, SavedTemplate>;
  /** The emails handed to the worker. */
  readonly requested: Uuid[];
  readonly store: {
    look: StoreLook | null;
    senderName: string;
    contactEmail: string;
    staff: Recipient[];
    notice: OrderNotice | null;
    /** The contact form's. */
    message: ContactMessage | null;
  };
  readonly sent: (EmailMessage & { readonly inTransaction: boolean })[];
  /** What the mail server answers next, before it accepts again. */
  readonly failures: Error[];
  readonly deps: NotificationDependencies;
  /** What was counted, in order. */
  readonly counted: Parameters<EmailMeasures['count']>[0][];
  readonly measures: EmailMeasures;
  readonly inStore: StoreStep;
  readonly provider: Pick<EmailProvider, 'name' | 'send'>;
}

export function notificationTestbed(): NotificationTestbed {
  const clock = manualClock(NOW);
  const log = new MemoryEmailLog();
  const chosen = new Map<Uuid, Choices>();
  const templates = new Map<string, SavedTemplate>();
  const keyOf = ({ type, locale }: Pick<SavedTemplate, 'type' | 'locale'>) => `${type} ${locale}`;
  const requested: Uuid[] = [];
  const store: NotificationTestbed['store'] = {
    look: LOOK,
    senderName: '',
    contactEmail: 'hello@lamps.example.com',
    staff: [],
    notice: noticeOf(),
    message: { name: 'Grace', email: 'grace@example.com', message: 'Do you ship to Kiel?' },
  };
  let open = false;
  const sent: (EmailMessage & { readonly inTransaction: boolean })[] = [];
  const failures: Error[] = [];
  const counted: Parameters<EmailMeasures['count']>[0][] = [];
  let next = 0;
  const deps: NotificationDependencies = {
    clock,
    ids: {
      next: () => {
        next += 1;
        return `0193a9c4-1a2b-7c3d-8e4f-${String(next).padStart(12, '0')}` as Uuid;
      },
    },
    copying: () => Promise.resolve(),
    emails: () => log,
    preferences: () => ({
      all: () => Promise.resolve(chosen),
      set: (userId, wanted) => {
        const lowStock = wanted.lowStock ?? chosen.get(userId)?.lowStock ?? null;
        chosen.set(userId, { newOrder: wanted.newOrder, lowStock });
        return Promise.resolve();
      },
    }),
    templates: () => ({
      list: () => Promise.resolve([...templates.values()]),
      find: (type, locale) => Promise.resolve(templates.get(keyOf({ type, locale })) ?? null),
      insert: (_id, template) => {
        if (templates.has(keyOf(template))) return Promise.resolve(false);
        templates.set(keyOf(template), template);
        return Promise.resolve(true);
      },
      update: (template, expectedVersion) => {
        const found = templates.get(keyOf(template));
        if (found?.version !== expectedVersion) return Promise.resolve(false);
        templates.set(keyOf(template), template);
        return Promise.resolve(true);
      },
      delete: (type, locale) => {
        templates.delete(keyOf({ type, locale }));
        return Promise.resolve();
      },
    }),
    requests: {
      request: (id) => {
        requested.push(id);
        return Promise.resolve();
      },
    },
    stores: {
      look: () => Promise.resolve(store.look),
      sender: () =>
        Promise.resolve({ senderName: store.senderName, contactEmail: store.contactEmail }),
      staff: () => Promise.resolve(store.staff),
    },
  };
  return {
    clock,
    log,
    chosen,
    templates,
    requested,
    store,
    sent,
    failures,
    deps,
    counted,
    measures: {
      count: (outcome) => {
        counted.push(outcome);
      },
    },
    inStore: async <T>(fn: () => Promise<T>): Promise<T> => {
      open = true;
      try {
        return await fn();
      } finally {
        open = false;
      }
    },
    provider: {
      name: 'memory',
      send: (message: EmailMessage) => {
        const failure = failures.shift();
        if (failure !== undefined) return Promise.reject(failure);
        sent.push({ ...message, inTransaction: open });
        return Promise.resolve(`<${message.reference ?? ''}@example.com>`);
      },
    },
  };
}
