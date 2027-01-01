// The texts only the visual editor shows. A build takes them out of the catalogs of the first load
// (`admin-texts.ts`; NFR-PERF-05), so they are fetched with the editor and added to the others here.
import { type Messages, SOURCE_LOCALE, supportedLocale } from '@sb/i18n';
import { type JSX, type ReactNode, use, useMemo } from 'react';
import { IntlProvider, useTimeZone } from 'use-intl';

import { useLocaleSettings } from './locale-provider.tsx';

type EditorMessages = Messages['admin']['editor'];

const fetched = new Map<string, Promise<Partial<EditorMessages>>>();

/** From the build, the editor's groups; from a development server, which splits nothing, none. */
function textsOf(locale: string): Promise<Partial<EditorMessages>> {
  if (import.meta.env.DEV) return NONE;
  const language = supportedLocale(locale);
  const known = fetched.get(language);
  if (known !== undefined) return known;
  const texts = (
    language === SOURCE_LOCALE
      ? import('@sb/i18n/messages/en?editor')
      : import('@sb/i18n/messages/fa?editor')
  ).then(({ default: groups }) => groups);
  // Fetched again when the editor is opened the next time.
  texts.catch(() => fetched.delete(language));
  fetched.set(language, texts);
  return texts;
}

const NONE: Promise<Partial<EditorMessages>> = Promise.resolve({});

export function EditorTexts({ children }: { readonly children: ReactNode }): JSX.Element {
  const { locale, messages } = useLocaleSettings();
  const timeZone = useTimeZone();
  const texts = use(textsOf(locale));
  const whole = useMemo((): Messages => {
    const { admin } = messages;
    return { ...messages, admin: { ...admin, editor: { ...admin.editor, ...texts } } };
  }, [messages, texts]);
  return (
    <IntlProvider
      locale={locale}
      messages={whole}
      {...(timeZone === undefined ? {} : { timeZone })}
    >
      {children}
    </IntlProvider>
  );
}
