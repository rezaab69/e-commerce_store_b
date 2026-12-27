import { describe, expect, it } from 'vitest';

import { handleIssues, normalizeHandle, RESERVED_HANDLES } from './handle.ts';
import { STORE_TRANSITIONS, transitionStore } from './lifecycle.ts';
import { storeProfileIssues } from './store-profile.ts';

describe('store handles (P1.2.3, DOM-001)', () => {
  it('accepts 3 to 40 lowercase letters, digits and single hyphens, starting with a letter', () => {
    for (const handle of ['abc', 'lamps', 'north-wind-2', `a${'b'.repeat(39)}`]) {
      expect(handleIssues(handle), handle).toEqual([]);
    }
  });

  it('refuses handles of the wrong length or form, one issue each', () => {
    expect(handleIssues('ab')).toMatchObject([{ path: 'handle', code: 'too_small' }]);
    expect(handleIssues(`a${'b'.repeat(40)}`)).toMatchObject([{ code: 'too_big' }]);
    for (const handle of ['1lamps', 'lamps-', 'lamp--shop', 'Lamps', 'lamp_shop', 'lämps']) {
      expect(handleIssues(handle), handle).toMatchObject([{ code: 'invalid_format' }]);
    }
  });

  it('refuses the names the platform itself serves', () => {
    for (const handle of ['admin', 'api', 'cdn', 'www', 'mail', 'console', 'status']) {
      expect(handleIssues(handle), handle).toMatchObject([{ code: 'reserved' }]);
    }
    expect(RESERVED_HANDLES.has('cdn')).toBe(true);
  });

  it('is compared without case and surrounding spaces', () => {
    expect(normalizeHandle('  Lamps ')).toBe('lamps');
  });
});

describe('store lifecycle (TEN-006)', () => {
  const now = new Date('2026-11-22T10:00:00.000Z');
  const day = 24 * 3_600_000;

  it('allows exactly the listed transitions, and nothing else', () => {
    const statuses = Object.keys(STORE_TRANSITIONS) as (keyof typeof STORE_TRANSITIONS)[];
    for (const from of statuses) {
      for (const to of statuses) {
        const allowed = STORE_TRANSITIONS[from].includes(to);
        const result = transitionStore(
          { status: from, closedAt: null, suspendedBy: null },
          to,
          now,
        );
        expect(result.ok, `${from} → ${to}`).toBe(allowed);
      }
    }
  });

  it('records when a store closes, and forgets it when the store reopens', () => {
    const closing = transitionStore(
      { status: 'active', closedAt: null, suspendedBy: null },
      'closed',
      now,
    );
    const reopening = transitionStore(
      { status: 'closed', closedAt: new Date(now.getTime() - 29 * day), suspendedBy: null },
      'active',
      now,
    );

    expect(closing).toEqual({
      ok: true,
      value: { status: 'closed', closedAt: now, suspendedBy: null, statusChangedAt: now },
    });
    expect(reopening).toEqual({
      ok: true,
      value: { status: 'active', closedAt: null, suspendedBy: null, statusChangedAt: now },
    });
  });

  it('reopens a closed store only within 30 days of closing (security §9)', () => {
    const result = transitionStore(
      { status: 'closed', closedAt: new Date(now.getTime() - 30 * day), suspendedBy: null },
      'active',
      now,
    );

    expect(result).toEqual({ ok: false, error: 'reopen_window_passed' });
  });

  it('remembers who suspended it, also while it is closed', () => {
    const active = { status: 'active', closedAt: null, suspendedBy: null } as const;
    const byBilling = transitionStore(active, 'suspended', now, 'billing');
    const byStaff = transitionStore(active, 'suspended', now);
    const closed = transitionStore(
      { status: 'suspended', closedAt: null, suspendedBy: 'platform' },
      'closed',
      now,
    );

    expect(byBilling).toMatchObject({ ok: true, value: { suspendedBy: 'billing' } });
    expect(byStaff).toMatchObject({ ok: true, value: { suspendedBy: 'platform' } });
    expect(closed).toMatchObject({ ok: true, value: { suspendedBy: 'platform' } });
  });

  it('lets staff take over a suspension that a payment would lift, and not the reverse', () => {
    const stopped = (suspendedBy: 'billing' | 'platform') =>
      ({ status: 'suspended', closedAt: null, suspendedBy }) as const;

    expect(transitionStore(stopped('billing'), 'suspended', now)).toMatchObject({
      ok: true,
      value: { suspendedBy: 'platform' },
    });
    expect(transitionStore(stopped('platform'), 'suspended', now, 'billing').ok).toBe(false);
    expect(transitionStore(stopped('platform'), 'suspended', now).ok).toBe(false);
  });

  it('refuses a transition to the same status', () => {
    expect(
      transitionStore({ status: 'trial', closedAt: null, suspendedBy: null }, 'trial', now),
    ).toEqual({
      ok: false,
      error: 'invalid_transition',
    });
  });
});

describe('store profile (TEN-002)', () => {
  const valid = {
    name: 'Northwind Lamps',
    countryCode: 'DE',
    currencyCode: 'EUR',
    timezone: 'Europe/Berlin',
    defaultLocale: 'de',
  };

  it('accepts a known country, currency, IANA time zone and BCP 47 language', () => {
    expect(storeProfileIssues(valid)).toEqual([]);
    expect(storeProfileIssues({ ...valid, timezone: 'UTC', defaultLocale: 'pt-BR' })).toEqual([]);
  });

  it('refuses unknown values, naming each field', () => {
    const issues = storeProfileIssues({
      name: '   ',
      countryCode: 'EU',
      currencyCode: 'XYZ',
      timezone: 'Mars/Olympus',
      defaultLocale: 'not a language',
    });

    expect(issues.map(({ path, code }) => `${path}:${code}`)).toEqual([
      'name:too_small',
      'countryCode:unknown_country',
      'currencyCode:unknown_currency',
      'timezone:unknown_time_zone',
      'defaultLocale:unknown_locale',
    ]);
  });

  it('checks only the fields it is given, for updates', () => {
    expect(storeProfileIssues({ timezone: 'Asia/Tehran' })).toEqual([]);
    expect(storeProfileIssues({ name: 'x'.repeat(101) })).toMatchObject([
      { path: 'name', code: 'too_big' },
    ]);
  });
});
