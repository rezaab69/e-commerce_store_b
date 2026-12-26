import { money } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { CartView } from '../../cart/index.ts';
import { ADDRESS, CARD, CASH, readyView } from '../test-support/testbed.ts';
import { draftOf } from './draft.ts';

const SETTINGS = {
  phone: 'optional',
  company: 'hidden',
  orderNotes: false,
  marketingOptIn: true,
  termsRequired: false,
  captureMode: 'automatic',
  recovery: { enabled: true, afterHours: 10, discountCode: '' },
  version: 1,
} as const;
const AGREED = { termsAccepted: false, expectedTotal: null };
const DETAILS = { locale: 'en', method: CARD };

function pathsOf(view: CartView, settings: Parameters<typeof draftOf>[1] = SETTINGS) {
  const result = draftOf(view, settings, AGREED, DETAILS);
  return result.ok ? [] : result.error.issues.map(({ path, code }) => `${path} ${code}`);
}

describe('what the checkout asks for (CHK-001, CHK-003, CHK-011)', () => {
  it('freezes a complete cart with its totals and how it is paid', () => {
    const view = readyView({ note: 'Ring', attributes: [{ name: 'gift', value: 'yes' }] });

    expect(draftOf(view, SETTINGS, AGREED, DETAILS)).toMatchObject({
      ok: true,
      value: {
        email: 'ada@example.test',
        note: 'Ring',
        lines: [{ title: 'Mug', quantity: 1, requiresShipping: true }],
        totals: { total: { amount: 2_490 } },
        taxedAt: { countryCode: 'DE' },
        payment: { provider: 'fake', name: 'Card' },
        test: true,
      },
    });
    expect(draftOf(view, SETTINGS, AGREED, { locale: 'en', method: null })).toMatchObject({
      value: { payment: null, test: false },
    });
    expect(draftOf(view, SETTINGS, AGREED, { locale: 'en', method: CASH })).toMatchObject({
      value: { payment: { instructions: 'Have it ready.' }, test: false },
    });
  });

  it('names everything missing at once', () => {
    expect(
      pathsOf(
        readyView({ email: null, shippingAddress: null }, { shipping: { kind: 'address_needed' } }),
      ),
    ).toEqual(['email required', 'shippingAddress required']);
    expect(pathsOf(readyView({}, { lines: [] }))).toEqual(['lines empty']);
    expect(pathsOf(readyView({}, { shippingRate: null }))).toEqual(['shippingRate required']);
    expect(
      pathsOf(readyView({}, { shipping: { kind: 'unavailable', reason: 'no_zone' } })),
    ).toEqual(['shippingAddress no_zone']);
  });

  it('asks for what the merchant requires, of the billing address too', () => {
    const strict = {
      ...SETTINGS,
      phone: 'required',
      company: 'required',
      termsRequired: true,
    } as const;

    expect(pathsOf(readyView({ billingAddress: { ...ADDRESS, lastName: '' } }), strict)).toEqual([
      'phone required',
      'shippingAddress.company required',
      'billingAddress.lastName required',
      'billingAddress.company required',
      'termsAccepted required',
    ]);
  });

  it('asks nothing about an address when nothing ships, and drops a hidden phone', () => {
    const view = readyView(
      { shippingAddress: null, phone: '123' },
      { requiresShipping: false, shipping: { kind: 'not_required' }, shippingRate: null },
    );

    expect(draftOf(view, { ...SETTINGS, phone: 'hidden' }, AGREED, DETAILS)).toMatchObject({
      ok: true,
      value: { shippingAddress: null, phone: '' },
    });
  });

  it('refuses what can no longer be bought, and another total than the one shown', () => {
    const [line] = readyView().lines;
    const gone = readyView(
      {},
      {
        lines: [
          {
            ...line!,
            availability: { available: false, reason: 'insufficient_stock', quantityAvailable: 0 },
          },
        ],
      },
    );
    expect(draftOf(gone, SETTINGS, AGREED, DETAILS)).toMatchObject({
      error: { code: 'insufficient_stock', meta: { available: 0 } },
    });
    const shown = { termsAccepted: false, expectedTotal: money(1, 'EUR') };
    expect(draftOf(readyView(), SETTINGS, shown, DETAILS)).toMatchObject({
      error: { code: 'conflict', meta: { reason: 'total_changed' } },
    });
  });
});
