import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { JobQueue } from '../../../runtime/queue/job.ts';
import { invitationEmailJob, QueuedInvitationEmailRequests } from './invitation-email-queue.ts';

const invitationId = '0190f8a4-3b2c-7d6e-8f00-123456789abc' as Uuid;

/** A unit of work that holds after-commit work until `commit`. */
function unit() {
  const pending: (() => Promise<void>)[] = [];
  return {
    afterCommit: (work: () => Promise<void>) => {
      pending.push(work);
      return Promise.resolve();
    },
    commit: () => Promise.all(pending.splice(0).map((work) => work())),
  };
}

describe('QueuedInvitationEmailRequests', () => {
  it('enqueues the invitation once the unit of work has committed', async () => {
    const added: { name: string; data: unknown }[] = [];
    const queue: JobQueue = {
      name: 'email',
      add: (name, data) => {
        added.push({ name, data });
        return Promise.resolve({ id: '1' });
      },
    };
    const units = unit();

    await new QueuedInvitationEmailRequests(queue, units, () => undefined).request(invitationId);
    const before = [...added];
    await units.commit();

    expect(before).toEqual([]);
    expect(added).toEqual([{ name: 'email.invitation', data: { invitationId } }]);
    expect(invitationEmailJob.queue).toBe('email');
  });

  it('reports a queue that fails or does not answer, without failing the request', async () => {
    const failures: unknown[] = [];
    const broken: JobQueue = { name: 'email', add: () => Promise.reject(new Error('down')) };
    const stalled: JobQueue = { name: 'email', add: () => new Promise(() => undefined) };
    const units = unit();

    await new QueuedInvitationEmailRequests(broken, units, (e) => failures.push(e)).request(
      invitationId,
    );
    await new QueuedInvitationEmailRequests(stalled, units, (e) => failures.push(e), 10).request(
      invitationId,
    );
    await units.commit();

    expect(failures).toHaveLength(2);
  });
});
