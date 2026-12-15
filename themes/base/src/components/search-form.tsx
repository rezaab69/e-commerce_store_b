// The search form of the header, the search template and the 404 page: a landmark with a labelled
// field, which submits to `/search`. With JavaScript the field suggests products and collections
// as the shopper types (`PredictiveSearchField`); without, it is a plain field of the form.
import { Form, LISTING_FIELDS } from '@sb/theme-sdk';
import type { JSX } from 'react';

import { PredictiveSearchField } from '../client/predictive-search.tsx';
import { t } from '../text.ts';
import { SearchIcon } from './icons.tsx';

export function SearchForm({ query = '' }: { readonly query?: string }): JSX.Element {
  return (
    <Form action="/search" role="search" className="search-form">
      <div className="field">
        <PredictiveSearchField
          name={LISTING_FIELDS.q}
          defaultValue={query}
          labels={{
            label: t('search.label'),
            placeholder: t('search.placeholder'),
            suggestions: t('search.suggestions.label'),
            products: t('search.suggestions.products'),
            collections: t('search.suggestions.collections'),
            viewAll: t('search.suggestions.viewAll'),
            unavailable: t('search.suggestions.unavailable'),
          }}
        />
      </div>
      <button type="submit" className="button">
        <SearchIcon />
        <span>{t('search.submit')}</span>
      </button>
    </Form>
  );
}
