// What a handler adds to the audit entry its route records (security §12): the interceptor
// collects the notes of one request, and a handler or use case notes what the generic summary
// cannot know, such as the role a member was given. Outside an audited request, noting does nothing.
import { AsyncLocalStorage } from 'node:async_hooks';

import type { AuditSummary } from './audit-log.ts';

const storage = new AsyncLocalStorage<Record<string, AuditSummary[string]>>();

/** Runs `fn`, collecting what it notes; returns its result and the notes. */
export async function collectAuditNotes<T>(
  fn: () => Promise<T>,
): Promise<{ readonly result: T; readonly notes: AuditSummary }> {
  const notes: Record<string, AuditSummary[string]> = {};
  const result = await storage.run(notes, fn);
  return { result, notes };
}

/** Adds `summary` to the audit entry of the request being handled. */
export function noteAudit(summary: AuditSummary): void {
  const notes = storage.getStore();
  if (notes !== undefined) Object.assign(notes, summary);
}
