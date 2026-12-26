import { css, defineSection, editable, editableAttributes, Link, s } from '@sb/theme-sdk';

import { ArticleGrid, articleStyles } from '../components/article-card.tsx';
import { ArrowIcon } from '../components/icons.tsx';
import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

/** The latest articles of a blog, the store's first one until another is picked. */
export const blogPosts = defineSection({
  type: 'blog-posts',
  name: 'sections.blogPosts.name',
  category: 'content',
  maxPerTemplate: 3,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    blog: s.blog({ label: 'sections.blogPosts.settings.blog' }),
    count: s.range({
      label: 'sections.blogPosts.settings.count',
      min: 1,
      max: 9,
      step: 1,
      default: 3,
    }),
    colorScheme: colorScheme(),
  },
  presets: [{ name: 'sections.blogPosts.name' }],
  async loader({ settings, storefront }) {
    const blog =
      settings.blog === null
        ? ((await storefront.blogs.all())[0] ?? null)
        : await storefront.blogs.get({ id: settings.blog });
    if (blog === null) return null;
    const page = await storefront.blogs.articles({ id: blog.id }, { limit: settings.count });
    return page === null ? null : { blog, articles: page.articles };
  },
  Component: ({ settings, data }) =>
    data === null || data.articles.length === 0 ? null : (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width">
          <div className="section__header">
            <h2 {...editable('heading')}>{settings.heading ?? data.blog.title}</h2>
            <Link to={`/blogs/${encodeURIComponent(data.blog.handle)}`} className="view-all">
              <span>{t('general.viewAll')}</span>
              <span className="visually-hidden">{data.blog.title}</span>
              <ArrowIcon />
            </Link>
          </div>
          <ArticleGrid articles={data.articles} headingLevel={3} />
        </div>
      </section>
    ),
  styles: css`
    ${articleStyles}
  `,
});
