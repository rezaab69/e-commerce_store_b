import { css, defineSection, Link, s } from '@sb/theme-sdk';

import { ArticleGrid, articleStyles } from '../components/article-card.tsx';
import { t } from '../text.ts';

/**
 * A blog's page (CNT-003): its articles, the newest first, a page of them at a time. `?tag=` shows
 * those with one tag, and `?after=` a later page, as the link to it says.
 */
export const mainBlog = defineSection({
  type: 'main-blog',
  name: 'sections.mainBlog.name',
  templates: ['blog'],
  maxPerTemplate: 1,
  settings: {
    perPage: s.range({
      label: 'sections.mainBlog.settings.perPage',
      min: 3,
      max: 24,
      step: 3,
      default: 9,
    }),
  },
  presets: [{ name: 'sections.mainBlog.name' }],
  async loader({ settings, storefront, route }) {
    if (route.resource?.type !== 'blog') return null;
    const { tag, after } = route.searchParams;
    const reference = { id: route.resource.id };
    const [blog, page] = await Promise.all([
      storefront.blogs.get(reference),
      storefront.blogs.articles(reference, {
        limit: settings.perPage,
        ...(tag === undefined ? {} : { tag }),
        ...(after === undefined ? {} : { cursor: after }),
      }),
    ]);
    return blog === null || page === null ? null : { blog, page, tag: tag ?? null };
  },
  Component: ({ data, route }) => {
    if (data === null) return null;
    const { blog, page, tag } = data;
    const next = new URLSearchParams({
      ...(tag === null ? {} : { tag }),
      after: page.nextCursor ?? '',
    });
    return (
      <section className="section">
        <div className="page-width">
          <div className="section__header">
            <h1>{blog.title}</h1>
            {tag === null ? null : (
              <Link to={route.path} className="view-all">
                {t('blog.allArticles')}
              </Link>
            )}
          </div>
          {tag === null ? null : <p>{t('blog.tagged', { tag })}</p>}
          {page.articles.length === 0 ? (
            <p>{t('blog.empty')}</p>
          ) : (
            <ArticleGrid articles={page.articles} headingLevel={2} />
          )}
          {page.nextCursor === null ? null : (
            <nav className="blog__pages" aria-label={t('blog.pages')}>
              <Link to={`${route.path}?${next.toString()}`} className="button button--secondary">
                {t('blog.older')}
              </Link>
            </nav>
          )}
        </div>
      </section>
    );
  },
  styles: css`
    ${articleStyles}
    .blog__pages {
      display: flex;
      justify-content: center;
      margin-block-start: 2rem;
    }
  `,
});
