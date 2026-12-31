// The header (P5-WP10): the menu, the name in the middle, and what a shopper reaches for at the end. An
// entry of the menu with entries of its own opens a panel as wide as the page, which also shows the
// picture of the collection it leads to; a phone has the same in one tall list.
import {
  HeaderAccount,
  HeaderBrand,
  HeaderCart,
  headerItems,
  HeaderSearch,
  headerSettings,
  headerStyles,
  loadHeaderMenu,
  MenuIcon,
  SkipLink,
} from '@sb/theme-base/kit';
import {
  css,
  currentStore,
  defineSection,
  editableAttributes,
  Image,
  Link,
  s,
  type StorefrontCollection,
  type StorefrontMenuItem,
} from '@sb/theme-sdk';
import type { JSX } from 'react';

import { MenuBehavior } from '../client/menu-behavior.tsx';
import { Wishlist } from '../client/wishlist.tsx';
import { hasWishlist } from '../components/piece-card.tsx';
import { BagIcon } from '../components/icons.tsx';
import { t } from '../text.ts';

/** Panels with a picture, at most: each is a collection to read. */
const PICTURES_MAX = 6;

/** The handle of the collection that an address of the store leads to. */
export function collectionHandle(href: string): string | null {
  const [, handle] = /^\/collections\/([^/?#]+)/u.exec(href) ?? [];
  if (handle === undefined) return null;
  try {
    return decodeURIComponent(handle);
  } catch {
    return null;
  }
}

function MenuList({
  items,
  className,
}: {
  readonly items: readonly StorefrontMenuItem[];
  readonly className?: string;
}): JSX.Element {
  return (
    <ul className={className}>
      {items.map((item) => (
        <li key={`${item.title}:${item.href}`}>
          <Link to={item.href} className="header__link">
            {item.title}
          </Link>
          {item.items.length === 0 ? null : <MenuList items={item.items} />}
        </li>
      ))}
    </ul>
  );
}

function Panel({
  item,
  collection,
}: {
  readonly item: StorefrontMenuItem;
  readonly collection: StorefrontCollection | null;
}): JSX.Element {
  return (
    <details>
      <summary className="header__link">{item.title}</summary>
      <div className="mega__panel">
        <div className="page-width mega__inner">
          <div
            className="mega__entries"
            role="group"
            aria-label={t('header.submenu', { title: item.title })}
          >
            <Link to={item.href} className="header__link mega__all">
              {t('header.all', { title: item.title })}
            </Link>
            <MenuList items={item.items} className="mega__links" />
          </div>
          {collection === null || collection.image === null ? null : (
            <Link to={item.href} className="mega__picture">
              <Image image={collection.image} sizes="20rem" decorative />
              <span>{collection.title}</span>
            </Link>
          )}
        </div>
      </div>
    </details>
  );
}

/** The menu of narrow screens: entries with entries of their own unfold. */
function Drawer({ items }: { readonly items: readonly StorefrontMenuItem[] }): JSX.Element {
  return (
    <details className="header__drawer">
      <summary className="icon-button" aria-label={t('general.menu')}>
        <MenuIcon />
      </summary>
      <nav className="header__drawer-nav" aria-label={t('general.menu')}>
        <ul>
          {items.map((item) => (
            <li key={`${item.title}:${item.href}`}>
              {item.items.length === 0 ? (
                <Link to={item.href} className="header__link">
                  {item.title}
                </Link>
              ) : (
                <details>
                  <summary className="header__link">{item.title}</summary>
                  <MenuList
                    items={[
                      { title: t('header.all', { title: item.title }), href: item.href, items: [] },
                      ...item.items,
                    ]}
                  />
                </details>
              )}
            </li>
          ))}
          {currentStore().customerAccounts ? (
            <li>
              <Link to="/account" className="header__link">
                {t('general.account')}
              </Link>
            </li>
          ) : null}
        </ul>
      </nav>
    </details>
  );
}

export const header = defineSection({
  type: 'header',
  name: 'sections.header.name',
  templates: ['group.header'],
  maxPerTemplate: 1,
  settings: {
    ...headerSettings,
    showPictures: s.checkbox({
      label: 'sections.header.settings.showPictures',
      info: 'sections.header.settings.showPicturesInfo',
      default: true,
    }),
  },
  async loader({ settings, storefront }) {
    const items = headerItems(await loadHeaderMenu(storefront, settings.menu));
    const handles = settings.showPictures
      ? items
          .filter((item) => item.items.length > 0)
          .flatMap(({ href }) => collectionHandle(href) ?? [])
          .slice(0, PICTURES_MAX)
      : [];
    const collections = await Promise.all(
      [...new Set(handles)].map((handle) => storefront.collections.get({ handle })),
    );
    return { items, collections: collections.filter((collection) => collection !== null) };
  },
  Component: ({ settings, data, route }) => {
    const items = data?.items ?? headerItems(null);
    const collectionOf = ({ href }: StorefrontMenuItem) => {
      const handle = collectionHandle(href);
      return data?.collections.find((collection) => collection.handle === handle) ?? null;
    };
    return (
      <>
        <SkipLink />
        <header
          className="header boutique-header"
          data-scheme={settings.colorScheme}
          {...editableAttributes({ 'data-scheme': 'colorScheme' })}
          data-sticky={settings.sticky ? '' : undefined}
        >
          <div className="page-width header__inner">
            <MenuBehavior>
              <Drawer items={items} />
              <nav className="header__nav mega" aria-label={t('header.navigation')}>
                <ul className="header__menu">
                  {items.map((item) => (
                    <li key={`${item.title}:${item.href}`}>
                      {item.items.length === 0 ? (
                        <Link to={item.href} className="header__link">
                          {item.title}
                        </Link>
                      ) : (
                        <Panel item={item} collection={collectionOf(item)} />
                      )}
                    </li>
                  ))}
                </ul>
              </nav>
            </MenuBehavior>
            <HeaderBrand logo={settings.logo} logoWidth={settings.logoWidth} route={route} />
            <div className="header__actions">
              {settings.showSearch ? <HeaderSearch /> : null}
              {/* A phone has it in the menu: there is no room for four beside the name. */}
              <div className="header__account">
                <HeaderAccount />
              </div>
              {hasWishlist() ? (
                <Wishlist
                  labels={{
                    title: t('wishlist.title'),
                    open: t('wishlist.title'),
                    close: t('general.close'),
                    empty: t('wishlist.empty'),
                    remove: t('wishlist.remove'),
                    note: t('wishlist.note'),
                  }}
                  emptyAction={
                    <Link to="/collections" className="button button--secondary">
                      {t('notFound.continue')}
                    </Link>
                  }
                />
              ) : null}
              <HeaderCart drawer={settings.showCartDrawer} icon={<BagIcon />} />
            </div>
          </div>
        </header>
      </>
    );
  },
  styles: css`
    ${headerStyles}
    /* The page wraps every section: what stays on the screen is the wrapper, which stands in the body. */
    :has(> .boutique-header[data-sticky]) {
      position: sticky;
      inset-block-start: 0;
      z-index: 10;
    }
    html:has(.boutique-header[data-sticky]) {
      scroll-padding-block-start: 5.5rem;
    }
    .boutique-header {
      border-block-end-color: var(--c-line);
    }
    .boutique-header .header__inner {
      grid-template-columns: 1fr auto 1fr;
      gap: 0.25rem;
      min-block-size: 4.5rem;
    }
    .header__account {
      display: none;
    }
    @media (min-width: 48em) {
      .header__account {
        display: contents;
      }
    }
    .header__start {
      display: flex;
      align-items: center;
    }
    .boutique-header .header__brand {
      font-family: var(--font-heading);
      font-size: clamp(1.25rem, 5vw, 1.75rem);
      letter-spacing: var(--track-tight);
      text-align: center;
    }
    .boutique-header .header__brand img {
      margin-inline: auto;
    }
    .boutique-header .header__actions {
      gap: 0;
    }
    .boutique-header .header__link {
      padding-inline: 0;
    }
    .boutique-header summary {
      list-style: none;
    }
    .boutique-header summary::-webkit-details-marker {
      display: none;
    }
    .wishlist-link {
      position: relative;
    }
    .boutique-header .header__drawer-nav {
      inset-block-start: 100%;
      block-size: calc(100dvh - 4.5rem);
      overflow-y: auto;
      overscroll-behavior: contain;
      padding-block: 1rem 3rem;
      animation: boutique-rise 0.25s ease-out;
    }
    .boutique-header .header__drawer-nav > ul > li {
      border-block-end: 1px solid var(--c-line);
    }
    .boutique-header .header__drawer-nav > ul > li > .header__link,
    .boutique-header .header__drawer-nav summary {
      display: flex;
      justify-content: space-between;
      min-block-size: 3.75rem;
      text-decoration: none;
      font-family: var(--font-heading);
      font-size: 1.375rem;
    }
    .boutique-header .header__drawer-nav summary::after {
      font-family: var(--font-body);
      content: '+';
    }
    .boutique-header .header__drawer-nav [open] > summary::after {
      content: '–';
    }
    .boutique-header .header__drawer-nav details > ul {
      padding-block-end: 1rem;
    }
    html:has(.header__drawer[open]) {
      overflow: hidden;
    }

    @media (min-width: 60em) {
      html:has(.header__drawer[open]) {
        overflow: auto;
      }
      .boutique-header .header__menu {
        gap: 0 1.75rem;
      }
      .boutique-header .header__menu > li > .header__link,
      .boutique-header .mega summary {
        position: relative;
        font-size: 0.8125rem;
        letter-spacing: var(--track);
        text-transform: uppercase;
      }
      .boutique-header .header__link:hover {
        text-decoration: none;
      }
      .boutique-header .header__menu > li > .header__link::after,
      .boutique-header .mega summary::after {
        position: absolute;
        inset-block-end: 0.5rem;
        inset-inline: 0;
        block-size: 1px;
        background-color: currentColor;
        content: '';
        transform: scaleX(0);
        transition: transform 0.25s ease;
      }
      .boutique-header .header__menu > li > .header__link:hover::after,
      .boutique-header .mega summary:hover::after,
      .boutique-header .mega [open] > summary::after {
        transform: scaleX(1);
      }
      .mega__panel {
        position: absolute;
        inset-block-start: 100%;
        inset-inline: 0;
        z-index: 20;
        padding-block: 2.5rem;
        border-block: 1px solid var(--c-line);
        background-color: var(--c-bg);
        animation: boutique-rise 0.25s ease-out;
      }
      .mega__inner {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 3rem;
        align-items: start;
      }
      .mega ul ul,
      .mega__links {
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .mega__all {
        margin-block-end: 0.5rem;
        font-family: var(--font-heading);
        font-size: 1.5rem;
      }
      .mega__links {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
        gap: 0 2rem;
      }
      /* Plain entries read down, then across. */
      .mega__links:not(:has(ul)) {
        grid-template-rows: repeat(6, auto);
        grid-template-columns: none;
        grid-auto-columns: minmax(11rem, max-content);
        grid-auto-flow: column;
      }
      .mega__links .header__link:hover {
        text-decoration: underline;
      }
      .mega__links ul .header__link {
        min-block-size: 2.25rem;
        opacity: 0.85;
      }
      .mega__picture {
        display: grid;
        gap: 0.75rem;
        inline-size: 16rem;
        text-decoration: none;
      }
      .mega__picture img {
        inline-size: 100%;
        aspect-ratio: 4 / 5;
        object-fit: cover;
      }
    }
  `,
});
