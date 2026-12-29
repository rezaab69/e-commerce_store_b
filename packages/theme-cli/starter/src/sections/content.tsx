import { defineSection, formatDate, Link, RichText } from '@sb/theme-sdk';

import { POLICY_TITLES, policyTypeOf } from '../policies.ts';
import { t } from '../text.ts';

/** A page of the merchant's own text, or one of the store's policies. */
export const pageMain = defineSection({
  type: 'page-main',
  name: 'sections.pageMain',
  templates: ['page', 'policy'],
  maxPerTemplate: 1,
  presets: [{ name: 'sections.pageMain' }],
  async loader({ route: { resource }, storefront }) {
    if (resource?.type === 'policy') {
      const type = policyTypeOf(resource.handle);
      const policy = type === null ? null : await storefront.policies.get(type);
      return policy === null ? null : { policy: policy.type, title: '', html: policy.bodyHtml };
    }
    const page = resource?.type === 'page' ? await storefront.pages.get({ id: resource.id }) : null;
    return page === null ? null : { policy: null, title: page.title, html: page.bodyHtml };
  },
  Component: ({ data }) =>
    data === null ? null : (
      <article className="wrap stack narrow">
        <h1>{data.policy === null ? data.title : t(POLICY_TITLES[data.policy])}</h1>
        <RichText html={data.html} />
      </article>
    ),
});

export const blogMain = defineSection({
  type: 'blog-main',
  name: 'sections.blogMain',
  templates: ['blog'],
  maxPerTemplate: 1,
  presets: [{ name: 'sections.blogMain' }],
  async loader({ route, storefront }) {
    if (route.resource?.type !== 'blog') return null;
    const reference = { id: route.resource.id };
    const { after } = route.searchParams;
    const [blog, page] = await Promise.all([
      storefront.blogs.get(reference),
      storefront.blogs.articles(reference, {
        limit: 12,
        ...(after === undefined ? {} : { cursor: after }),
      }),
    ]);
    return blog === null || page === null ? null : { blog, page };
  },
  Component: ({ data, route }) =>
    data === null ? null : (
      <section className="wrap stack">
        <h1>{data.blog.title}</h1>
        {data.page.articles.map((article) => (
          <article key={article.id}>
            <h2>
              <Link to={`${route.path}/${encodeURIComponent(article.handle)}`}>
                {article.title}
              </Link>
            </h2>
            <p>{formatDate(article.publishedAt)}</p>
          </article>
        ))}
        {data.page.nextCursor === null ? null : (
          <Link
            to={`${route.path}?${new URLSearchParams({ after: data.page.nextCursor }).toString()}`}
            className="button button--quiet"
          >
            {t('blog.older')}
          </Link>
        )}
      </section>
    ),
});

export const articleMain = defineSection({
  type: 'article-main',
  name: 'sections.articleMain',
  templates: ['article'],
  maxPerTemplate: 1,
  presets: [{ name: 'sections.articleMain' }],
  loader: async ({ route: { resource }, storefront }) =>
    resource?.type === 'article' && resource.blog !== undefined
      ? storefront.blogs.article({ id: resource.blog.id }, { id: resource.id })
      : null,
  Component: ({ data: article }) =>
    article === null ? null : (
      <article className="wrap stack narrow">
        <h1>{article.title}</h1>
        <RichText html={article.bodyHtml} />
        <Link to={`/blogs/${encodeURIComponent(article.blog.handle)}`}>
          {t('blog.backTo', { blog: article.blog.title })}
        </Link>
      </article>
    ),
});
