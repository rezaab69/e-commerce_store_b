import { css, defineSection, RichText } from '@sb/theme-sdk';

/**
 * A content page's title and text. Policies use it too; until the platform has pages and policies
 * (P5), it renders nothing.
 */
export const mainPage = defineSection({
  type: 'main-page',
  name: 'sections.mainPage.name',
  templates: ['page', 'policy'],
  maxPerTemplate: 1,
  presets: [{ name: 'sections.mainPage.name' }],
  async loader({ route, storefront }) {
    if (route.resource?.type !== 'page') return null;
    return storefront.pages.get({ id: route.resource.id });
  },
  Component: ({ data: page }) =>
    page === null ? null : (
      <section className="section">
        <article className="page-width page-content">
          <h1>{page.title}</h1>
          <RichText html={page.body} className="rte" />
        </article>
      </section>
    ),
  styles: css`
    .page-content {
      max-inline-size: 48rem;
    }
  `,
});
