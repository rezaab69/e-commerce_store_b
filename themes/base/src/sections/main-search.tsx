import { defineSection } from '@sb/theme-sdk';

import { SearchForm } from '../components/search-form.tsx';
import { t } from '../text.ts';

/** The search page's heading and form, filled with the query; its results come with P3-WP7. */
export const mainSearch = defineSection({
  type: 'main-search',
  name: 'sections.mainSearch.name',
  templates: ['search'],
  maxPerTemplate: 1,
  presets: [{ name: 'sections.mainSearch.name' }],
  Component: ({ route }) => (
    <section className="section">
      <div className="page-width">
        <h1>{t('search.title')}</h1>
        <SearchForm query={route.searchParams.q ?? ''} />
      </div>
    </section>
  ),
});
