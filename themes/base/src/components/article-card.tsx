// An article as a blog and the home page list it: its picture, title, date and a few words.
import { css, formatDate, Image, Link, type StorefrontArticleSummary } from '@sb/theme-sdk';
import type { JSX } from 'react';

import { t } from '../text.ts';

function articlePath({ blog, handle }: StorefrontArticleSummary): string {
  return `/blogs/${encodeURIComponent(blog.handle)}/${encodeURIComponent(handle)}`;
}

/** The date, and who wrote it when the merchant says so. */
export function ArticleByline({
  article,
}: {
  readonly article: StorefrontArticleSummary;
}): JSX.Element {
  const date = <time dateTime={article.publishedAt}>{formatDate(article.publishedAt)}</time>;
  return (
    <p className="article-byline">
      {date}
      {article.authorName === null ? null : (
        <span>{t('blog.by', { author: article.authorName })}</span>
      )}
    </p>
  );
}

export function ArticleGrid({
  articles,
  headingLevel,
}: {
  readonly articles: readonly StorefrontArticleSummary[];
  /** 2 on the blog's own page, 3 under a section's heading. */
  readonly headingLevel: 2 | 3;
}): JSX.Element {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <ul className="grid" data-columns="3">
      {articles.map((article) => (
        <li key={article.id}>
          <article className="card">
            {article.image === null ? null : (
              <div className="media article-card__media">
                <Image image={article.image} sizes="(min-width: 48em) 33vw, 50vw" decorative />
              </div>
            )}
            <ArticleByline article={article} />
            <Heading className="h4 card__title">
              <Link to={articlePath(article)} className="card__link">
                {article.title}
              </Link>
            </Heading>
            {article.excerpt === null ? null : <p>{article.excerpt}</p>}
          </article>
        </li>
      ))}
    </ul>
  );
}

export const articleStyles = css`
  .article-byline {
    display: flex;
    flex-wrap: wrap;
    gap: 0 0.75rem;
    margin: 0;
    font-size: 0.875rem;
  }
  .article-card__media img {
    inline-size: 100%;
    aspect-ratio: 3 / 2;
    object-fit: cover;
  }
`;
