import { describeUserAgent } from '@sb/core';
import { useCallback } from 'react';
import { useTranslations } from 'use-intl';

/** A browser as a person knows it: “Firefox on Windows”, as far as its header says. */
export function useBrowserName(): (userAgent: string | null) => string {
  const t = useTranslations('admin.browser');
  return useCallback(
    (userAgent: string | null) => {
      const { browser, system } = describeUserAgent(userAgent);
      if (browser !== null && system !== null) return t('both', { browser, system });
      return browser ?? system ?? t('unknown');
    },
    [t],
  );
}
