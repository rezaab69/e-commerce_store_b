// The link at the end of every marketing email (MKT-003; P6.1.4), in the store's open unit of work.
// Its token names one customer and proves that the platform made it. Consent is looked at when an
// email is about to be sent, not when it was asked for: whoever unsubscribed since gets nothing.
import { type AppError, err, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import { answerConsent } from '../domain/customer.ts';
import { recordConsent } from './newsletter.ts';
import { happeningsOf } from '../domain/timeline.ts';
import type { CustomerDependencies, CustomerRecord, MarketingTokens } from './ports.ts';

const LINK_NOT_FOUND = notFoundError('Link');

export interface PreferencesView {
  readonly email: string;
  readonly marketing: boolean;
}

/** `ada@example.com` as `a…@example.com`: enough to recognize, too little to learn. */
export function shortened(email: string): string {
  const at = email.lastIndexOf('@');
  const [first = ''] = email;
  return `${at <= 0 ? '' : first}…${email.slice(at)}`;
}

export class EmailPreferences {
  readonly #deps: CustomerDependencies & { readonly tokens: MarketingTokens };

  constructor(deps: CustomerDependencies & { readonly tokens: MarketingTokens }) {
    this.#deps = deps;
  }

  async get(storeId: Uuid, token: string): Promise<Result<PreferencesView, AppError>> {
    const customer = await this.#customerOf(storeId, token, false);
    return customer === null ? err(LINK_NOT_FOUND) : ok(viewOf(customer));
  }

  async set(
    storeId: Uuid,
    token: string,
    marketing: boolean,
  ): Promise<Result<PreferencesView, AppError>> {
    const customer = await this.#customerOf(storeId, token, true);
    if (customer === null) return err(LINK_NOT_FOUND);
    return ok(viewOf(await answered(this.#deps, customer, marketing, 'email_link')));
  }

  async #customerOf(storeId: Uuid, token: string, lock: boolean): Promise<CustomerRecord | null> {
    const id = this.#deps.tokens.read(storeId, token);
    return id === null ? null : this.#deps.customers().find(id, { lock });
  }
}

/** Records the answer of a shopper, who is read under a lock; the same answer changes nothing. */
async function answered(
  { clock, customers, events }: CustomerDependencies,
  customer: CustomerRecord,
  marketing: boolean,
  source: 'email_link' | 'complaint',
): Promise<CustomerRecord> {
  const now = clock.now();
  const consent = answerConsent(customer.consent, marketing, source, now);
  if (consent === customer.consent) return customer;
  const next = { ...customer, consent, version: customer.version + 1, updatedAt: now };
  await customers().update(next);
  await events.record('updated', customer.id, 'shopper', now, happeningsOf(customer, next));
  return next;
}

function viewOf({ email, consent }: CustomerRecord): PreferencesView {
  return { email: shortened(email ?? ''), marketing: consent.accepted };
}

/** Whom a marketing email may go to (MKT-003), for the notifications module as it sends one. */
export class MarketingAudience {
  readonly #deps: CustomerDependencies & { readonly tokens: MarketingTokens };

  constructor(deps: CustomerDependencies & { readonly tokens: MarketingTokens }) {
    this.#deps = deps;
  }

  /** `null` for whoever did not agree, or no longer does. */
  async member(
    storeId: Uuid,
    email: string,
  ): Promise<{ readonly customerId: Uuid; readonly token: string } | null> {
    const customer = await this.#deps.customers().findByEmail(email);
    if (customer?.consent.accepted !== true || customer.state === 'erased') return null;
    return { customerId: customer.id, token: this.#deps.tokens.create(storeId, customer.id) };
  }

  /** They called an email of the store spam: that is a “no” to the next one (P7.8.4). */
  async complained(email: string): Promise<void> {
    const found = await this.#deps.customers().findByEmail(email);
    if (found?.consent.accepted !== true) return;
    const customer = await this.#deps.customers().find(found.id, { lock: true });
    if (customer !== null) await answered(this.#deps, customer, false, 'complaint');
  }

  /**
   * As `member`, for a shopper who left a checkout: whoever ticked the box there agreed at
   * `agreedAt`, order or not, unless they have withdrawn since. The store then knows them as a
   * customer, whose link can take the consent back.
   */
  async invited(
    storeId: Uuid,
    { email, agreedAt }: { readonly email: string; readonly agreedAt: Date | null },
  ): ReturnType<MarketingAudience['member']> {
    const known = await this.member(storeId, email);
    if (known !== null || agreedAt === null) return known;
    const customer = await this.#deps.customers().findByEmail(email);
    const { changedAt = null } = customer?.consent ?? {};
    const isTakenBack = changedAt !== null && changedAt >= agreedAt;
    if (isTakenBack || customer?.state === 'erased') return null;
    await recordConsent(this.#deps, { email, locale: null, source: 'checkout', at: agreedAt });
    return this.member(storeId, email);
  }
}
