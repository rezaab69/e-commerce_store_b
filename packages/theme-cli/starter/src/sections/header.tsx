import { css, currentStore, defineSection, Image, Link, s, themeSettings } from '@sb/theme-sdk';

import { CartCount } from '../client/cart.tsx';
import type { settings as global } from '../settings.ts';
import { t } from '../text.ts';

export const header = defineSection({
  type: 'header',
  name: 'sections.header',
  // A section of the header group: it is on every page, and in no template.
  templates: ['group.header'],
  maxPerTemplate: 1,
  settings: { menu: s.menu({ label: 'settings.menu' }) },
  // Every store has a menu called `main-menu`; a merchant may choose another.
  loader: ({ settings, storefront }) =>
    storefront.menus.get(settings.menu === null ? { handle: 'main-menu' } : { id: settings.menu }),
  Component: ({ data }) => {
    const store = currentStore();
    const logo = themeSettings<typeof global>().logo ?? null;
    return (
      <>
        <a className="skip" href="#content">
          {t('general.skip')}
        </a>
        <header className="wrap header">
          <Link to="/" className="header__brand">
            {logo === null ? (
              store.name
            ) : (
              <Image image={{ ...logo, alt: logo.alt || store.name }} sizes="10rem" priority />
            )}
          </Link>
          <nav aria-label={t('general.menu')}>
            <ul className="links">
              {(data?.items ?? []).map((item) => (
                <li key={`${item.title}:${item.href}`}>
                  <Link to={item.href}>{item.title}</Link>
                </li>
              ))}
            </ul>
          </nav>
          <ul className="links">
            <li>
              <Link to="/search">{t('search.title')}</Link>
            </li>
            {store.customerAccounts ? (
              <li>
                <Link to="/account">{t('general.account')}</Link>
              </li>
            ) : null}
            <li>
              <Link to="/cart">
                {t('cart.title')} <CartCount />
              </Link>
            </li>
          </ul>
        </header>
        <span id="content" tabIndex={-1} />
      </>
    );
  },
  styles: css`
    .header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem 2rem;
      padding-block: 1rem;
    }
    .header__brand {
      font-size: 1.25rem;
      font-weight: 700;
      text-decoration: none;
    }
    .header__brand img {
      max-inline-size: 10rem;
    }
    .skip:not(:focus) {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  `,
});
