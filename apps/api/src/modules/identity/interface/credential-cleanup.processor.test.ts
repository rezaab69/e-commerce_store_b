import { describe, expect, it } from 'vitest';

import type { IdentityUseCases } from '../application/use-cases.ts';
import {
  CredentialCleanupProcessor,
  credentialCleanupJob,
} from './credential-cleanup.processor.ts';

describe('CredentialCleanupProcessor (security §9)', () => {
  it('runs nightly and reports what it deleted', async () => {
    const useCases = {
      deleteSpentCredentials: { execute: () => Promise.resolve({ sessions: 3, tokens: 2 }) },
    } as unknown as IdentityUseCases;

    await expect(new CredentialCleanupProcessor(useCases).process()).resolves.toEqual({
      sessions: 3,
      tokens: 2,
    });
    expect(credentialCleanupJob).toMatchObject({
      queue: 'scheduled',
      name: 'scheduled.identity_cleanup',
      schedule: '40 3 * * *',
    });
  });
});
