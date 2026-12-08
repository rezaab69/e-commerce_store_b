// The echo job of the worker's own tests, on the `sample` queue no process consumes: it proves the
// worker path end to end (enqueue, validate, process, drain) without depending on a real job.
import { setTimeout as sleep } from 'node:timers/promises';

import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { defineJob } from '../runtime/queue/job.ts';
import type { JobProcessor } from '../runtime/queue/worker-host.ts';

export const sampleEchoJob = defineJob({
  queue: 'sample',
  name: 'sample.echo',
  payload: z.object({
    message: z.string().min(1).max(200),
    /** Lets tests keep a job active, to observe draining. */
    delayMs: z.int().min(0).max(10_000).default(0),
  }),
});

@Injectable()
export class SampleEchoProcessor implements JobProcessor<typeof sampleEchoJob> {
  readonly job = sampleEchoJob;

  async process({
    message,
    delayMs,
  }: z.output<typeof sampleEchoJob.payload>): Promise<{ echoed: string }> {
    if (delayMs > 0) await sleep(delayMs);
    return { echoed: message };
  }
}
