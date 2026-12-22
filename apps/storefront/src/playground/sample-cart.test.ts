import { parseCartAnswer } from '@sb/theme-sdk/runtime';
import { describe, expect, it } from 'vitest';

import { sampleCart } from './sample-cart.ts';

describe('the playground’s cart', () => {
  it('is what a store’s host answers, filled or empty', () => {
    for (const empty of [true, false]) {
      const answer = sampleCart(empty);
      expect(parseCartAnswer(JSON.parse(JSON.stringify(answer)))).toEqual(answer);
      expect(answer.cart?.lines).toHaveLength(empty ? 0 : 3);
    }
  });
});
