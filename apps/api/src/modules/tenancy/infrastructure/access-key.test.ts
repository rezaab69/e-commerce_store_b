// The key a visitor of a password-protected store holds (TEN-007).
import type { Uuid } from '@sb/core';
import { expect, it } from 'vitest';

import { storefrontAccessKey } from './access-key.ts';

const STORE = '0199d1c2-0000-7000-8000-000000000001' as Uuid;
const OTHER_STORE = '0199d1c2-0000-7000-8000-000000000002' as Uuid;

it('makes a key that only this platform makes, for one store and one password', () => {
  const ring = `k:${'ab'.repeat(32)}`;
  const key = storefrontAccessKey(ring)(STORE, 'hash');
  expect(key).toMatch(/^[\w-]{43}$/);
  expect(storefrontAccessKey(ring)(STORE, 'hash')).toBe(key);
  expect(storefrontAccessKey(ring)(STORE, 'other')).not.toBe(key);
  expect(storefrontAccessKey(ring)(OTHER_STORE, 'hash')).not.toBe(key);
  expect(storefrontAccessKey(`k:${'cd'.repeat(32)}`)(STORE, 'hash')).not.toBe(key);
});
