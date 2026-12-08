// Invitation emails go through the `email` queue (system architecture §10.2): the API enqueues the
// invitation's identifier and the worker creates the link's token and sends. The job is enqueued
// once the request's unit of work has committed, so the worker always finds the invitation. A
// request does not wait long for Valkey: if it cannot take the job in time, the failure is
// reported and the request answers as usual, since the invitation can be resent.
import type { Uuid } from '@sb/core';
import { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { defineJob, enqueueJob, type JobQueue } from '../../../runtime/queue/job.ts';
import type { InvitationEmailRequests } from '../application/ports.ts';

export const invitationEmailJob = defineJob({
  queue: 'email',
  name: 'email.invitation',
  payload: z.object({ invitationId: z.uuid() }),
});

const ENQUEUE_TIMEOUT_MS = 2_000;

export class QueuedInvitationEmailRequests implements InvitationEmailRequests {
  readonly #queue: JobQueue;
  readonly #units: Pick<UnitOfWork, 'afterCommit'>;
  readonly #onFailure: (error: unknown) => void;
  readonly #timeoutMs: number;

  constructor(
    queue: JobQueue,
    units: Pick<UnitOfWork, 'afterCommit'>,
    onFailure: (error: unknown) => void,
    timeoutMs = ENQUEUE_TIMEOUT_MS,
  ) {
    this.#queue = queue;
    this.#units = units;
    this.#onFailure = onFailure;
    this.#timeoutMs = timeoutMs;
  }

  request(invitationId: Uuid): Promise<void> {
    return this.#units.afterCommit(() => this.#enqueue(invitationId));
  }

  async #enqueue(invitationId: Uuid): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`The email queue did not answer within ${String(this.#timeoutMs)} ms`));
      }, this.#timeoutMs);
    });
    try {
      await Promise.race([enqueueJob(this.#queue, invitationEmailJob, { invitationId }), timeout]);
    } catch (error) {
      this.#onFailure(error);
    } finally {
      clearTimeout(timer);
    }
  }
}
