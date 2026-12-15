import { css, defineSection, Link } from '@sb/theme-sdk';

import { SearchForm } from '../components/search-form.tsx';
import { t } from '../text.ts';

/** What a shopper sees at an address that does not exist: a way to search and a way home. */
export const notFound = defineSection({
  type: 'not-found',
  name: 'sections.notFound.name',
  templates: ['404'],
  maxPerTemplate: 1,
  presets: [{ name: 'sections.notFound.name' }],
  Component: () => (
    <section className="section">
      <div className="page-width not-found">
        <h1>{t('notFound.title')}</h1>
        <p>{t('notFound.text')}</p>
        <SearchForm />
        <p>
          <Link to="/" className="button button--secondary">
            {t('notFound.continue')}
          </Link>
        </p>
      </div>
    </section>
  ),
  styles: css`
    .not-found {
      display: grid;
      gap: 1rem;
      max-inline-size: 40rem;
    }
    .not-found > * {
      margin: 0;
    }
  `,
});
