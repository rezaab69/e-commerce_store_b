import { currentStore, defineSection, Link, s } from '@sb/theme-sdk';

import { POLICY_TITLES } from '../policies.ts';
import { t } from '../text.ts';

export const footer = defineSection({
  type: 'footer',
  name: 'sections.footer',
  templates: ['group.footer'],
  maxPerTemplate: 1,
  settings: { menu: s.menu({ label: 'settings.menu' }) },
  loader: ({ settings, storefront }) =>
    storefront.menus.get(settings.menu === null ? { handle: 'footer' } : { id: settings.menu }),
  Component: ({ data }) => {
    const { name, policies } = currentStore();
    const items = data?.items ?? [];
    // The menu may link to a policy already.
    const others = policies.filter((type) => !items.some(({ href }) => href.endsWith(`/${type}`)));
    return (
      <footer data-scheme="surface">
        <div className="wrap">
          <nav aria-label={t('general.footer')}>
            <ul className="links">
              {items.map((item) => (
                <li key={`${item.title}:${item.href}`}>
                  <Link to={item.href}>{item.title}</Link>
                </li>
              ))}
              {others.map((type) => (
                <li key={type}>
                  <Link to={`/policies/${type}`}>{t(POLICY_TITLES[type])}</Link>
                </li>
              ))}
            </ul>
          </nav>
          <p>{t('general.copyright', { store: name })}</p>
        </div>
      </footer>
    );
  },
});
