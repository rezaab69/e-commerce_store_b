import { createFormatters, type Formatters } from '@sb/i18n';
import { useMemo } from 'react';
import { useLocale } from 'use-intl';

/** Dates of the person's own account: in the time zone of their browser, not of a store. */
export function useAccountFormatters(): Formatters {
  const locale = useLocale();
  return useMemo(
    () => createFormatters({ locale, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    [locale],
  );
}
