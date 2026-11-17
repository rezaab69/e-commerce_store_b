import { languageName } from '@sb/i18n';
import { Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@sb/ui';
import { type JSX, useId } from 'react';
import { useTranslations } from 'use-intl';

import { useLocaleSettings } from '../i18n/locale-provider.tsx';
import { DEFAULT_LOCALE } from '../i18n/locales.ts';

/**
 * Development builds only: switches the admin into a pseudo-locale, to check long text and
 * right-to-left layout without translations. Options are named in the source language, which
 * every developer reads ("Arabic (Pseudo-Bidi)"), not in themselves.
 */
export function DevLocaleSwitch(): JSX.Element {
  const t = useTranslations('admin.devTools');
  const { locale, locales, setLocale } = useLocaleSettings();
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id} className="text-fg-muted">
        {t('language')}
      </Label>
      <Select value={locale} onValueChange={setLocale}>
        <SelectTrigger id={id} className="w-60">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {locales.map((option) => (
            <SelectItem key={option} value={option} lang={option}>
              {languageName(option, DEFAULT_LOCALE)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
