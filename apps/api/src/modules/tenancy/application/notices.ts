// What the people behind a store are told about its life (P7-WP3; BIL-005, TEN-009): that it has to
// be paid for, that it stopped, that it was closed, and that a webhook of theirs was switched off
// (P8-WP2). Decided again when the email is about to go out: a store that was paid for meanwhile is
// not told that it stops.
import { invariant, type Uuid } from '@sb/core';

import { deletionAt } from '../domain/lifecycle.ts';
import type { StoreSubscriptions } from './closing.ts';
import type { TenancyDependencies } from './ports.ts';
import type { StoreStaff } from './store-staff.ts';

export const STORE_NOTICES = [
  'trial_ending',
  'renewal_ready',
  'renewal_due',
  'overdue',
  'last_warning',
  'stopped',
  'closed',
  'webhook_off',
] as const;

export type StoreNoticeKind = (typeof STORE_NOTICES)[number];

export interface StoreNotice {
  readonly storeId: Uuid;
  readonly kind: StoreNoticeKind;
  /** The plan's name; empty where it does not matter. */
  readonly plan: string;
  /** The webhook that was switched off, and the host of its address. */
  readonly webhook?: { readonly name: string; readonly host: string } | undefined;
  /** When what the notice says happens, or happened. */
  readonly date: Date;
}

export interface StoreNoticeEmail extends Omit<StoreNotice, 'storeId'> {
  readonly to: string;
  readonly locale: string;
  readonly storeName: string;
  readonly timezone: string;
  /** The page of the admin where something can be done about it. */
  readonly link: string;
}

export interface StoreNoticeSender {
  send(email: StoreNoticeEmail): Promise<void>;
}

/** How the subscription stands while a reminder is true. */
const TRUE_WHILE = {
  trial_ending: 'trialing',
  renewal_ready: 'active',
  renewal_due: 'active',
  overdue: 'past_due',
  last_warning: 'past_due',
  stopped: 'canceled',
} as const;

export interface NoticeDependencies extends Pick<TenancyDependencies, 'store'> {
  readonly staff: Pick<StoreStaff, 'withPermission'>;
  readonly subscriptions: Pick<StoreSubscriptions, 'statusOf'> & {
    billingEmail(storeId: Uuid): Promise<string | null>;
  };
  readonly sender: StoreNoticeSender;
  readonly links: {
    plan(storeId: Uuid): string;
    home(storeId: Uuid): string;
    webhooks(storeId: Uuid): string;
  };
}

export class SendStoreNotice {
  readonly #deps: NoticeDependencies;

  constructor(deps: NoticeDependencies) {
    this.#deps = deps;
  }

  async execute({ date, kind, plan, storeId, webhook }: StoreNotice): Promise<'sent' | 'outdated'> {
    const { links, sender, staff, store, subscriptions } = this.#deps;
    const found = await store.transaction(({ stores }) => stores.find(storeId));
    if (found === null) return 'outdated';
    const owners = await staff.withPermission(storeId, 'store:close');
    const email = { kind, plan, storeName: found.name, timezone: found.timezone };
    if (kind === 'closed') {
      if (found.closedAt === null) return 'outdated';
      const deletes = deletionAt(found.closedAt);
      for (const { email: to, locale } of owners) {
        await sender.send({ ...email, to, locale, date: deletes, link: links.home(storeId) });
      }
      return 'sent';
    }
    if (kind === 'webhook_off') {
      for (const { email: to, locale } of owners) {
        await sender.send({ ...email, webhook, to, locale, date, link: links.webhooks(storeId) });
      }
      return 'sent';
    }
    // Nobody is asked to pay for a store that is closed, or that paying would not bring back.
    if (found.status === 'closed' || found.suspendedBy === 'platform') return 'outdated';
    if ((await subscriptions.statusOf(storeId)) !== TRUE_WHILE[kind]) return 'outdated';
    const to = await subscriptions.billingEmail(storeId);
    invariant(to !== null, 'A subscription has billing details');
    const reader = owners.find((owner) => owner.email.toLowerCase() === to.toLowerCase());
    const locale = (reader ?? owners[0])?.locale ?? found.defaultLocale;
    await sender.send({ ...email, to, locale, date, link: links.plan(storeId) });
    return 'sent';
  }
}
