// The loader contract (storefront §6 step 6, §7): the runtime runs each section's loader with its
// settings, the tagged data client and the route, in parallel with the others and within a time
// budget. A loader that fails or runs out of time does not fail the page: its section receives
// `null` and renders its empty state.

/** The outcome of one loader run. */
export type LoaderOutcome<D> =
  | { readonly status: 'loaded'; readonly data: D }
  | { readonly status: 'timed_out' }
  | { readonly status: 'failed'; readonly error: unknown };

/** The default time budget of a loader, in milliseconds. */
export const LOADER_TIMEOUT_MS = 2_000;

/**
 * Runs a loader within `timeoutMs`. The loader's signal is aborted when the budget runs out, so
 * the data client can cancel its requests; the outcome never rejects.
 */
export async function runLoader<D>(
  load: (signal: AbortSignal) => Promise<D>,
  { timeoutMs = LOADER_TIMEOUT_MS }: { readonly timeoutMs?: number } = {},
): Promise<LoaderOutcome<D>> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<LoaderOutcome<D>>((resolve) => {
    timer = setTimeout(() => {
      controller.abort(new DOMException('The loader ran out of time.', 'TimeoutError'));
      resolve({ status: 'timed_out' });
    }, timeoutMs);
  });
  const run = (async (): Promise<LoaderOutcome<D>> => {
    try {
      return { status: 'loaded', data: await load(controller.signal) };
    } catch (error) {
      return { status: 'failed', error };
    }
  })();
  try {
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
