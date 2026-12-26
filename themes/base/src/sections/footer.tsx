import type { JSX } from 'react';

import {
  Block,
  css,
  currentStore,
  defineSection,
  editable,
  editableAttributes,
  Link,
  RichText,
  s,
} from '@sb/theme-sdk';

import { textBlock } from '../blocks/text.ts';
import { SocialLinks, socialLinksStyles } from '../components/social-links.tsx';
import { POLICY_TITLES } from '../policies.ts';
import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

/** The store's policies (1.10.0), but for those that the menu above links to already. */
function Policies({ linked }: { readonly linked: readonly string[] }): JSX.Element | null {
  const policies = currentStore().policies.filter((type) => !linked.includes(`/policies/${type}`));
  return policies.length === 0 ? null : (
    <nav aria-label={t('footer.policies')}>
      <ul className="footer__menu footer__policies">
        {policies.map((type) => (
          <li key={type}>
            <Link to={`/policies/${type}`}>{t(POLICY_TITLES[type])}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The footer group's section: a menu, columns of text, and a line with the store's name. */
export const footer = defineSection({
  type: 'footer',
  name: 'sections.footer.name',
  templates: ['group.footer'],
  maxPerTemplate: 1,
  blocks: [textBlock],
  maxBlocks: 4,
  settings: {
    text: s.text({ label: 'sections.footer.settings.text' }),
    menu: s.menu({ label: 'settings.menu', info: 'sections.footer.settings.menuInfo' }),
    colorScheme: colorScheme('surface'),
  },
  async loader({ settings, storefront }) {
    // Without a choice, the menu every store receives (P3-WP6).
    return storefront.menus.get(
      settings.menu === null ? { handle: 'footer' } : { id: settings.menu },
    );
  },
  Component: ({ settings, blocks, data }) => (
    <footer
      className="footer section"
      data-scheme={settings.colorScheme}
      {...editableAttributes({ 'data-scheme': 'colorScheme' })}
    >
      <div className="page-width footer__inner">
        {data === null || data.items.length === 0 ? null : (
          <nav aria-label={t('footer.navigation')}>
            <ul className="footer__menu">
              {data.items.map((item) => (
                <li key={`${item.title}:${item.href}`}>
                  <Link to={item.href}>{item.title}</Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {blocks.map((block) => (
          <Block key={block.id} block={block} className="footer__block">
            {block.settings.heading === null ? null : (
              <h2 className="h4" {...editable('heading')}>
                {block.settings.heading}
              </h2>
            )}
            <RichText html={block.settings.body} className="rte" setting="body" />
          </Block>
        ))}
      </div>
      <div className="page-width footer__bottom">
        <SocialLinks />
        <Policies linked={data?.items.map(({ href }) => href) ?? []} />
        <p>{t('general.copyright', { store: currentStore().name })}</p>
        {settings.text === null ? null : <p {...editable('text')}>{settings.text}</p>}
      </div>
    </footer>
  ),
  styles: css`
    ${socialLinksStyles}
    .footer__inner {
      display: grid;
      gap: 2rem;
    }
    @media (min-width: 48em) {
      .footer__inner {
        grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
      }
    }
    .footer__menu {
      display: grid;
      gap: 0.5rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .footer__menu a {
      display: inline-flex;
      align-items: center;
      min-block-size: 2.75rem;
    }
    .footer__policies {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1.5rem;
    }
    .footer__bottom {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 1.5rem;
      margin-block-start: 2rem;
      font-size: 0.875rem;
    }
    .footer__bottom p {
      margin: 0;
    }
  `,
});
