// Where a request came from, for the audit log (security §12): the client's address and user
// agent. They are personal data, so they live apart from the correlation record, which every log
// line carries (engineering standards §4.2: no personal data in logs).
import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestOrigin {
  readonly ip?: string | undefined;
  readonly userAgent?: string | undefined;
}

const storage = new AsyncLocalStorage<RequestOrigin>();
const NONE: RequestOrigin = Object.freeze({});

/** Runs `fn` with `origin` as the origin of the request being handled. */
export function runWithOrigin<T>(origin: RequestOrigin, fn: () => T): T {
  return storage.run(Object.freeze({ ...origin }), fn);
}

/** The origin of the request being handled; empty in a job or outside a request. */
export function currentOrigin(): RequestOrigin {
  return storage.getStore() ?? NONE;
}
