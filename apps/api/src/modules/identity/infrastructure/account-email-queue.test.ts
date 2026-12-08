import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { JobQueue } from '../../../runtime/queue/job.ts';
import { accountEmailJob, QueuedAccountEmailRequests } from './account-email-queue.ts';

const userId = '0190f8a4-3b2c-7d6e-8f00-123456789abc' as Uuid;

describe('QueuedAccountEmailRequests', () => {
  it('enqueues the kind of email and the account, and nothing else', async () => {
    const added: { name: string; data: unknown }[] = [];
    const queue: JobQueue = {
      name: 'email',
      add: (name, data) => {
        added.push({ name, data });
        return Promise.resolve({ id: '1' });
      },
    };

    await new QueuedAccountEmailRequests(queue, () => undefined).request('verify_email', userId);

    expect(added).toEqual([{ name: 'email.account', data: { kind: 'verify_email', userId } }]);
    expect(accountEmailJob.queue).toBe('email');
  });

  it('reports a queue that fails or does not answer, without failing the request', async () => {
    const failures: unknown[] = [];
    const broken: JobQueue = { name: 'email', add: () => Promise.reject(new Error('down')) };
    const stalled: JobQueue = { name: 'email', add: () => new Promise(() => undefined) };

    await new QueuedAccountEmailRequests(broken, (error) => failures.push(error)).request(
      'password_reset',
      userId,
    );
    await new QueuedAccountEmailRequests(stalled, (error) => failures.push(error), 10).request(
      'password_reset',
      userId,
    );

    expect(failures).toHaveLength(2);
  });
});
