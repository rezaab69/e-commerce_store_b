import {
  css,
  currentStore,
  defineSection,
  editableAttributes,
  Image,
  Link,
  s,
  type StorefrontMenuItem,
} from '@sb/theme-sdk';
import type { JSX } from 'react';

import { CartCount, CartDrawer } from '../client/cart.tsx';
import { cartLabels } from '../components/cart-labels.ts';
import { CheckoutLink } from '../components/checkout-link.tsx';
import { AccountIcon, CartIcon, MenuIcon, SearchIcon } from '../components/icons.tsx';
import { SearchForm } from '../components/search-form.tsx';
import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';

/** Without a menu, or with an empty one, the header links home and the catalog. */
function defaultItems(): StorefrontMenuItem[] {
  return [
    { title: t('general.home'), href: '/', items: [] },
    { title: t('general.catalog'), href: '/collections', items: [] },
  ];
}

/** The desktop menu: a submenu opens as a disclosure, which needs no script. */
function DesktopItems({ items }: { readonly items: readonly StorefrontMenuItem[] }): JSX.Element {
  return (
    <ul className="header__menu">
      {items.map((item) => (
        <li key={`${item.title}:${item.href}`}>
          {item.items.length === 0 ? (
            <Link to={item.href} className="header__link">
              {item.title}
            </Link>
          ) : (
            <details className="header__submenu">
              <summary className="header__link">{item.title}</summary>
              <ul aria-label={t('header.submenu', { title: item.title })}>
                <li>
                  <Link to={item.href} className="header__link">
                    {item.title}
                  </Link>
                </li>
                {item.items.map((child) => (
                  <li key={`${child.title}:${child.href}`}>
                    <Link to={child.href} className="header__link">
                      {child.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The narrow screens' menu: every level as nested lists. */
function DrawerItems({ items }: { readonly items: readonly StorefrontMenuItem[] }): JSX.Element {
  return (
    <ul>
      {items.map((item) => (
        <li key={`${item.title}:${item.href}`}>
          <Link to={item.href} className="header__link">
            {item.title}
          </Link>
          {item.items.length === 0 ? null : <DrawerItems items={item.items} />}
        </li>
      ))}
    </ul>
  );
}

function CartLink(): JSX.Element {
  return (
    <Link to="/cart" className="icon-button cart-link__link">
      <CartIcon />
      <span className="visually-hidden">{t('general.cart')}</span> <CartCount />
    </Link>
  );
}

/** The cart in the header: a link to its page, or what opens it in a drawer. */
function HeaderCart({ drawer }: { readonly drawer: boolean }): JSX.Element {
  if (!drawer) return <CartLink />;
  return (
    <CartDrawer
      link={<CartLink />}
      cartPath="/cart"
      closeLabel={t('cart.close')}
      labels={cartLabels()}
      emptyAction={
        <p>
          <Link to="/collections" className="button button--secondary">
            {t('notFound.continue')}
          </Link>
        </p>
      }
      checkout={<CheckoutLink />}
      footer={
        <Link to="/cart" className="button button--secondary button--full">
          {t('cart.view')}
        </Link>
      }
    />
  );
}

/**
 * The header group's section: the logo or the store's name, the menu, search and the cart. On the
 * home page the store's name is the page's one `h1` (storefront §14 SEO); elsewhere the template's
 * main section has it.
 */
export const header = defineSection({
  type: 'header',
  name: 'sections.header.name',
  templates: ['group.header'],
  maxPerTemplate: 1,
  settings: {
    logo: s.image({ label: 'sections.header.settings.logo', group: 'brand' }),
    logoWidth: s.range({
      label: 'sections.header.settings.logoWidth',
      group: 'brand',
      min: 40,
      max: 320,
      step: 10,
      unit: 'px',
      default: 120,
    }),
    sticky: s.checkbox({ label: 'sections.header.settings.sticky', default: true }),
    menu: s.menu({ label: 'settings.menu', info: 'sections.header.settings.menuInfo' }),
    showSearch: s.checkbox({ label: 'sections.header.settings.showSearch', default: true }),
    showCartDrawer: s.checkbox({
      label: 'sections.header.settings.showCartDrawer',
      info: 'sections.header.settings.showCartDrawerInfo',
      default: true,
    }),
    colorScheme: colorScheme(),
  },
  async loader({ settings, storefront }) {
    // Without a choice, the menu every store receives (P3-WP6).
    return storefront.menus.get(
      settings.menu === null ? { handle: 'main-menu' } : { id: settings.menu },
    );
  },
  Component: ({ settings, data, route }) => {
    const store = currentStore();
    const items = data === null || data.items.length === 0 ? defaultItems() : data.items;
    const Brand = route.templateKey === 'index' ? 'h1' : 'div';
    return (
      <>
        <a className="skip-link" href="#main-content">
          {t('general.skipToContent')}
        </a>
        <header
          className="header"
          data-scheme={settings.colorScheme}
          {...editableAttributes({ 'data-scheme': 'colorScheme' })}
          data-sticky={settings.sticky ? '' : undefined}
        >
          <div className="page-width header__inner">
            <details className="header__drawer">
              <summary className="icon-button" aria-label={t('general.menu')}>
                <MenuIcon />
              </summary>
              <nav className="header__drawer-nav" aria-label={t('general.menu')}>
                <DrawerItems items={items} />
              </nav>
            </details>
            <Brand className="header__brand">
              <Link to="/" className="header__home">
                {settings.logo === null ? (
                  store.name
                ) : (
                  <span style={{ inlineSize: `${String(settings.logoWidth)}px`, display: 'block' }}>
                    <Image
                      image={{ ...settings.logo, alt: settings.logo.alt || store.name }}
                      sizes={`${String(settings.logoWidth)}px`}
                      priority
                    />
                  </span>
                )}
              </Link>
            </Brand>
            <nav className="header__nav" aria-label={t('header.navigation')}>
              <DesktopItems items={items} />
            </nav>
            <div className="header__actions">
              {settings.showSearch ? (
                // A disclosure, like the drawer: it opens without a script.
                <details className="header__search">
                  <summary className="icon-button" aria-label={t('general.search')}>
                    <SearchIcon />
                  </summary>
                  <div className="header__search-panel">
                    <div className="page-width">
                      <SearchForm />
                    </div>
                  </div>
                </details>
              ) : null}
              {store.customerAccounts ? (
                <Link to="/account" className="icon-button">
                  <AccountIcon />
                  <span className="visually-hidden">{t('general.account')}</span>
                </Link>
              ) : null}
              <HeaderCart drawer={settings.showCartDrawer} />
            </div>
          </div>
        </header>
      </>
    );
  },
  styles: css`
    .header {
      position: relative;
      border-block-end: 1px solid var(--c-border);
    }
    .header__search > summary {
      list-style: none;
    }
    .header__search > summary::-webkit-details-marker {
      display: none;
    }
    .header__search-panel {
      position: absolute;
      inset-block-start: 100%;
      inset-inline: 0;
      padding-block: 1rem;
      border-block-end: 1px solid var(--c-border);
      background-color: var(--c-bg);
    }
    .header[data-sticky] {
      position: sticky;
      inset-block-start: 0;
      z-index: 10;
    }
    .header__inner {
      display: grid;
      grid-template-columns: auto 1fr auto;
      align-items: center;
      gap: 0.5rem 1rem;
      min-block-size: 4rem;
    }
    .header__brand {
      margin: 0;
      font-size: 1.25rem;
      font-weight: var(--heading-weight);
    }
    .header__home {
      display: inline-block;
      text-decoration: none;
    }
    .header__nav {
      display: none;
    }
    .header__menu,
    .header__drawer-nav ul,
    .header__submenu ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .header__link {
      display: inline-flex;
      align-items: center;
      min-block-size: 2.75rem;
      padding-inline: 0.5rem;
      text-decoration: none;
      cursor: pointer;
    }
    .header__link:hover {
      text-decoration: underline;
    }
    .header__actions {
      display: flex;
      justify-content: flex-end;
      gap: 0.25rem;
    }
    .header__drawer > summary {
      list-style: none;
    }
    .header__drawer > summary::-webkit-details-marker {
      display: none;
    }
    .header__drawer-nav {
      position: absolute;
      inset-inline: 0;
      z-index: 20;
      padding-block: 1rem;
      padding-inline: var(--gutter);
      border-block-end: 1px solid var(--c-border);
      background-color: var(--c-bg);
    }
    .header__drawer-nav ul ul {
      padding-inline-start: 1rem;
    }
    @media (min-width: 60em) {
      .header__inner {
        grid-template-columns: auto 1fr auto;
      }
      .header__drawer {
        display: none;
      }
      .header__nav {
        display: block;
      }
      .header__menu {
        display: flex;
        flex-wrap: wrap;
        gap: 0.25rem;
      }
      .header__submenu {
        position: relative;
      }
      .header__submenu > summary::marker {
        content: '';
      }
      .header__submenu > summary::after {
        margin-inline-start: 0.25rem;
        content: '▾';
      }
      .header__submenu ul {
        position: absolute;
        inset-inline-start: 0;
        z-index: 20;
        min-inline-size: 12rem;
        padding: 0.5rem;
        border: 1px solid var(--c-border);
        border-radius: var(--radius);
        background-color: var(--c-bg);
      }
    }
  `,
});
