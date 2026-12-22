// Waiting for the Auth API's rate limit. It takes 5 attempts a minute per IP address and action
// (API design §8), and every spec shares one address: a wait for another spec's attempts must not
// count against the test, or the hook, that has to wait.
import { test, type TestInfo } from '@playwright/test';

/** The most one request waits in all for the rate limit before it gives up, in seconds. */
export const RATE_LIMIT_PATIENCE = 60;

/** The timeouts given so far: inside a hook, `TestInfo.timeout` stays the test's own. */
const given = new WeakMap<TestInfo, number>();

/** Waits as long as `retryAfter` says, longer timeout included; answers the seconds waited. */
export async function waitForRateLimit(retryAfter: string | null | undefined): Promise<number> {
  const seconds = Math.max(1, Number(retryAfter ?? '1') || 1);
  const info = test.info();
  const timeout = Math.max(info.timeout, given.get(info) ?? 0) + seconds * 1_000;
  given.set(info, timeout);
  info.setTimeout(timeout);
  await new Promise((resolve) => setTimeout(resolve, seconds * 1_000));
  return seconds;
}
