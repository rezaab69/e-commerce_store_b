import { describeTheme } from '@sb/theme-base/testing';

import { en } from '../locales.ts';
import { ATELIER_THEME } from '../package.ts';
import { theme } from './theme.tsx';

describeTheme({ theme, package: ATELIER_THEME, messages: en });
