// What the nightly cleanup does with a media record (P2.1.5). Deleted media lose their file and
// row; uploads that were never confirmed, and files that failed inspection, go a day later, so a
// client can still read why. Inspection that seems to have been lost (its job never ran or died)
// is asked for again.

const HOUR_MS = 3_600_000;

/** An upload slot lives 15 minutes; a record still `pending` a day later was abandoned. */
const ABANDONED_AFTER_MS = 24 * HOUR_MS;

/** How long a failed record stays readable. */
const FAILED_KEPT_MS = 24 * HOUR_MS;

/** Inspection takes seconds; a record `processing` for an hour lost its job. */
const STALE_PROCESSING_MS = HOUR_MS;

export interface CleanupFacts {
  readonly status: 'pending' | 'processing' | 'ready' | 'failed';
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
}

export type CleanupAction = 'purge' | 'reinspect' | 'keep';

export function cleanupActionOf(media: CleanupFacts, now: Date): CleanupAction {
  const age = (since: Date): number => now.getTime() - since.getTime();
  if (media.deletedAt !== null) return 'purge';
  switch (media.status) {
    case 'pending':
      return age(media.createdAt) >= ABANDONED_AFTER_MS ? 'purge' : 'keep';
    case 'failed':
      return age(media.updatedAt) >= FAILED_KEPT_MS ? 'purge' : 'keep';
    case 'processing':
      return age(media.updatedAt) >= STALE_PROCESSING_MS ? 'reinspect' : 'keep';
    case 'ready':
      return 'keep';
  }
}
