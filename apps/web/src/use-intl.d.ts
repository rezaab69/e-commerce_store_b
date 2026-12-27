// Types the message keys: a key that does not exist fails the type check.
import type { Messages } from './i18n.ts';

declare module 'use-intl' {
  interface AppConfig {
    Messages: Messages;
  }
}
