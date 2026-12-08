import { manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { oncePerMinute } from './throttled-report.ts';

describe('oncePerMinute', () => {
  it('reports the first error, then none for a minute', () => {
    const clock = manualClock('2026-12-08T10:00:00.000Z');
    const reported: unknown[] = [];
    const report = oncePerMinute(clock, (error) => reported.push(error));

    report('a');
    clock.advance(59_999);
    report('b');
    clock.advance(1);
    report('c');

    expect(reported).toEqual(['a', 'c']);
  });
});
