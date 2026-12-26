// The rules pages and articles share (CNT-002, CNT-003): when shoppers see one, and its tags.

/** When a document is published, as a request says it: now, never, or at a time. */
export interface PublishingChange {
  readonly published?: boolean;
  readonly publishedAt?: Date | null;
}

/** Whether shoppers see what was published at `publishedAt`. */
export function isShown(publishedAt: Date | null, now: Date): boolean {
  return publishedAt !== null && publishedAt <= now;
}

/** The time after `change`; one that shoppers see already keeps its own when published again. */
export function nextPublishedAt(
  current: Date | null,
  { published, publishedAt }: PublishingChange,
  now: Date,
): Date | null {
  if (publishedAt !== undefined) return publishedAt;
  if (published === undefined) return current;
  if (!published) return null;
  return isShown(current, now) ? current : now;
}

/** The tags without repetitions, case aside, in their order: the first way of writing one stays. */
export function uniqueTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  return tags.filter((tag) => {
    const key = tag.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
