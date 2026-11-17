// `GET /readyz`: whether this process should receive traffic. A critical dependency that is down
// makes it not ready; a non-critical one makes it degraded but still ready, because the API is
// designed to keep serving without it (system architecture §15). During shutdown the process
// reports itself as shutting down, so the load balancer drains it first.
import { performance } from 'node:perf_hooks';

import { Inject, Injectable } from '@nestjs/common';
import type { Readiness, ReadinessCheck } from '@sb/contracts';
import type { Logger } from 'pino';

import { LOGGER, READINESS_CHECKS } from '../tokens.ts';

/** One dependency to check. `check` rejects when the dependency is unusable. */
export interface DependencyCheck {
  readonly name: string;
  readonly critical: boolean;
  check(): Promise<unknown>;
}

export interface ReadinessResult {
  readonly httpStatus: 200 | 503;
  readonly readiness: Readiness;
}

/** A load balancer probes every few seconds; a check slower than this counts as down. */
const READINESS_TIMEOUT_MS = 2_000;

@Injectable()
export class ReadinessService {
  readonly #checks: readonly DependencyCheck[];
  readonly #logger: Logger;
  readonly #lastStatus = new Map<string, ReadinessCheck['status']>();
  #shuttingDown = false;

  constructor(
    @Inject(READINESS_CHECKS) checks: readonly DependencyCheck[],
    @Inject(LOGGER) logger: Logger,
  ) {
    this.#checks = checks;
    this.#logger = logger;
  }

  /** From now on, readiness fails: the process is draining before it stops. */
  markShuttingDown(): void {
    this.#shuttingDown = true;
  }

  async check(timeoutMs: number = READINESS_TIMEOUT_MS): Promise<ReadinessResult> {
    if (this.#shuttingDown) {
      return { httpStatus: 503, readiness: { status: 'shutting_down', checks: [] } };
    }
    const checks = await Promise.all(this.#checks.map((check) => this.#run(check, timeoutMs)));
    const criticalDown = checks.some((check) => check.critical && check.status === 'down');
    const anyDown = checks.some((check) => check.status === 'down');
    return {
      httpStatus: criticalDown ? 503 : 200,
      readiness: { status: criticalDown ? 'not_ready' : anyDown ? 'degraded' : 'ready', checks },
    };
  }

  async #run(dependency: DependencyCheck, timeoutMs: number): Promise<ReadinessCheck> {
    const started = performance.now();
    let status: ReadinessCheck['status'] = 'up';
    let failure: unknown;
    try {
      await withTimeout(dependency.check(), timeoutMs, dependency.name);
    } catch (error) {
      status = 'down';
      failure = error;
    }
    this.#report(dependency.name, status, failure);
    return {
      name: dependency.name,
      status,
      critical: dependency.critical,
      durationMs: Math.max(0, Math.round(performance.now() - started)),
    };
  }

  /** Logs when a dependency goes down or comes back, rather than on every probe. */
  #report(name: string, status: ReadinessCheck['status'], failure: unknown): void {
    const previous = this.#lastStatus.get(name);
    this.#lastStatus.set(name, status);
    if (status === previous || (previous === undefined && status === 'up')) return;
    if (status === 'down') {
      this.#logger.warn(
        { event: 'readiness.dependency_down', dependency: name, err: failure },
        `${name} is down`,
      );
    } else {
      this.#logger.info({ event: 'readiness.dependency_up', dependency: name }, `${name} is up`);
    }
  }
}

/** `promise`, or a rejection after `ms` milliseconds, whichever comes first. */
export async function withTimeout<T>(promise: Promise<T>, ms: number, name: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${name} did not answer within ${String(ms)} ms`));
    }, ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
