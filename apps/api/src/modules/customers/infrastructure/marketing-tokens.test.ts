import { MARKETING_TOKEN_PATTERN } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { KeyedMarketingTokens } from './marketing-tokens.ts';

const STORE = '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid;
const OTHER = '0193a9c4-1a2b-7c3d-8e4f-000000000002' as Uuid;
const CUSTOMER = '0193a9c4-1a2b-7c3d-8e4f-00000000000a' as Uuid;
const key = (id: string, byte: number) => `${id}:${Buffer.alloc(32, byte).toString('hex')}`;

describe('the link of a marketing email (MKT-003)', () => {
  const tokens = new KeyedMarketingTokens(key('a', 1));

  it('names its customer, on its own store alone', () => {
    const token = tokens.create(STORE, CUSTOMER);
    expect(token).toMatch(MARKETING_TOKEN_PATTERN);
    expect(tokens.read(STORE, token)).toBe(CUSTOMER);
    expect(tokens.read(OTHER, token)).toBeNull();
  });

  it('is nobody’s when it was changed or made up', () => {
    const token = tokens.create(STORE, CUSTOMER);
    const [id = '', proof = ''] = token.split('.');
    const another = Buffer.from(OTHER.replaceAll('-', ''), 'hex').toString('base64url');
    for (const forged of [`${another}.${proof}`, `${id}.${'A'.repeat(43)}`, `${id}.`, '', 'x.y']) {
      expect(tokens.read(STORE, forged), forged).toBeNull();
    }
  });

  it('keeps working after the keys were rotated, as long as its key is in the ring', () => {
    const token = tokens.create(STORE, CUSTOMER);
    const rotated = new KeyedMarketingTokens(`${key('b', 2)},${key('a', 1)}`);
    expect(rotated.read(STORE, token)).toBe(CUSTOMER);
    expect(new KeyedMarketingTokens(key('b', 2)).read(STORE, token)).toBeNull();
  });
});
