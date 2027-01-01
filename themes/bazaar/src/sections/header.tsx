import {
  HeaderAccount,
  HeaderBrand,
  HeaderCart,
  HeaderDrawer,
  headerItems,
  HeaderMenu,
  headerSettings,
  headerStyles,
  loadHeaderMenu,
  menuStyle,
  SearchForm,
  SkipLink,
} from '@sb/theme-base/kit';
import { css, defineSection, editableAttributes } from '@sb/theme-sdk';

import { t } from '../text.ts';

/** A header for finding things: search always open, and the categories in a bar of their own. */
export const header = defineSection({
  type: 'header',
  name: 'sections.header.name',
  templates: ['group.header'],
  maxPerTemplate: 1,
  settings: { ...headerSettings, menuStyle },
  loader: ({ settings, storefront }) => loadHeaderMenu(storefront, settings.menu),
  Component: ({ settings, data, route }) => {
    const items = headerItems(data);
    return (
      <>
        <SkipLink />
        <header
          className="header header--market"
          data-scheme={settings.colorScheme}
          {...editableAttributes({ 'data-scheme': 'colorScheme' })}
          data-sticky={settings.sticky ? '' : undefined}
        >
          <div className="page-width header__inner">
            <HeaderDrawer items={items} />
            <HeaderBrand logo={settings.logo} logoWidth={settings.logoWidth} route={route} />
            {settings.showSearch ? (
              <div className="header__find">
                <SearchForm />
              </div>
            ) : null}
            <div className="header__actions">
              <HeaderAccount />
              <HeaderCart drawer={settings.showCartDrawer} />
            </div>
          </div>
          <nav className="header__nav" aria-label={t('header.categories')}>
            <div className="page-width">
              <HeaderMenu items={items} mega={settings.menuStyle === 'mega'} />
            </div>
          </nav>
        </header>
      </>
    );
  },
  styles: css`
    ${headerStyles}
    html {
      --header-height: 9.0625rem;
    }
    .header--market .header__inner {
      grid-template-columns: auto 1fr auto;
      padding-block: 0.5rem;
    }
    .header--market .header__find {
      grid-row: 2;
      grid-column: 1 / -1;
    }
    .header--market .header__find .field__label {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .header--market .header__nav {
      border-block-start: 1px solid var(--c-border);
      background-color: var(--c-subtle);
    }
    .header--market .header__menu {
      font-weight: 600;
    }
    @media (min-width: 60em) {
      .header--market .header__inner {
        grid-template-columns: auto minmax(0, 1fr) auto;
        gap: 2rem;
      }
      .header--market .header__find {
        grid-row: auto;
        grid-column: auto;
        inline-size: min(100%, 44rem);
        justify-self: center;
      }
    }
  `,
});
