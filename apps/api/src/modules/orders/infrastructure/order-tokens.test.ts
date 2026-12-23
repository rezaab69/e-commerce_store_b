import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { KeyedOrderTokens } from './order-tokens.ts';

const OLD = `old:${'11'.repeat(32)}`;
const NEW = `new:${'22'.repeat(32)}`;
const ORDER = '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid;
const OTHER = '0193a9c4-1a2b-7c3d-8e4f-000000000002' as Uuid;

describe('the token of an order’s status page (P4.7.6)', () => {
  it('is the same for an order each time, and another for every order and key', () => {
    const tokens = new KeyedOrderTokens(OLD);
    const token = tokens.create(ORDER);

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokens.create(ORDER)).toBe(token);
    expect(tokens.create(OTHER)).not.toBe(token);
    expect(new KeyedOrderTokens(NEW).create(ORDER)).not.toBe(token);
  });

  it('is found again after the key was rotated, while the ring has the old one', () => {
    const before = new KeyedOrderTokens(OLD);
    const token = before.create(ORDER);
    const hash = before.hash(token);

    expect(new KeyedOrderTokens(`${NEW},${OLD}`).recover(ORDER, hash)).toBe(token);
    expect(() => new KeyedOrderTokens(NEW).recover(ORDER, hash)).toThrow('stays in the ring');
  });
});
