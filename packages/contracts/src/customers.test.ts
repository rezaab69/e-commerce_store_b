import { describe, expect, it } from 'vitest';

import { ROLE_DEFINITIONS } from './permissions.ts';
import {
  eraseCustomer,
  exportCustomerData,
  CustomerAddressInput,
  createCustomer,
  CUSTOMER_ROUTES,
  CustomerProfile,
  requestCustomerCode,
  SHOPPER_ACCOUNT_ROUTES,
  updateCustomerAddress,
  verifyCustomerCode,
} from './customers.ts';
import { defineRoute } from './route.ts';

describe('the customers contracts (P4-WP3)', () => {
  it('ask for a session on every shopper route but those that sign in', () => {
    const open = SHOPPER_ACCOUNT_ROUTES.filter((route) => !('customerToken' in route));

    expect(open).toEqual([requestCustomerCode, verifyCustomerCode]);
    for (const route of SHOPPER_ACCOUNT_ROUTES) expect(route).not.toHaveProperty('cacheable');
  });

  it('let staff read with one permission and change with another', () => {
    const own = new Map<string, string>([
      [exportCustomerData.operationId, 'customers:export'],
      [eraseCustomer.operationId, 'customers:erase'],
    ]);
    for (const route of CUSTOMER_ROUTES) {
      expect(route.permission, route.operationId).toBe(
        own.get(route.operationId) ??
          (route.method === 'GET' ? 'customers:read' : 'customers:write'),
      );
    }
  });

  it('have who erases a customer prove who they are, and leave support out of both (P7.6.1)', () => {
    expect(eraseCustomer.stepUp).toBe(true);
    for (const { permission } of [exportCustomerData, eraseCustomer]) {
      expect(ROLE_DEFINITIONS.admin.permissions).toContain(permission);
      expect(ROLE_DEFINITIONS.order_fulfiller.permissions).not.toContain(permission);
    }
  });

  it('keep the merchant’s note and tags from the shopper', () => {
    expect(Object.keys(CustomerProfile.shape)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^(?:note|tags)$/)]),
    );
  });

  it('take a customer with an email only, trimmed, with each tag once', () => {
    expect(createCustomer.body.parse({ email: 'ada@example.test' })).toEqual({
      email: 'ada@example.test',
      firstName: '',
      lastName: '',
      phone: '',
      note: '',
      tags: [],
      acceptsMarketing: false,
    });
    const refused = [
      {},
      { email: 'ada' },
      { email: 'ada@example.test', tags: ['VIP', 'vip'] },
      { email: 'ada@example.test', phone: 'call me' },
    ];
    for (const body of refused) expect(createCustomer.body.safeParse(body).success).toBe(false);
  });

  it('take a phone number however it is written', () => {
    for (const phone of ['', '+98 21 1234 5678', '(030) 123-456', '0171.234567']) {
      const body = { email: 'ada@example.test', phone };
      expect(createCustomer.body.safeParse(body).success, phone).toBe(true);
    }
  });

  it('need a street and a country of an address, and only ever make it the default', () => {
    expect(CustomerAddressInput.safeParse({ address1: '1 Main St' }).success).toBe(false);
    expect(CustomerAddressInput.parse({ address1: '1 Main St', countryCode: 'DE' })).toMatchObject({
      city: '',
      isDefault: false,
    });
    expect(updateCustomerAddress.body.safeParse({ isDefault: false }).success).toBe(false);
  });

  it('take a code of six digits', () => {
    for (const [code, valid] of [
      ['012345', true],
      ['12345', false],
      ['1234567', false],
      ['12a456', false],
    ] as const) {
      const body = { email: 'ada@example.test', code };
      expect(verifyCustomerCode.body.safeParse(body).success, code).toBe(valid);
    }
  });

  it('refuse a customer token outside the Storefront API', () => {
    expect(() => defineRoute({ ...createCustomer, customerToken: true })).toThrow(
      'only a Storefront API route takes a customer token',
    );
  });
});
