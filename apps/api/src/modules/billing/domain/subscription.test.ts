import { describe, expect, it } from 'vitest';

import {
  effectOf,
  firstPeriodStart,
  periodAfter,
  renewalIsDue,
  type SubscriptionTerms,
  hasEndlessTrial,
} from './subscription.ts';

const at = (text: string) => new Date(`${text}T09:30:00.000Z`);
const NOW = at('2027-01-10');

const ACTIVE: SubscriptionTerms = {
  status: 'active',
  interval: 'month',
  trialEndsAt: null,
  periodStart: at('2027-01-01'),
  periodEnd: at('2027-02-01'),
};
const TRIAL: SubscriptionTerms = {
  status: 'trialing',
  interval: null,
  trialEndsAt: at('2027-01-15'),
  periodStart: null,
  periodEnd: null,
};

describe('the length of a period', () => {
  it.each([
    ['2027-01-15', 'month', 15, '2027-02-15'],
    ['2027-01-31', 'month', 31, '2027-02-28'],
    // Back to the day it started, after a shorter month.
    ['2027-02-28', 'month', 31, '2027-03-31'],
    ['2027-12-31', 'month', 31, '2028-01-31'],
    ['2028-02-29', 'year', 29, '2029-02-28'],
    ['2031-02-28', 'year', 29, '2032-02-29'],
  ] as const)('from %s for a %s, anchored on %i, ends on %s', (start, interval, day, end) => {
    expect(periodAfter(at(start), interval, day)).toEqual({ start: at(start), end: at(end) });
  });
});

describe('choosing a plan (BIL-003)', () => {
  const growth = { planId: 'growth', interval: 'month', price: 100 } as const;
  const pro = { planId: 'pro', interval: 'month', price: 300 } as const;
  const proYear = { planId: 'pro', interval: 'year', price: 3_000 } as const;
  const starter = { planId: 'starter', interval: 'month', price: 50 } as const;

  it('starts a first period from a trial, and after a subscription that ended', () => {
    expect(effectOf(TRIAL, null, growth, NOW)).toBe('start');
    expect(effectOf({ ...ACTIVE, status: 'canceled' }, growth, growth, NOW)).toBe('start');
    expect(effectOf(ACTIVE, growth, growth, at('2027-02-02'))).toBe('start');
  });

  it('is an upgrade now, and a downgrade at the end of the period', () => {
    expect(effectOf(ACTIVE, growth, pro, NOW)).toBe('upgrade');
    expect(effectOf(ACTIVE, growth, starter, NOW)).toBe('at_period_end');
    expect(effectOf(ACTIVE, growth, growth, NOW)).toBe('none');
    // The same price is not worth an invoice.
    expect(effectOf(ACTIVE, growth, { ...growth, planId: 'other' }, NOW)).toBe('at_period_end');
  });

  it('starts a year now, and a month when the year is over', () => {
    expect(effectOf(ACTIVE, growth, proYear, NOW)).toBe('interval');
    expect(effectOf({ ...ACTIVE, interval: 'year' }, proYear, pro, NOW)).toBe('at_period_end');
  });
});

describe('when things happen', () => {
  it('does not charge for a day of the trial', () => {
    expect(firstPeriodStart(TRIAL, NOW)).toEqual(TRIAL.trialEndsAt);
    expect(firstPeriodStart(TRIAL, at('2027-01-20'))).toEqual(at('2027-01-20'));
    expect(firstPeriodStart({ ...ACTIVE, status: 'canceled' }, NOW)).toEqual(NOW);
  });

  it('charges for the days used since a period that was not paid in time', () => {
    expect(firstPeriodStart({ ...ACTIVE, status: 'past_due' }, at('2027-02-08'))).toEqual(
      ACTIVE.periodEnd,
    );
  });

  it('makes the invoice of a renewal a week before', () => {
    expect(renewalIsDue(at('2027-02-01'), at('2027-01-25'))).toBe(true);
    expect(renewalIsDue(at('2027-02-01'), at('2027-01-24'))).toBe(false);
  });
});

describe('a trial without an end (ADR-027)', () => {
  it('is that of a development store, and no other subscription', () => {
    const over = new Date('2026-12-29T00:00:00.000Z');
    expect(hasEndlessTrial({ status: 'trialing', trialEndsAt: null })).toBe(true);
    expect(hasEndlessTrial({ status: 'trialing', trialEndsAt: over })).toBe(false);
    expect(hasEndlessTrial({ status: 'active', trialEndsAt: null })).toBe(false);
  });
});
