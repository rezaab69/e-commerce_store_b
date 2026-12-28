import { describe, expect, it } from 'vitest';

import { bearerTokenOf } from './api-clients.ts';

describe('bearerTokenOf', () => {
  it('reads the token of the Bearer scheme, in any case', () => {
    expect(bearerTokenOf('Bearer sbt_abc')).toBe('sbt_abc');
    expect(bearerTokenOf('bearer   sbt_abc ')).toBe('sbt_abc');
  });

  it('is a token that opens nothing when none can be read', () => {
    for (const header of ['Bearer', 'Bearer ', 'Bearer a b'])
      expect(bearerTokenOf(header)).toBe('');
  });

  it('leaves other schemes to whom they are for', () => {
    for (const header of [undefined, '', 'Basic YTpi', 'Bearerish x']) {
      expect(bearerTokenOf(header)).toBeNull();
    }
  });
});
