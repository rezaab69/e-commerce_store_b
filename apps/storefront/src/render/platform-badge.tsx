import type { JSX } from 'react';

import type { Translator } from '../i18n.ts';

/**
 * "Powered by" under the footer of stores whose plan does not take it away
 * (`branding.remove_badge`; BIL-006). The storefront shows it, not the theme, so every theme does.
 * It takes the page's own colors, muted by size alone, so its contrast is the page's.
 */
export function PlatformBadge({
  t,
  site,
}: {
  readonly t: Translator;
  /** The platform's own site. */
  readonly site: string | undefined;
}): JSX.Element {
  const text = <small>{t('storefront.badge.text')}</small>;
  return (
    <aside
      aria-label={t('storefront.badge.label')}
      style={{ paddingBlock: '0.75rem', paddingInline: '1rem', textAlign: 'center' }}
    >
      {site === undefined ? (
        text
      ) : (
        <a href={site} style={{ color: 'inherit' }} rel="nofollow">
          {text}
        </a>
      )}
    </aside>
  );
}
