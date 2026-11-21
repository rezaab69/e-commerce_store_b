// Next.js's start hook (instrumentation.ts). It runs once when the server starts, before any
// request is handled.
import type { Instrumentation } from 'next';

/**
 * Whether this bundle runs in Next.js's Node.js runtime. Next.js replaces `NEXT_RUNTIME` when it
 * compiles each runtime's bundle, so the Node.js-only code below is left out of the edge bundle;
 * read through a function from env.ts, it would not be.
 */
// eslint-disable-next-line no-restricted-properties -- a build-time constant, not configuration
const NODE_RUNTIME = process.env.NEXT_RUNTIME === 'nodejs';

/**
 * Loads the configuration, so that an invalid setting stops the server at start rather than at
 * its first request (engineering standards §4.2), and starts telemetry (infrastructure §8).
 */
export async function register(): Promise<void> {
  if (NODE_RUNTIME) await import('./instrumentation.node.ts');
}

/** Errors Next.js caught while rendering a page or running a route go to error tracking. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (!NODE_RUNTIME) return;
  const { reportRequestError } = await import('./instrumentation.node.ts');
  reportRequestError(error, request, context);
};
