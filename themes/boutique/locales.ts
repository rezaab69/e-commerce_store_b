// The theme's text: the base theme's, whose sections it shares, with its own.
import { baseEnglish, basePersian, extendCatalog } from '@sb/theme-base/locales';

import ownEnglish from './locales/en.json' with { type: 'json' };
import ownPersian from './locales/fa.json' with { type: 'json' };

export const en = extendCatalog(baseEnglish, ownEnglish);
export const fa = extendCatalog(basePersian, ownPersian);
