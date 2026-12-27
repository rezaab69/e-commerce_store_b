import { expect, it } from 'vitest';

import { visitorAddress } from './visitor.ts';

it('is the address that the outermost trusted proxy saw', () => {
  expect(visitorAddress('6.6.6.6, 203.0.113.7', 1)).toBe('203.0.113.7');
  expect(visitorAddress('203.0.113.7, 10.0.0.1', 2)).toBe('203.0.113.7');
  expect(visitorAddress('2001:db8::1', 1)).toBe('2001:db8::1');
});

it('is unknown without a proxy, or when it is no address', () => {
  expect(visitorAddress('203.0.113.7', 0)).toBeNull();
  expect(visitorAddress(null, 1)).toBeNull();
  expect(visitorAddress('203.0.113.7', 3)).toBeNull();
  expect(visitorAddress('unknown!', 1)).toBeNull();
});
