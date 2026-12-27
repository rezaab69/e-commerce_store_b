import { languageName, SOURCE_LOCALE, SUPPORTED_LOCALES } from '@sb/i18n';
import { Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@sb/ui';
import { type JSX, useId } from 'react';
import { useTranslations } from 'use-intl';

import { useLocaleSettings } from '../i18n/locale-provider.tsx';

const isTranslated = (locale: string): boolean =>
  SUPPORTED_LOCALES.some((supported) => supported === locale);

/**
 * The language of this browser: on the public pages, where nobody is signed in yet, and in
 * development everywhere, with the pseudo-locales that check long text and right-to-left layout.
 * A language is called what its speakers call it; a pseudo-locale, what every developer reads.
 */
export function LanguageSwitch(): JSX.Element {
  const t = useTranslations('admin.shell');
  const { locale, locales, setLocale } = useLocaleSettings();
  const id = useId();
  return (
    <div className="flex min-w-0 items-center gap-2">
      {/* On a narrow screen the label is only read out, so that the top bar fits. */}
      <Label htmlFor={id} className="sr-only text-fg-muted sm:not-sr-only">
        {t('language')}
      </Label>
      <Select
        value={locale}
        onValueChange={(next) => {
          void setLocale(next);
        }}
      >
        <SelectTrigger id={id} className="w-36 sm:w-60">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {locales.map((option) => (
            <SelectItem key={option} value={option} lang={option}>
              {languageName(option, isTranslated(option) ? option : SOURCE_LOCALE)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
