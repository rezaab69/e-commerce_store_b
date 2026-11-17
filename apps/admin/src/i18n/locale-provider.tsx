import { textDirection } from '@sb/i18n';
import { DirectionProvider } from '@sb/ui';
import { createContext, type JSX, type ReactNode, use, useEffect, useMemo, useState } from 'react';
import { IntlProvider } from 'use-intl';

import { AVAILABLE_LOCALES, DEFAULT_LOCALE, messagesFor } from './locales.ts';

interface LocaleSettings {
  readonly locale: string;
  readonly locales: readonly string[];
  readonly setLocale: (locale: string) => void;
}

const LocaleContext = createContext<LocaleSettings | null>(null);

// Dates show in the browser's time zone until stores have one (P1: the store's time zone).
const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * Provides the messages and the text direction of the current locale, and keeps the document's
 * `lang` and `dir` in step with it, so that the browser, assistive technology and the logical
 * CSS properties all follow.
 */
export function LocaleProvider({ children }: { readonly children: ReactNode }): JSX.Element {
  const [locale, setLocale] = useState(DEFAULT_LOCALE);
  const messages = useMemo(() => messagesFor(locale), [locale]);
  const direction = textDirection(locale);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = direction;
  }, [locale, direction]);

  const settings = useMemo(() => ({ locale, locales: AVAILABLE_LOCALES, setLocale }), [locale]);

  return (
    <LocaleContext value={settings}>
      <IntlProvider locale={locale} messages={messages} timeZone={TIME_ZONE}>
        <DirectionProvider dir={direction}>{children}</DirectionProvider>
      </IntlProvider>
    </LocaleContext>
  );
}

/**
 * The current locale, the ones available and a way to switch.
 *
 * @throws {Error} outside a `LocaleProvider`.
 */
export function useLocaleSettings(): LocaleSettings {
  const settings = use(LocaleContext);
  if (settings === null) throw new Error('useLocaleSettings needs a LocaleProvider above it');
  return settings;
}
