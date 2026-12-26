// The theme's text: the base theme's, whose sections it shares, with its own.
import { baseEnglish, extendCatalog } from '@sb/theme-base/locales';

import own from './locales/en.json' with { type: 'json' };

export const en = extendCatalog(baseEnglish, own);
