// Predictive search in the browser (SFR-005; P3.7.3): the field is a combobox whose list the
// keyboard moves through while focus stays in the field, Enter opens the suggestion chosen or
// submits the search, and Escape closes the list, then clears the field.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type PredictiveSearchLabels, PredictiveSearchField } from './predictive-search.tsx';

const LABELS: PredictiveSearchLabels = {
  label: 'Search the store',
  placeholder: 'What are you looking for?',
  suggestions: 'Suggestions',
  products: 'Products',
  collections: 'Collections',
  viewAll: 'See all results',
  unavailable: 'Suggestions are unavailable for a moment.',
};

/** The address a request was made to. */
function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function answerFor(query: string) {
  return {
    query,
    products: [
      {
        title: `Paper ${query}`,
        href: '/products/paper-lantern',
        price: 'From $24.00',
        image: { url: 'https://img.example/l.webp', alt: 'A lantern', width: 128, height: 128 },
      },
      { title: 'Oak lamp', href: '/products/oak-lamp', price: '$89.00', image: null },
    ],
    collections: [{ title: 'Lighting', href: '/collections/lighting' }],
    announcement: '2 products and 1 collection',
  };
}

const fetchMock = vi.fn<typeof fetch>();
const assign = vi.fn<(url: string) => void>();
const submitted = vi.fn<() => void>();

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  fetchMock.mockImplementation((input) => {
    const query = new URL(urlOf(input), 'https://store.example').searchParams.get('q') ?? '';
    return Promise.resolve(
      query.startsWith('down')
        ? new Response('', { status: 503 })
        : Response.json(answerFor(query)),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  // What the field and its hook use of the address: its query, and going elsewhere.
  vi.spyOn(window, 'location', 'get').mockReturnValue({ search: '', assign } as never);
  assign.mockReset();
  submitted.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderField() {
  render(
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submitted();
      }}
    >
      <PredictiveSearchField name="q" defaultValue="" labels={LABELS} />
    </form>,
  );
  return screen.getByRole('combobox', { name: 'Search the store' });
}

/** Types `text`, then lets the pause pass and the answer arrive. */
async function type(field: HTMLElement, text: string): Promise<void> {
  fireEvent.change(field, { target: { value: text } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
}

describe('the predictive search field', () => {
  it('is a closed combobox until suggestions arrive, then lists them by kind', async () => {
    const field = renderField();
    expect(field.getAttribute('aria-expanded')).toBe('false');

    await type(field, 'lantern');

    expect(field.getAttribute('aria-expanded')).toBe('true');
    const list = screen.getByRole('listbox', { name: 'Suggestions' });
    expect(field.getAttribute('aria-controls')).toBe(list.id);
    expect(screen.getByRole('group', { name: 'Products' })).toBeDefined();
    expect(screen.getByRole('group', { name: 'Collections' })).toBeDefined();
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Paper lanternFrom $24.00',
      'Oak lamp$89.00',
      'Lighting',
      'See all results',
    ]);
    expect(screen.getByRole('status').textContent).toBe('2 products and 1 collection');
  });

  it('moves through the suggestions with the arrow keys, around the ends, and opens one with Enter', async () => {
    const field = renderField();
    await type(field, 'lamp');

    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(field.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[3]?.id);
    // From the last, down wraps to the first.
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    const chosen = screen.getAllByRole('option')[1];
    expect(field.getAttribute('aria-activedescendant')).toBe(chosen?.id);
    expect(chosen?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });

    fireEvent.keyDown(field, { key: 'Enter' });

    expect(assign).toHaveBeenCalledWith('/products/oak-lamp');
    expect(field.getAttribute('aria-expanded')).toBe('false');
  });

  it('submits the search from “See all results”, and with Enter when nothing is chosen', async () => {
    const field = renderField();
    await type(field, 'lamp');

    fireEvent.keyDown(field, { key: 'Enter' });
    expect(assign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('option', { name: 'See all results' }));

    expect(submitted).toHaveBeenCalledTimes(1);
    fireEvent.focus(field);
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Lighting' }));
    fireEvent.click(screen.getByRole('option', { name: 'Lighting' }));
    expect(assign).toHaveBeenCalledWith('/collections/lighting');
  });

  it('closes with Escape, then clears the field; leaving it closes the list', async () => {
    const field = renderField();
    await type(field, 'lamp');
    fireEvent.keyDown(field, { key: 'ArrowDown' });

    fireEvent.keyDown(field, { key: 'Escape' });
    expect(field.getAttribute('aria-expanded')).toBe('false');
    expect(field.hasAttribute('aria-activedescendant')).toBe(false);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect((field as HTMLInputElement).value).toBe('');

    await type(field, 'lamp');
    fireEvent.blur(field);
    expect(field.getAttribute('aria-expanded')).toBe('false');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(field, { key: 'Tab' });
  });

  it('says when suggestions are unavailable, and offers nothing to move to', async () => {
    const field = renderField();
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    await type(field, 'down');

    expect(field.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('status').textContent).toContain('Suggestions are unavailable');
    expect(screen.queryAllByRole('option')).toEqual([]);
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field.hasAttribute('aria-activedescendant')).toBe(false);
  });
});
