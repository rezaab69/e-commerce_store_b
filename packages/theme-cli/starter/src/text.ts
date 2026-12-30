// The theme's texts. `t('cart.title')` is checked against locales/en.json when the theme compiles.
import { translator } from '@sb/theme-sdk';

import en from '../locales/en.json' with { type: 'json' };
import fa from '../locales/fa.json' with { type: 'json' };

export const t = translator<typeof en>();

export const LOCALES = Object.freeze({ en, fa });
