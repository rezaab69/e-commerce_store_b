import { css, defineSection, Image, Link, RichText, s } from '@sb/theme-sdk';

import { ArticleByline } from '../components/article-card.tsx';
import { t } from '../text.ts';

/** An article (CNT-003): its title, picture, text and tags, and the way back to its blog. */
export const mainArticle = defineSection({
  type: 'main-article',
  name: 'sections.mainArticle.name',
  templates: ['article'],
  maxPerTemplate: 1,
  settings: {
    showImage: s.checkbox({ label: 'sections.mainArticle.settings.showImage', default: true }),
    showTags: s.checkbox({ label: 'sections.mainArticle.settings.showTags', default: true }),
  },
  presets: [{ name: 'sections.mainArticle.name' }],
  async loader({ route, storefront }) {
    const { resource } = route;
    if (resource?.type !== 'article' || resource.blog === undefined) return null;
    return storefront.blogs.article({ id: resource.blog.id }, { id: resource.id });
  },
  Component: ({ data: article, settings }) => {
    if (article === null) return null;
    const blogPath = `/blogs/${encodeURIComponent(article.blog.handle)}`;
    return (
      <section className="section">
        <article className="page-width page-content article">
          <header>
            <h1>{article.title}</h1>
            <ArticleByline article={article} />
          </header>
          {settings.showImage && article.image !== null ? (
            <div className="article__image">
              <Image image={article.image} sizes="(min-width: 48em) 48rem, 100vw" priority />
            </div>
          ) : null}
          <RichText html={article.bodyHtml} className="rte" />
          <footer className="article__footer">
            {settings.showTags && article.tags.length > 0 ? (
              <ul className="article__tags" aria-label={t('blog.tags')}>
                {article.tags.map((tag) => (
                  <li key={tag}>
                    <Link to={`${blogPath}?${new URLSearchParams({ tag }).toString()}`}>{tag}</Link>
                  </li>
                ))}
              </ul>
            ) : null}
            <Link to={blogPath}>{t('blog.backTo', { blog: article.blog.title })}</Link>
          </footer>
        </article>
      </section>
    );
  },
  styles: css`
    .article {
      display: grid;
      gap: 1.5rem;
    }
    .article__image img {
      inline-size: 100%;
      border-radius: var(--radius);
    }
    .article__footer {
      display: grid;
      gap: 0.5rem;
    }
    .article__tags {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .article__footer a {
      display: inline-flex;
      align-items: center;
      min-block-size: 2.75rem;
    }
  `,
});
