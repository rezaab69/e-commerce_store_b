import { CHECKOUT_FIELD_RULES, CHECKOUT_RECOVERY_HOURS_MAX } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_CHECKOUT,
  FIELD_RULES,
  readCheckoutDocument,
  RECOVERY_HOURS_MAX,
} from './checkout-settings.ts';

describe('the checkout settings as stored (CHK-011)', () => {
  it('have a default for every part a store has not set, or that is malformed', () => {
    expect(readCheckoutDocument({})).toEqual(DEFAULT_CHECKOUT);
    expect(readCheckoutDocument(null)).toEqual(DEFAULT_CHECKOUT);
    expect(readCheckoutDocument({ phone: 'always', orderNotes: 'yes' })).toEqual(DEFAULT_CHECKOUT);
    for (const afterHours of [0, 1.5, 73, '10']) {
      const document = { recovery: { afterHours, discountCode: 5 } };
      expect(readCheckoutDocument(document)).toEqual(DEFAULT_CHECKOUT);
    }
  });

  it('are what the merchant chose', () => {
    const chosen = {
      phone: 'required',
      company: 'optional',
      orderNotes: true,
      marketingOptIn: false,
      termsRequired: true,
      captureMode: 'manual',
      recovery: { enabled: false, afterHours: 24, discountCode: 'BACK' },
    };

    expect(readCheckoutDocument({ ...chosen, later: 1 })).toEqual(chosen);
  });

  it('know the rules of the contract', () => {
    expect(RECOVERY_HOURS_MAX).toBe(CHECKOUT_RECOVERY_HOURS_MAX);
    expect(FIELD_RULES).toEqual(CHECKOUT_FIELD_RULES);
  });
});
