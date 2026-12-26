import type { JSX } from 'react';

import type { Translator } from '../i18n.ts';

/**
 * "Powered by" under the footer of stores whose plan does not take it away
 * (`branding.remove_badge`; BIL-006). The storefront shows it, not the theme, so every theme does.
 * It takes the page's own colors, muted by size alone, so its contrast is the page's.
 */
export function PlatformBadge({ t }: { readonly t: Translator }): JSX.Element {
  return (
    <aside
      aria-label={t('storefront.badge.label')}
      style={{ paddingBlock: '0.75rem', paddingInline: '1rem', textAlign: 'center' }}
    >
      <small>{t('storefront.badge.text')}</small>
    </aside>
  );
}
