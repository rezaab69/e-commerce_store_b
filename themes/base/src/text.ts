// The theme's translator (storefront §14 Localization): keys are checked against the English
// catalog when the theme compiles; the runtime picks the store's language.
import { translator } from '@sb/theme-sdk';

import en from '../locales/en.json' with { type: 'json' };
import fa from '../locales/fa.json' with { type: 'json' };

export const t = translator<typeof en>();

/** The catalogs by language; English is the source and the fallback. */
export const LOCALES = Object.freeze({ en, fa });
