// The theme's translator, over the base theme's text and its own.
import { translator } from '@sb/theme-sdk';

import { en, fa } from '../locales.ts';

export const t = translator<typeof en>();

export const LOCALES = Object.freeze({ en, fa });
