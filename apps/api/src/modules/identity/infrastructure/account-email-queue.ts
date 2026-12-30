// Account emails go through the `email` queue (system architecture §10.2): the API enqueues the
// kind and the account, and the worker creates the token and sends. A request does not wait for
// Valkey: if it cannot take the job in time, the failure is reported and the request answers as
// usual, since the person can ask for the email again; the answer must not depend on it anyway.
import type { Uuid } from '@sb/core';
import { z } from 'zod';

import { defineJob, enqueueJob, type JobQueue } from '../../../runtime/queue/job.ts';
import type { AccountEmailKind, AccountEmailRequests } from '../application/ports.ts';

export const accountEmailJob = defineJob({
  queue: 'email',
  name: 'email.account',
  payload: z.object({
    kind: z.enum([
      'verify_email',
      'account_exists',
      'password_reset',
      'new_device',
      'mfa_enabled',
      'mfa_disabled',
      'recovery_code_used',
      'passkey_added',
      'passkey_removed',
    ]),
    userId: z.uuid(),
    signInId: z.uuid().optional(),
  }),
});

const ENQUEUE_TIMEOUT_MS = 2_000;

export class QueuedAccountEmailRequests implements AccountEmailRequests {
  readonly #queue: JobQueue;
  readonly #onFailure: (error: unknown) => void;
  readonly #timeoutMs: number;

  constructor(
    queue: JobQueue,
    onFailure: (error: unknown) => void,
    timeoutMs = ENQUEUE_TIMEOUT_MS,
  ) {
    this.#queue = queue;
    this.#onFailure = onFailure;
    this.#timeoutMs = timeoutMs;
  }

  async request(kind: AccountEmailKind, userId: Uuid, signInId?: Uuid): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`The email queue did not answer within ${String(this.#timeoutMs)} ms`));
      }, this.#timeoutMs);
    });
    try {
      const payload = { kind, userId, ...(signInId === undefined ? {} : { signInId }) };
      await Promise.race([enqueueJob(this.#queue, accountEmailJob, payload), timeout]);
    } catch (error) {
      this.#onFailure(error);
    } finally {
      clearTimeout(timer);
    }
  }
}
