// The parts of a header, shared by the headers of the first-party themes: the logo or the store's
// name, the menu as disclosures on wide screens and as nested lists on narrow ones, search, the
// account and the cart. Nothing here needs a script but the cart's drawer.
import {
  css,
  currentStore,
  Image,
  Link,
  type RouteContext,
  s,
  type StorefrontClient,
  type StorefrontImage,
  type StorefrontMenu,
  type StorefrontMenuItem,
  themeSettings,
} from '@sb/theme-sdk';
import type { JSX, ReactNode } from 'react';

import { CartCount, CartDrawer } from '../client/cart.tsx';
import type { settings as globalSettings } from '../global-settings.ts';
import { colorScheme } from '../settings.ts';
import { t } from '../text.ts';
import { cartLabels } from './cart-labels.ts';
import { CheckoutLink } from './checkout-link.tsx';
import { AccountIcon, CartIcon, MenuIcon, SearchIcon } from './icons.tsx';
import { SearchForm } from './search-form.tsx';

/** What every header lets a merchant choose. */
export const headerSettings = {
  // The theme's own logo unless the header has another (1.12.0).
  logo: s.image({
    label: 'sections.header.settings.logo',
    info: 'sections.header.settings.logoInfo',
    group: 'brand',
  }),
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
};

/**
 * How the entries of a submenu open on wide screens (1.16.0): below their entry, or side by side in
 * a panel as wide as the page, each with its own entries under it.
 */
export const menuStyle = s.select({
  label: 'sections.header.settings.menuStyle',
  info: 'sections.header.settings.menuStyleInfo',
  options: [
    { value: 'dropdown', label: 'sections.header.settings.menuStyles.dropdown' },
    { value: 'mega', label: 'sections.header.settings.menuStyles.mega' },
  ],
  default: 'dropdown',
});

/** Without a menu, or with an empty one, the header links home and the catalog. */
function defaultItems(): StorefrontMenuItem[] {
  return [
    { title: t('general.home'), href: '/', items: [] },
    { title: t('general.catalog'), href: '/collections', items: [] },
  ];
}

/** The desktop menu: a submenu opens as a disclosure, which needs no script. */
export function HeaderMenu({
  items,
  mega = false,
}: {
  readonly items: readonly StorefrontMenuItem[];
  readonly mega?: boolean;
}): JSX.Element {
  return (
    <ul className="header__menu">
      {items.map((item) => (
        <li key={`${item.title}:${item.href}`}>
          {item.items.length === 0 ? (
            <Link to={item.href} className="header__link">
              {item.title}
            </Link>
          ) : (
            <details className={mega ? 'header__submenu header__submenu--mega' : 'header__submenu'}>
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
                    {mega && child.items.length > 0 ? (
                      <ul aria-label={child.title}>
                        {child.items.map((entry) => (
                          <li key={`${entry.title}:${entry.href}`}>
                            <Link to={entry.href} className="header__link">
                              {entry.title}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : null}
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

function CartLink({ icon }: { readonly icon: ReactNode }): JSX.Element {
  return (
    <Link to="/cart" className="icon-button cart-link__link">
      {icon}
      <span className="visually-hidden">{t('general.cart')}</span> <CartCount />
    </Link>
  );
}

/** The cart in the header: a link to its page, or what opens it in a drawer. */
export function HeaderCart({
  drawer,
  icon = <CartIcon />,
}: {
  readonly drawer: boolean;
  /** A theme's own, such as a bag (P5-WP10). */
  readonly icon?: ReactNode;
}): JSX.Element {
  if (!drawer) return <CartLink icon={icon} />;
  return (
    <CartDrawer
      link={<CartLink icon={icon} />}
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

/** The menu chosen, or the one every store receives (P3-WP6). */
export function loadHeaderMenu(
  storefront: StorefrontClient,
  menu: string | null,
): Promise<StorefrontMenu | null> {
  return storefront.menus.get(menu === null ? { handle: 'main-menu' } : { id: menu });
}

/** The entries of a header's menu; the store's main pages while it has none. */
export function headerItems(menu: StorefrontMenu | null): readonly StorefrontMenuItem[] {
  return menu === null || menu.items.length === 0 ? defaultItems() : menu.items;
}

/** Leads past the header; the first stop of the keyboard on every page. */
export function SkipLink(): JSX.Element {
  return (
    <a className="skip-link" href="#main-content">
      {t('general.skipToContent')}
    </a>
  );
}

/** The menu of narrow screens, behind a button. */
export function HeaderDrawer({
  items,
}: {
  readonly items: readonly StorefrontMenuItem[];
}): JSX.Element {
  return (
    <details className="header__drawer">
      <summary className="icon-button" aria-label={t('general.menu')}>
        <MenuIcon />
      </summary>
      <nav className="header__drawer-nav" aria-label={t('general.menu')}>
        <DrawerItems items={items} />
      </nav>
    </details>
  );
}

/**
 * The logo or the store's name, leading home. On the home page it is the page's one `h1` (storefront
 * §14 SEO); elsewhere the template's main section has it.
 */
export function HeaderBrand({
  logo: own,
  logoWidth,
  route,
}: {
  readonly logo: StorefrontImage | null;
  readonly logoWidth: number;
  readonly route: RouteContext;
}): JSX.Element {
  const store = currentStore();
  const logo = own ?? themeSettings<typeof globalSettings>().logo ?? null;
  const Brand = route.templateKey === 'index' ? 'h1' : 'div';
  return (
    <Brand className="header__brand">
      <Link to="/" className="header__home">
        {logo === null ? (
          store.name
        ) : (
          <span style={{ inlineSize: `${String(logoWidth)}px`, display: 'block' }}>
            <Image
              image={{ ...logo, alt: logo.alt || store.name }}
              sizes={`${String(logoWidth)}px`}
              priority
            />
          </span>
        )}
      </Link>
    </Brand>
  );
}

/** Search behind a button. A disclosure, like the drawer: it opens without a script. */
export function HeaderSearch(): JSX.Element {
  return (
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
  );
}

/** The way to the shopper's account, where the store offers one. */
export function HeaderAccount(): JSX.Element | null {
  return currentStore().customerAccounts ? (
    <Link to="/account" className="icon-button">
      <AccountIcon />
      <span className="visually-hidden">{t('general.account')}</span>
    </Link>
  ) : null;
}

export const headerStyles = css`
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
  /* About how high the header is; a theme whose header is higher says so. */
  html {
    --header-height: 4.875rem;
  }
  /* The page wraps every section, and the header would scroll away inside its wrapper: the wrapper
     is what stays. Not on a screen so low, or enlarged so much, that little would be left of it. */
  @media (min-height: 30em) {
    :has(> .header[data-sticky]) {
      position: sticky;
      inset-block-start: 0;
      z-index: 30;
    }
    html:has(.header[data-sticky]) {
      --header-offset: var(--header-height);
      scroll-padding-block-start: calc(var(--header-offset) + 1rem);
    }
    /* A menu that stays with the header scrolls by itself, or its end could not be reached. */
    .header[data-sticky] :is(.header__drawer-nav, .header__submenu ul) {
      overflow-y: auto;
      overscroll-behavior: contain;
    }
    .header[data-sticky] .header__drawer-nav {
      max-block-size: calc(100dvh - 100%);
    }
    .header[data-sticky] .header__submenu ul {
      max-block-size: calc(100dvh - var(--header-height));
    }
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
    /* From one edge of the header to the other, below it. */
    .header__submenu--mega {
      position: static;
    }
    .header__submenu.header__submenu--mega > ul {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
      gap: 1rem 2rem;
      align-items: start;
      inset-block-start: 100%;
      inset-inline: 0;
      padding-block: 1.5rem;
      padding-inline: max(var(--gutter), (100% - var(--page-width)) / 2 + var(--gutter));
      border-inline: 0;
      border-radius: 0;
    }
    .header__submenu.header__submenu--mega ul ul {
      position: static;
      min-inline-size: 0;
      max-block-size: none;
      padding: 0;
      border: 0;
      overflow: visible;
    }
    .header__submenu--mega > ul > li > .header__link {
      font-weight: 600;
    }
  }
`;
