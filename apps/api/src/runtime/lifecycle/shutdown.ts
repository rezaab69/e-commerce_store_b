// Graceful shutdown. On SIGTERM (the platform stopping a container) or SIGINT (Ctrl+C), the
// process first fails readiness and waits, so the load balancer stops sending it requests; then
// it closes: the HTTP server finishes the requests in flight, the worker finishes its active jobs,
// and connections close last. A process that takes too long is forced out.
import type { Logger } from 'pino';

export interface ShutdownOptions {
  /** Runs first, for example to fail readiness. */
  readonly beforeClose?: () => void;
  /** How long to keep serving after `beforeClose`, so load balancers notice. */
  readonly delayMs: number;
  /** Closes the application: NestJS's `app.close()`. */
  readonly close: () => Promise<void>;
  /** After this long, the process exits with code 1 whatever is still running. */
  readonly timeoutMs: number;
  readonly logger: Logger;
  readonly exit: (code: number) => void;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Starts the forced-exit timer; returns a function that cancels it. */
  readonly startTimer?: (callback: () => void, ms: number) => () => void;
}

/**
 * A shutdown handler for signals. The first signal shuts down gracefully; a second one, while that
 * is under way, exits at once.
 */
export function createShutdown(options: ShutdownOptions): (signal: string) => Promise<void> {
  const { logger, exit } = options;
  const sleep = options.sleep ?? defaultSleep;
  const startTimer = options.startTimer ?? defaultTimer;
  let started = false;

  return async (signal) => {
    if (started) {
      logger.warn({ event: 'shutdown.forced', signal }, 'Second signal: exiting now');
      exit(1);
      return;
    }
    started = true;
    logger.info({ event: 'shutdown.started', signal }, 'Shutting down');
    options.beforeClose?.();
    const cancel = startTimer(() => {
      logger.error(
        { event: 'shutdown.timed_out', timeoutMs: options.timeoutMs },
        'Shutdown took too long',
      );
      exit(1);
    }, options.timeoutMs);
    try {
      await sleep(options.delayMs);
      await options.close();
      cancel();
      logger.info({ event: 'shutdown.completed' }, 'Shut down');
      exit(0);
    } catch (error) {
      cancel();
      logger.error({ event: 'shutdown.failed', err: error }, 'Shutdown failed');
      exit(1);
    }
  };
}

/** Calls `handler` on each of `signals`. */
export function onSignals(
  handler: (signal: string) => Promise<void>,
  signals: readonly NodeJS.Signals[] = ['SIGTERM', 'SIGINT'],
): void {
  for (const signal of signals) {
    process.on(signal, () => {
      void handler(signal);
    });
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultTimer(callback: () => void, ms: number): () => void {
  const timer = setTimeout(callback, ms);
  // The timer alone must not keep the process alive.
  timer.unref();
  return () => {
    clearTimeout(timer);
  };
}
