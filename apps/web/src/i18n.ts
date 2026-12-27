// The site's own texts. They are not part of the shared catalog, which every app would carry along.
import { createFormatters, type Formatters } from '@sb/i18n';
import { createTranslator } from 'use-intl/core';

import type { Locale } from './locales.ts';
import en from './messages/en.json' with { type: 'json' };
import fa from './messages/fa.json' with { type: 'json' };

export type Messages = typeof en;

export const MESSAGES: Readonly<Record<Locale, Messages>> = Object.freeze({ en, fa });

function translator(locale: Locale) {
  return createTranslator({ locale, messages: MESSAGES[locale], timeZone: 'UTC' });
}

export type Translator = ReturnType<typeof translator>;

export const translatorFor = (locale: Locale): Translator => translator(locale);

export const formattersFor = (locale: Locale): Formatters =>
  createFormatters({ locale, timeZone: 'UTC' });
