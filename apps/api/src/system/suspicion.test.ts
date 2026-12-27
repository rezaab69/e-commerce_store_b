import { describe, expect, it } from 'vitest';

import { borrowedName, emailIsUnwanted, isDisposable, paymentsLookTried } from './suspicion.ts';

describe('what asks for a look at a store (P7.8.3)', () => {
  it.each([
    ['zarinpal-login', 'zarinpal'],
    ['Z4RINPAL.shop', 'zarinpal'],
    ['pay-pal-help.stores.example', 'paypal'],
    ['d1g1kala', null],
    ['apple-support', 'apple'],
    ['Apple Pay', 'apple'],
    ['فروشگاه ديجي كالا', 'دیجی‌کالا'],
    ['ثبت نام یارانه', 'یارانه'],
  ])('%j borrows %j', (text, name) => {
    expect(borrowedName(text)).toBe(name);
  });

  it.each(['Green Apple Orchard', 'lamps', 'amazon-river-photos', 'Pineapple', 'کتاب ملت ایران'])(
    'leaves %j alone',
    (text) => {
      expect(borrowedName(text)).toBeNull();
    },
  );

  it('knows mailboxes that are thrown away, also under a name of their own', () => {
    expect(isDisposable('a@Mailinator.com')).toBe(true);
    expect(isDisposable('a@box.yopmail.com')).toBe(true);
    expect(isDisposable('a@notmailinator.com')).toBe(false);
    expect(isDisposable('a@gmail.com')).toBe(false);
  });

  it('sees cards being tried, and not a bad evening', () => {
    expect(paymentsLookTried({ failed: 18, total: 20 })).toBe(true);
    expect(paymentsLookTried({ failed: 10, total: 20 })).toBe(false);
    expect(paymentsLookTried({ failed: 5, total: 5 })).toBe(false);
  });

  it('sees email that nobody wants, by share and not by a single complaint', () => {
    expect(emailIsUnwanted({ sent: 500, bounced: 0, complained: 3 })).toBe(true);
    expect(emailIsUnwanted({ sent: 50, bounced: 0, complained: 2 })).toBe(false);
    expect(emailIsUnwanted({ sent: 100_000, bounced: 90, complained: 10 })).toBe(false);
    expect(emailIsUnwanted({ sent: 100, bounced: 25, complained: 0 })).toBe(true);
  });
});
