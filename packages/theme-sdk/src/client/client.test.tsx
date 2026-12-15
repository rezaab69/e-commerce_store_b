// Predictive search in the browser (P3.7.3): what the store's host answers is checked before a
// theme shows it, the request carries a page's preview token on, and the hook asks once typing
// pauses, keeps what it was answered, and never shows an answer to words left behind.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { parseSuggestions, type Suggestions, suggestUrl } from './suggestions.ts';
import { usePredictiveSearch } from './use-predictive-search.ts';

/** The address a request was made to. */
function urlOf(input: RequestInfo | URL | undefined): string {
  if (input === undefined) return '';
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function suggestionsFor(query: string): Suggestions {
  return {
    query,
    products: [
      {
        title: 'Paper lantern',
        href: '/products/paper-lantern',
        price: 'From $24.00',
        image: { url: 'https://img.example/l.webp', alt: 'A lantern', width: 96, height: 96 },
      },
    ],
    collections: [{ title: 'Lighting', href: '/collections/lighting' }],
    announcement: '1 product and 1 collection',
  };
}

describe('suggestions as the store answers them', () => {
  it('are read when they are what the storefront answers', () => {
    const answer = suggestionsFor('lan');
    expect(parseSuggestions(JSON.parse(JSON.stringify(answer)))).toEqual(answer);
    expect(
      parseSuggestions({ ...answer, products: [{ ...answer.products[0], image: null }] }),
    ).not.toBeNull();
  });

  it.each([
    ['nothing', null],
    ['a list', []],
    ['no announcement', { ...suggestionsFor('a'), announcement: 3 }],
    [
      'a link off the store',
      { ...suggestionsFor('a'), collections: [{ title: 'x', href: 'https://evil.example' }] },
    ],
    [
      'a link to another host',
      { ...suggestionsFor('a'), collections: [{ title: 'x', href: '//evil.example' }] },
    ],
    [
      'a backslash host',
      { ...suggestionsFor('a'), collections: [{ title: 'x', href: '/\\evil.example' }] },
    ],
    [
      'a product without a price',
      { ...suggestionsFor('a'), products: [{ title: 'x', href: '/p' }] },
    ],
    [
      'an image without a size',
      {
        ...suggestionsFor('a'),
        products: [{ title: 'x', href: '/p', price: '1', image: { url: 'u', alt: '' } }],
      },
    ],
  ])('are refused with %s', (_name, value) => {
    expect(parseSuggestions(value)).toBeNull();
  });

  it('are asked for at the store’s path, in preview with the page’s token', () => {
    expect(suggestUrl('desk lamp', 4)).toBe('/search/suggest?q=desk+lamp&limit=4');
    expect(suggestUrl('lamp', 2, '?preview=tok&x=1')).toBe(
      '/search/suggest?q=lamp&limit=2&preview=tok',
    );
    expect(suggestUrl('lamp', 2, '?preview=')).toBe('/search/suggest?q=lamp&limit=2');
  });
});

describe('usePredictiveSearch', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
    fetchMock.mockImplementation((input) => {
      const query = new URL(urlOf(input), 'https://store.example').searchParams.get('q') ?? '';
      if (query.startsWith('down')) return Promise.resolve(new Response('', { status: 503 }));
      if (query.startsWith('odd')) return Promise.resolve(Response.json({ query }));
      if (query.startsWith('offline')) return Promise.reject(new TypeError('Failed to fetch'));
      return Promise.resolve(Response.json(suggestionsFor(query)));
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Lets the pause before asking pass, then the answer arrive. */
  async function pause(ms = 150): Promise<void> {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it('waits for two characters, then for typing to pause, and asks once', async () => {
    const { result, rerender } = renderHook(({ q }) => usePredictiveSearch(q), {
      initialProps: { q: 'l' },
    });
    expect(result.current).toEqual({ status: 'idle' });

    rerender({ q: 'la' });
    rerender({ q: 'lan' });
    expect(result.current).toEqual({ status: 'loading', previous: null });
    await pause(100);
    expect(fetchMock).not.toHaveBeenCalled();
    await pause(50);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(urlOf(fetchMock.mock.calls[0]?.[0])).toBe('/search/suggest?q=lan&limit=4');
    expect(result.current).toEqual({ status: 'ready', suggestions: suggestionsFor('lan') });
  });

  it('shows the words before while it asks, and what it was answered before at once', async () => {
    const { result, rerender } = renderHook(({ q }) => usePredictiveSearch(q, { limit: 99 }), {
      initialProps: { q: 'oak' },
    });
    await pause();
    rerender({ q: 'oak d' });
    expect(result.current).toEqual({ status: 'loading', previous: suggestionsFor('oak') });
    await pause();
    rerender({ q: '  oak  ' });

    expect(result.current).toEqual({ status: 'ready', suggestions: suggestionsFor('oak') });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(urlOf(fetchMock.mock.calls[0]?.[0])).toContain('limit=10');
  });

  it('never shows an answer to words left behind', async () => {
    const { result, rerender } = renderHook(({ q }) => usePredictiveSearch(q, { delay: 0 }), {
      initialProps: { q: 'mug' },
    });
    rerender({ q: 'mu' });
    rerender({ q: 'm' });
    await pause(0);

    expect(result.current).toEqual({ status: 'idle' });
  });

  it.each(['down', 'odd answer', 'offline'])(
    'says search is unavailable when the store answers %s',
    async (query) => {
      const { result } = renderHook(() => usePredictiveSearch(query));
      await pause();

      expect(result.current).toEqual({ status: 'unavailable' });
    },
  );
});
