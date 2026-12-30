import { defineSection, Form, readListing } from '@sb/theme-sdk';
import type { JSX } from 'react';

import { ProductGrid } from '../product-grid.tsx';
import { t } from '../text.ts';

export function SearchForm({ words = '' }: { readonly words?: string }): JSX.Element {
  return (
    <Form action="/search" role="search" className="stack narrow">
      <label className="field">
        {t('search.label')}
        <input className="input" type="search" name="q" defaultValue={words} />
      </label>
      <button type="submit" className="button">
        {t('search.submit')}
      </button>
    </Form>
  );
}

export const searchMain = defineSection({
  type: 'search-main',
  name: 'sections.searchMain',
  templates: ['search'],
  maxPerTemplate: 1,
  presets: [{ name: 'sections.searchMain' }],
  async loader({ route, storefront }) {
    const words = (route.query.q?.[0] ?? '').trim();
    if (words === '') return null;
    return {
      words,
      results: await storefront.search.products(words, readListing(route), { limit: 24 }),
    };
  },
  Component: ({ data }) => (
    <section className="wrap stack">
      <h1>{t('search.title')}</h1>
      <SearchForm words={data?.words ?? ''} />
      {data === null ? null : data.results.status === 'unavailable' ? (
        <p role="status">{t('search.unavailable')}</p>
      ) : (
        <>
          <p role="status">
            {t('search.results', { count: data.results.total, query: data.words })}
          </p>
          <ProductGrid products={data.results.products} />
        </>
      )}
    </section>
  ),
});
