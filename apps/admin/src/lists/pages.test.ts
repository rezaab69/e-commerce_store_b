import { describe, expect, it, vi } from 'vitest';

import { firstPage, nextPage, previousPage, runBulk } from './pages.ts';

describe('cursor pages in the URL (UX §5 "List page")', () => {
  it('goes forward keeping the way back, and back again to the first page', () => {
    const first = { q: 'lamp' };
    const second = nextPage(first, 'c2');
    expect(second).toEqual({ q: 'lamp', cursor: 'c2', previous: [''] });
    const third = nextPage(second, 'c3');
    expect(third).toEqual({ q: 'lamp', cursor: 'c3', previous: ['', 'c2'] });
    expect(previousPage(third)).toEqual({ q: 'lamp', cursor: 'c2', previous: [''] });
    expect(previousPage(second)).toEqual({ q: 'lamp' });
    expect(previousPage(first)).toEqual({ q: 'lamp' });
  });

  it('starts over when the filters change', () => {
    expect(firstPage({ q: 'lamp', cursor: 'c3', previous: ['', 'c2'] })).toEqual({ q: 'lamp' });
  });
});

describe('bulk actions, one request per item (P2.6.1)', () => {
  it('runs every item a few at a time and reports those that failed', async () => {
    let running = 0;
    let most = 0;
    const progress = vi.fn();
    const outcome = await runBulk(
      ['a', 'b', 'c', 'd', 'e', 'f'],
      async (item) => {
        running += 1;
        most = Math.max(most, running);
        await new Promise((resolve) => setTimeout(resolve, 1));
        running -= 1;
        if (item === 'c' || item === 'e') throw new Error(`no ${item}`);
      },
      { concurrency: 3, onProgress: progress },
    );

    expect(outcome.succeeded).toEqual(['a', 'b', 'd', 'f']);
    expect(outcome.failed.map(({ item }) => item)).toEqual(['c', 'e']);
    expect(outcome.failed[0]?.error).toEqual(new Error('no c'));
    expect(most).toBe(3);
    expect(progress).toHaveBeenLastCalledWith(6, 6);
  });
});
