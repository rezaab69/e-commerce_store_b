import { CUSTOMER_TOKEN_PATTERN } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { KeyedSignInSecrets } from './sign-in-secrets.ts';

const OLD = `old:${'ab'.repeat(32)}`;
const NEW = `new:${'cd'.repeat(32)}`;
const ID = '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid;
const OTHER = '0193a9c4-1a2b-7c3d-8e4f-000000000002' as Uuid;

describe('the secrets of a sign-in (security §5.2)', () => {
  it('make codes of six digits', () => {
    const secrets = new KeyedSignInSecrets(OLD);
    for (let count = 0; count < 200; count += 1) expect(secrets.createCode()).toMatch(/^\d{6}$/);
  });

  it('match a code only of its own request, with the key that made it', () => {
    const secrets = new KeyedSignInSecrets(OLD);
    const hash = secrets.hashCode(ID, '012345');

    expect(hash).not.toContain('012345');
    expect(secrets.matchesCode(ID, '012345', hash)).toBe(true);
    expect(secrets.matchesCode(ID, '012346', hash)).toBe(false);
    expect(secrets.matchesCode(OTHER, '012345', hash)).toBe(false);
    expect(new KeyedSignInSecrets(NEW).matchesCode(ID, '012345', hash)).toBe(false);
    expect(new KeyedSignInSecrets(`${NEW},${OLD}`).matchesCode(ID, '012345', hash)).toBe(true);
  });

  it('make tokens as the contract wants them', () => {
    const secrets = new KeyedSignInSecrets(OLD);
    const { token, hash } = secrets.createToken();

    expect(token).toMatch(CUSTOMER_TOKEN_PATTERN);
    expect(secrets.hashToken(token)).toBe(hash);
  });
});
