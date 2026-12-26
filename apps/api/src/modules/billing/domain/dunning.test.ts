import { describe, expect, it } from 'vitest';

import { type DunningTerms, graceEndsAt, nextLookAt, reminderAt, reminderKey } from './dunning.ts';

const at = (text: string) => new Date(`${text}T09:00:00.000Z`);

const TRIAL: DunningTerms = {
  status: 'trialing',
  interval: null,
  trialEndsAt: at('2027-01-15'),
  periodStart: null,
  periodEnd: null,
  pastDueAt: null,
  cancelAtPeriodEnd: false,
};

const PAID: DunningTerms = {
  ...TRIAL,
  status: 'active',
  interval: 'month',
  periodStart: at('2027-01-15'),
  periodEnd: at('2027-02-15'),
};

const OVERDUE: DunningTerms = { ...PAID, status: 'past_due', pastDueAt: at('2027-02-15') };

const remind = (terms: DunningTerms, day: string, hasRenewal = true) =>
  reminderAt(terms, { hasRenewal, now: at(day) })?.kind ?? null;

describe('the grace period (BIL-005)', () => {
  it('counts from the day the store was found unpaid, however late that was', () => {
    expect(graceEndsAt(OVERDUE)).toEqual(at('2027-02-22'));
    expect(graceEndsAt({ pastDueAt: at('2027-03-01') })).toEqual(at('2027-03-08'));
    expect(graceEndsAt(PAID)).toBeNull();
  });
});

describe('reminders', () => {
  it('come three days before the end of a trial', () => {
    expect(remind(TRIAL, '2027-01-11')).toBeNull();
    expect(remind(TRIAL, '2027-01-12')).toBe('trial_ending');
  });

  it('come with the invoice of a renewal, and a day before it is due', () => {
    expect(remind(PAID, '2027-02-08', false)).toBeNull();
    expect(remind(PAID, '2027-02-08')).toBe('renewal_ready');
    expect(remind(PAID, '2027-02-14')).toBe('renewal_due');
    expect(remind({ ...PAID, cancelAtPeriodEnd: true }, '2027-02-14')).toBeNull();
  });

  it('warn once more two days before the store stops, and say that it has', () => {
    expect(remind(OVERDUE, '2027-02-15')).toBe('overdue');
    expect(remind(OVERDUE, '2027-02-19')).toBe('overdue');
    expect(remind(OVERDUE, '2027-02-20')).toBe('last_warning');
    expect(remind({ ...OVERDUE, status: 'canceled' }, '2027-02-22')).toBe('stopped');
  });

  it('are told apart by what they say and the date they are about', () => {
    const keys = [
      reminderAt(PAID, { hasRenewal: true, now: at('2027-02-08') }),
      reminderAt(PAID, { hasRenewal: true, now: at('2027-02-14') }),
      reminderAt(
        { ...PAID, periodEnd: at('2027-03-15') },
        { hasRenewal: true, now: at('2027-03-08') },
      ),
    ].map((reminder) => (reminder === null ? null : reminderKey(reminder)));
    expect(new Set(keys).size).toBe(3);
  });
});

describe('when the worker looks again', () => {
  it('is the next moment something happens by itself', () => {
    expect(nextLookAt(TRIAL, at('2027-01-01'))).toEqual(at('2027-01-12'));
    expect(nextLookAt(TRIAL, at('2027-01-12'))).toEqual(at('2027-01-15'));
    expect(nextLookAt(PAID, at('2027-01-15'))).toEqual(at('2027-02-08'));
    expect(nextLookAt(PAID, at('2027-02-08'))).toEqual(at('2027-02-14'));
    expect(nextLookAt(OVERDUE, at('2027-02-15'))).toEqual(at('2027-02-20'));
  });

  it('is at once for what should have happened, and never for one that ended', () => {
    expect(nextLookAt(OVERDUE, at('2027-02-23'))).toEqual(at('2027-02-23'));
    expect(nextLookAt({ ...OVERDUE, status: 'canceled' }, at('2027-02-23'))).toBeNull();
  });
});
