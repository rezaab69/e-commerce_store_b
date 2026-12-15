// The search form of the header's search page, the search template and the 404 page: a landmark
// with a labelled field, which submits to `/search` (P3-WP7 answers it with results).
import { Form } from '@sb/theme-sdk';
import { type JSX, useId } from 'react';

import { t } from '../text.ts';
import { SearchIcon } from './icons.tsx';

export function SearchForm({ query = '' }: { readonly query?: string }): JSX.Element {
  const id = useId();
  return (
    <Form action="/search" role="search" className="search-form">
      <div className="field">
        <label className="field__label" htmlFor={id}>
          {t('search.label')}
        </label>
        <input
          className="input"
          id={id}
          type="search"
          name="q"
          defaultValue={query}
          placeholder={t('search.placeholder')}
          autoComplete="off"
        />
      </div>
      <button type="submit" className="button">
        <SearchIcon />
        <span>{t('search.submit')}</span>
      </button>
    </Form>
  );
}
