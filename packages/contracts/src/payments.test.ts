import { describe, expect, it } from 'vitest';

import {
  createPaymentProvider,
  PAYMENT_ROUTES,
  PaymentProvider,
  updatePaymentProvider,
} from './payments.ts';

const merchantId = '1344B5D4-0048-11E8-94DB-005056A205BE';

describe('payment methods in the contracts (PAY-003, PAY-006, PAY-007)', () => {
  it('takes a gateway with its credentials, disabled unless asked', () => {
    const body = createPaymentProvider.body.parse({
      provider: 'zarinpal',
      mode: 'test',
      displayName: ' Online ',
      credentials: { merchantId },
    });

    expect(body).toEqual({
      provider: 'zarinpal',
      mode: 'test',
      displayName: 'Online',
      credentials: { merchantId: merchantId.toLowerCase() },
      enabled: false,
    });
  });

  it('takes a manual method with instructions, and neither a mode nor credentials', () => {
    const manual = { provider: 'bank_transfer', displayName: 'Bank transfer' };

    expect(createPaymentProvider.body.parse(manual)).toEqual({
      ...manual,
      instructions: '',
      enabled: false,
    });
    expect(createPaymentProvider.body.safeParse({ ...manual, mode: 'test' }).success).toBe(false);
    expect(
      createPaymentProvider.body.safeParse({ ...manual, credentials: { merchantId } }).success,
    ).toBe(false);
  });

  it.each([
    { provider: 'zarinpal', mode: 'test', displayName: 'Online' },
    { provider: 'zarinpal', mode: 'test', displayName: 'Online', credentials: { merchantId: 'x' } },
    { provider: 'zarinpal', displayName: 'Online', credentials: { merchantId } },
    { provider: 'other', displayName: 'Online' },
    { provider: 'cash_on_delivery', displayName: ' ' },
  ])('refuses %j', (body) => {
    expect(createPaymentProvider.body.safeParse(body).success).toBe(false);
  });

  it('never echoes a rejected credential in the message', () => {
    const parsed = updatePaymentProvider.body.safeParse({
      credentials: { merchantId: 'sk-1234!' },
    });
    expect(parsed.success).toBe(false);

    expect(JSON.stringify(parsed.error?.issues)).not.toContain('sk-1234');
  });

  it('has no field in any answer that could hold a credential', () => {
    const answered = Object.keys(PaymentProvider.shape);

    expect(answered).not.toContain('credentials');
    const permissions = PAYMENT_ROUTES.flatMap((route) =>
      'permission' in route ? [route.permission] : [],
    );
    expect(new Set(permissions)).toEqual(new Set(['payments:manage']));
  });
});
