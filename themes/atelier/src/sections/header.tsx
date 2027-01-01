import {
  HeaderAccount,
  HeaderBrand,
  HeaderCart,
  HeaderDrawer,
  headerItems,
  HeaderMenu,
  HeaderSearch,
  headerSettings,
  headerStyles,
  loadHeaderMenu,
  menuStyle,
  SkipLink,
} from '@sb/theme-base/kit';
import { css, defineSection, editableAttributes } from '@sb/theme-sdk';

import { t } from '../text.ts';

/** A header in two centered rows: the logo or the name, then the menu. */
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
          className="header header--centered"
          data-scheme={settings.colorScheme}
          {...editableAttributes({ 'data-scheme': 'colorScheme' })}
          data-sticky={settings.sticky ? '' : undefined}
        >
          <div className="page-width header__inner">
            <div className="header__start">
              <HeaderDrawer items={items} />
              {settings.showSearch ? <HeaderSearch /> : null}
            </div>
            <HeaderBrand logo={settings.logo} logoWidth={settings.logoWidth} route={route} />
            <div className="header__actions">
              <HeaderAccount />
              <HeaderCart drawer={settings.showCartDrawer} />
            </div>
            <nav className="header__nav" aria-label={t('header.navigation')}>
              <HeaderMenu items={items} mega={settings.menuStyle === 'mega'} />
            </nav>
          </div>
        </header>
      </>
    );
  },
  styles: css`
    ${headerStyles}
    html {
      --header-height: 6.5rem;
    }
    /* The menu has a line of its own. */
    @media (min-width: 60em) {
      html {
        --header-height: 9.75rem;
      }
    }
    .header--centered .header__inner {
      grid-template-columns: 1fr auto 1fr;
      padding-block: 0.75rem;
    }
    .header--centered .header__start {
      display: flex;
    }
    .header--centered .header__brand {
      text-align: center;
      font-size: 1.5rem;
      letter-spacing: 0.04em;
    }
    .header--centered .header__brand img {
      margin-inline: auto;
    }
    .header--centered .header__nav {
      grid-column: 1 / -1;
    }
    .header--centered .header__menu {
      justify-content: center;
      column-gap: 1rem;
      font-size: 0.875rem;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .header--centered .header__submenu ul {
      letter-spacing: normal;
      text-transform: none;
    }
  `,
});
