// How orders read in the admin: the tones of their statuses, their amounts, and the days a list is
// narrowed to, which begin and end in the store's time zone (NFR-I18N-03).
import { isCurrencyCode, money } from '@sb/core';
import { type Formatters, parseDateTimeInput } from '@sb/i18n';

import type { Order } from '../api.ts';

export const STATUS_TONES = {
  open: 'neutral',
  archived: 'neutral',
  cancelled: 'danger',
} as const satisfies Record<Order['status'], string>;

export const FINANCIAL_TONES = {
  pending: 'warning',
  authorized: 'accent',
  paid: 'success',
  partially_refunded: 'warning',
  refunded: 'neutral',
  voided: 'neutral',
} as const satisfies Record<Order['financialStatus'], string>;

export const FULFILLMENT_TONES = {
  unfulfilled: 'warning',
  partially_fulfilled: 'accent',
  fulfilled: 'success',
  not_required: 'neutral',
} as const satisfies Record<Order['fulfillmentStatus'], string>;

export function moneyText(
  formatters: Formatters,
  { amount, currency }: { readonly amount: number; readonly currency: string },
): string {
  return isCurrencyCode(currency) ? formatters.money(money(amount, currency)) : '';
}

const DAY_MS = 24 * 60 * 60 * 1_000;

/** When `day` (`2026-12-24`) begins in the time zone, as the API takes it. */
export function dayStart(day: string, timeZone: string): string | undefined {
  return parseDateTimeInput(`${day}T00:00`, timeZone)?.toISOString();
}

/** When the day after `day` begins: the first moment that is not in it. */
export function dayEnd(day: string, timeZone: string): string | undefined {
  const noon = Date.parse(`${day}T12:00:00.000Z`);
  if (Number.isNaN(noon)) return undefined;
  return dayStart(new Date(noon + DAY_MS).toISOString().slice(0, 10), timeZone);
}
