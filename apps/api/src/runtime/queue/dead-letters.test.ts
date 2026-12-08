import { manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { type DeadLetterQueue, deadLetterId, DeadLetters } from './dead-letters.ts';

describe('DeadLetters', () => {
  it('keeps a failed job once, with its data, reason and attempts', async () => {
    const added: Parameters<DeadLetterQueue['add']>[] = [];
    const queue: DeadLetterQueue = {
      add: (...args) => {
        added.push(args);
        return Promise.resolve();
      },
    };
    const letters = new DeadLetters(queue, () => manualClock('2026-12-08T10:00:00Z').now());

    await letters.keep(
      { id: '7', name: 'events.deliver', data: { a: 1 }, queueName: 'events', attemptsMade: 7 },
      new Error('handler failed'),
    );
    await letters.keep(
      { name: 'email.send', data: null, queueName: 'email', attemptsMade: 0 },
      'not an error',
    );

    expect(added).toEqual([
      [
        'events.deliver',
        {
          queue: 'events',
          name: 'events.deliver',
          jobId: '7',
          data: { a: 1 },
          reason: 'handler failed',
          attemptsMade: 8,
          failedAt: '2026-12-08T10:00:00.000Z',
        },
        { jobId: 'events-7', removeOnComplete: false, removeOnFail: false },
      ],
      [
        'email.send',
        expect.objectContaining({ jobId: 'unknown', reason: 'not an error', attemptsMade: 1 }),
        expect.objectContaining({ jobId: 'email-unknown' }),
      ],
    ]);
    expect(deadLetterId('events', '7')).toBe('events-7');
  });
});
