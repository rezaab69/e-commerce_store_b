import { css, defineSection, RichText } from '@sb/theme-sdk';

import { POLICY_TITLES, policyTypeOf } from '../policies.ts';
import { t } from '../text.ts';

/**
 * A content page's title and text, or a policy's (1.10.0), which is titled in the store's language.
 * The Storefront API has no pages until P5; until then a page renders nothing.
 */
export const mainPage = defineSection({
  type: 'main-page',
  name: 'sections.mainPage.name',
  templates: ['page', 'policy'],
  maxPerTemplate: 1,
  presets: [{ name: 'sections.mainPage.name' }],
  async loader({ route, storefront }) {
    if (route.resource?.type === 'policy') {
      const type = policyTypeOf(route.resource.handle);
      const policy = type === null ? null : await storefront.policies.get(type);
      return policy === null
        ? null
        : { kind: 'policy' as const, type: policy.type, body: policy.bodyHtml };
    }
    if (route.resource?.type !== 'page') return null;
    const page = await storefront.pages.get({ id: route.resource.id });
    return page === null ? null : { kind: 'page' as const, title: page.title, body: page.body };
  },
  Component: ({ data: page }) =>
    page === null ? null : (
      <section className="section">
        <article className="page-width page-content">
          <h1>{page.kind === 'page' ? page.title : t(POLICY_TITLES[page.type])}</h1>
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
