import { css, Link, themeSettings } from '@sb/theme-sdk';
import type { JSX } from 'react';

import type { settings } from '../global-settings.ts';
import { t } from '../text.ts';

const NETWORKS = [
  ['socialInstagram', 'settings.socialInstagram'],
  ['socialFacebook', 'settings.socialFacebook'],
  ['socialTiktok', 'settings.socialTiktok'],
  ['socialYoutube', 'settings.socialYoutube'],
  ['socialX', 'settings.socialX'],
  ['socialTelegram', 'settings.socialTelegram'],
  ['socialWhatsapp', 'settings.socialWhatsapp'],
  ['socialPinterest', 'settings.socialPinterest'],
] as const;

/** The store's pages on other networks, by name, from the theme's global settings (1.12.0). */
export function SocialLinks(): JSX.Element | null {
  const global = themeSettings<typeof settings>();
  const links = NETWORKS.flatMap(([key, name]) => {
    const link = global[key] ?? null;
    return link === null ? [] : [{ key, link, name: t(name) }];
  });
  return links.length === 0 ? null : (
    <nav aria-label={t('footer.social')}>
      <ul className="social-links">
        {links.map(({ key, link, name }) => (
          <li key={key}>
            <Link to={link}>{name}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export const socialLinksStyles = css`
  .social-links {
    display: flex;
    flex-wrap: wrap;
    gap: 0 1.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .social-links a {
    display: inline-flex;
    align-items: center;
    min-block-size: 2.75rem;
  }
`;
