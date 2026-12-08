// Reports of a degraded dependency, at most once a minute: a fallback taken on every request
// would otherwise write a log line per request.
import type { Clock } from '@sb/core';

export function oncePerMinute(
  clock: Clock,
  report: (error: unknown) => void,
): (error: unknown) => void {
  let last = Number.NEGATIVE_INFINITY;
  return (error) => {
    const now = clock.now().getTime();
    if (now - last < 60_000) return;
    last = now;
    report(error);
  };
}
