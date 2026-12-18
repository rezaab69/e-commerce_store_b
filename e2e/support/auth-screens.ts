// The admin's sign-up, sign-in and invitation screens, sent past the Auth API's rate limit. The API
// takes 5 attempts a minute per IP address and action (API design §8), and every spec shares one
// address: a screen that is refused shows the limit's message, which is right for a person but
// would fail a test that only lost a race with another spec. As the API helpers in `merchant.ts`
// do, a `429` waits as long as `Retry-After` says, then the button is clicked again.
import { type Locator, type Page, test } from '@playwright/test';

/** The most a submission waits in all for the rate limit before it gives up, in seconds. */
const RATE_LIMIT_PATIENCE = 60;

/**
 * Clicks `button`, which sends a form to the Auth API at `path` (such as `/auth/v1/login`), and
 * clicks it again after each `429` once `Retry-After` has passed. The time waited is added to the
 * test's timeout, so a wait for another spec's attempts does not count against this test.
 */
export async function submitPastRateLimit(
  page: Page,
  button: Locator,
  path: string,
): Promise<void> {
  let waited = 0;
  for (;;) {
    const answer = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith(path),
    );
    await button.click();
    const response = await answer;
    if (response.status() !== 429 || waited >= RATE_LIMIT_PATIENCE) return;
    const seconds = Math.max(1, Number(response.headers()['retry-after'] ?? '1') || 1);
    test.info().setTimeout(test.info().timeout + seconds * 1_000);
    await new Promise((resolve) => setTimeout(resolve, seconds * 1_000));
    waited += seconds;
  }
}
