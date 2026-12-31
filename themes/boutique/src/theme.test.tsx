import { describeTheme } from '@sb/theme-base/testing';

import { en } from '../locales.ts';
import { BOUTIQUE_THEME } from '../package.ts';
import { theme } from './theme.tsx';

describeTheme({ theme, package: BOUTIQUE_THEME, messages: en });
