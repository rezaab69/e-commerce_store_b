import { createUuidV7Generator, manualClock } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import type { EmailMessage } from '../../../runtime/email/email.ts';
import { InProcessRateLimiter } from '../../../runtime/http/rate-limit.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { BucketSignInLimiter } from './bucket-sign-in-limiter.ts';
import { QueuedSignInCodes, signInCodeEmailJob } from './customer-jobs.ts';
import { LocalizedSignInCodeSender } from './sign-in-code-sender.ts';

const clock = manualClock(new Date('2026-12-22T10:00:00.000Z'));
const ids = createUuidV7Generator({ clock });

describe('the email with a sign-in code (IDN-013)', () => {
  it('names the store and shows the code, in the subject too', async () => {
    const sent: EmailMessage[] = [];
    const sender = new LocalizedSignInCodeSender({
      send: (message) => {
        sent.push(message);
        return Promise.resolve();
      },
      close: () => undefined,
    });

    await sender.send({
      to: 'ada@example.test',
      code: '012345',
      storeName: 'Lamps <& Co>',
      locale: 'xx',
    });

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: 'ada@example.test',
      subject: '012345 is your sign-in code for Lamps <& Co>',
    });
    expect(sent[0]?.text).toContain('012345');
    expect(sent[0]?.html).toContain('Lamps &lt;&amp; Co&gt;');
  });
});

describe('the limits on signing in', () => {
  it('count each subject on its own, and say how long to wait', async () => {
    const limiter = new BucketSignInLimiter(new InProcessRateLimiter(clock));
    const rule = { limit: 2, windowSeconds: 60 };
    const ada = { action: 'request', scope: 'email', value: 'ada' } as const;

    expect(await limiter.hit(ada, rule)).toBeNull();
    expect(await limiter.hit(ada, rule)).toBeNull();
    expect(await limiter.hit(ada, rule)).toBe(30);
    expect(await limiter.hit({ ...ada, value: 'eve' }, rule)).toBeNull();
    expect(await limiter.hit({ ...ada, action: 'attempt' }, rule)).toBeNull();
  });
});

describe('asking the worker for a code', () => {
  const storeId = ids.next();
  const codeId = ids.next();
  const context: StoreContext = {
    storeId,
    actor: { kind: 'storefront', client: 'first_party' },
  };

  function requests(add: (name: string, data: unknown) => Promise<{ id?: string }>) {
    const committed: (() => Promise<void>)[] = [];
    const failures: unknown[] = [];
    const codes = new QueuedSignInCodes(
      { name: 'email', add },
      {
        context,
        afterCommit: (work) => {
          committed.push(work);
          return Promise.resolve();
        },
      },
      (error) => failures.push(error),
    );
    const commit = async () => {
      for (const work of committed) await work();
    };
    return { codes, commit, failures };
  }

  it('waits for the commit, and names the request but no code or email', async () => {
    const add = vi.fn<(name: string, data: unknown) => Promise<{ id?: string }>>(() =>
      Promise.resolve({ id: '1' }),
    );
    const { codes, commit, failures } = requests(add);

    await codes.request(codeId);
    expect(add).not.toHaveBeenCalled();
    await commit();

    expect(add.mock.calls[0]?.slice(0, 2)).toEqual([
      signInCodeEmailJob.name,
      { storeId, data: { codeId } },
    ]);
    expect(failures).toEqual([]);
  });

  it('reports a queue that fails or never answers, and does not fail the request', async () => {
    const broken = requests(() => Promise.reject(new Error('down')));
    await broken.codes.request(codeId);
    await broken.commit();
    expect(broken.failures).toHaveLength(1);

    vi.useFakeTimers();
    try {
      const silent = requests(() => new Promise(() => undefined));
      await silent.codes.request(codeId);
      const committed = silent.commit();
      await vi.advanceTimersByTimeAsync(2_000);
      await committed;
      expect(silent.failures).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
