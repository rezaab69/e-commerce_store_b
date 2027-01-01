import { defineSection, editableAttributes } from '@sb/theme-sdk';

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
} from '../components/header-parts.tsx';
import { t } from '../text.ts';

/** The header group's section: the logo or the store's name, the menu, search and the cart. */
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
          className="header"
          data-scheme={settings.colorScheme}
          {...editableAttributes({ 'data-scheme': 'colorScheme' })}
          data-sticky={settings.sticky ? '' : undefined}
        >
          <div className="page-width header__inner">
            <HeaderDrawer items={items} />
            <HeaderBrand logo={settings.logo} logoWidth={settings.logoWidth} route={route} />
            <nav className="header__nav" aria-label={t('header.navigation')}>
              <HeaderMenu items={items} mega={settings.menuStyle === 'mega'} />
            </nav>
            <div className="header__actions">
              {settings.showSearch ? <HeaderSearch /> : null}
              <HeaderAccount />
              <HeaderCart drawer={settings.showCartDrawer} />
            </div>
          </div>
        </header>
      </>
    );
  },
  styles: headerStyles,
});
