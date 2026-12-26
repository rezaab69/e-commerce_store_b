import { describeTheme } from '@sb/theme-base/testing';

import { en } from '../locales.ts';
import { BAZAAR_THEME } from '../package.ts';
import { theme } from './theme.tsx';

describeTheme({ theme, package: BAZAAR_THEME, messages: en });
