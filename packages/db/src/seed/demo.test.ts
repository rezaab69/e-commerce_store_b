import { argon2Sync, timingSafeEqual } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { DEMO_PASSWORD, DEMO_PASSWORD_HASH, DEMO_STORES, DEMO_USERS } from './demo.ts';
import { LARGE_STORE_HANDLE } from './large-catalog.ts';
import { seedSteps } from './steps.ts';

describe('the demo seed', () => {
  it('stores DEMO_PASSWORD as Argon2id with the identity module’s parameters', () => {
    const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(
      DEMO_PASSWORD_HASH,
    );
    expect(match?.slice(1, 4)).toEqual(['19456', '3', '1']);
    const [, memory, passes, parallelism, salt = '', hash = ''] = match ?? [];
    const expected = Buffer.from(hash, 'base64');

    const derived = argon2Sync('argon2id', {
      message: DEMO_PASSWORD,
      nonce: Buffer.from(salt, 'base64'),
      memory: Number(memory),
      passes: Number(passes),
      parallelism: Number(parallelism),
      tagLength: expected.length,
    });

    expect(timingSafeEqual(derived, expected)).toBe(true);
  });

  it('has distinct users and three stores, the large one among them', () => {
    expect(new Set(DEMO_USERS.map(({ email }) => email)).size).toBe(DEMO_USERS.length);
    expect(new Set(DEMO_USERS.map(({ role }) => role)).size).toBe(DEMO_USERS.length);
    expect(DEMO_STORES.map(({ handle }) => handle)).toEqual([
      'demo-lamps',
      'demo-tees',
      LARGE_STORE_HANDLE,
    ]);
  });

  it('are the steps of pnpm db:seed', () => {
    expect(seedSteps({ storesDomain: 'stores.localhost' }).map(({ name }) => name)).toEqual([
      'demo-organization',
      'large-catalog',
    ]);
  });
});
