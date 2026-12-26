// One call to a provider that speaks JSON, for its adapter (PAY-008): with a time limit, no
// redirects and a bound on the answer. Whatever is no answer is `unavailable`, so that asking again
// is safe; what an answer means is the adapter's to say.
import { err, ok, type Result } from '@sb/core';

import type { ProviderFailure } from '../application/provider.ts';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 10_000;
const ANSWER_MAX_LENGTH = 65_536;

export const refused = (code: string): Result<never, ProviderFailure> =>
  err({ kind: 'refused', code });
export const unavailable = (code: string): Result<never, ProviderFailure> =>
  err({ kind: 'unavailable', code });

export async function postJson(
  fetchLike: FetchLike,
  url: string,
  body: Readonly<Record<string, unknown>>,
  { maxLength = ANSWER_MAX_LENGTH }: { readonly maxLength?: number } = {},
): Promise<Result<unknown, ProviderFailure>> {
  try {
    const response = await fetchLike(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status >= 500 || response.status === 429) {
      return unavailable(`http_${String(response.status)}`);
    }
    const text = await response.text();
    return text.length > maxLength ? unavailable('answer_too_large') : ok(JSON.parse(text));
  } catch (error) {
    // The name only: a message could quote the request, which holds a credential.
    return unavailable(error instanceof Error ? error.name : 'unknown');
  }
}
