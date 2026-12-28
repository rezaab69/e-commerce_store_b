import { WEBHOOK_SECRET_PATTERN } from '@sb/contracts';
import { InvariantError, manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { OutboundFetcher, OutboundRefused } from '../../../runtime/security/outbound-fetcher.ts';
import { OWNER, STORE } from '../test-support/testbed.ts';
import {
  allowedUrl,
  createSecret,
  outboundSender,
  recordGivenUp,
  secretVault,
} from './webhook-adapters.ts';

describe('createSecret', () => {
  it('makes one that nobody guesses, in the form of the contract', () => {
    const secrets = Array.from({ length: 50 }, createSecret);
    expect(new Set(secrets).size).toBe(50);
    for (const secret of secrets) expect(secret).toMatch(WEBHOOK_SECRET_PATTERN);
  });
});

describe('allowedUrl', () => {
  const isAllowed = allowedUrl(new OutboundFetcher());

  it('lets public addresses through, and no other', () => {
    expect(isAllowed('https://erp.example.com/hooks')).toBe(true);
    expect(isAllowed('http://erp.example.com/hooks')).toBe(false);
    expect(isAllowed('https://erp.example.com:8443/hooks')).toBe(false);
  });

  it('hides no other failure', () => {
    const broken = allowedUrl({
      checkUrl: () => {
        throw new Error('broken');
      },
    });
    expect(() => broken('https://erp.example.com')).toThrow('broken');
  });
});

describe('outboundSender', () => {
  const failing = (error: Error) =>
    outboundSender({ post: () => Promise.reject(error) })('https://erp.example.com', '{}', {});

  it('answers the status of the address', async () => {
    const send = outboundSender({ post: () => Promise.resolve(503) });
    expect(await send('https://erp.example.com', '{}', {})).toEqual({ status: 503 });
  });

  it.each([
    ['timeout', 'timeout'],
    ['unresolved', 'unresolved'],
    ['network', 'network'],
    ['address', 'refused'],
  ] as const)('says %s as %s', async (reason, failure) => {
    expect(await failing(new OutboundRefused(reason, 'No.'))).toEqual({ failure });
  });

  it('hides no other failure', async () => {
    await expect(failing(new Error('broken'))).rejects.toThrow('broken');
  });
});

describe('secretVault', () => {
  it('binds a secret to its store and its webhook', async () => {
    const contexts: unknown[] = [];
    const vault = secretVault(
      {
        seal: (secret, context) => {
          contexts.push(context);
          return Promise.resolve({ ciphertext: Buffer.from(secret), keyId: 'k' });
        },
        open: ({ ciphertext }, context) => {
          contexts.push(context);
          return Promise.resolve(ciphertext.toString());
        },
      },
      { context: { storeId: STORE } } as never,
    );
    const sealed = await vault.seal(OWNER, 'whsec_x');
    expect(await vault.open(STORE, OWNER, sealed)).toBe('whsec_x');
    expect(contexts[0]).toEqual(contexts[1]);
    expect(JSON.stringify(contexts[0])).toContain(OWNER);
  });
});

describe('recordGivenUp', () => {
  it('needs an open unit of work', async () => {
    const units = { controlTransaction: () => undefined } as never;
    const gaveUp = recordGivenUp(units, manualClock('2026-12-28T10:00:00.000Z'));
    await expect(gaveUp({} as never)).rejects.toThrow(InvariantError);
  });
});
