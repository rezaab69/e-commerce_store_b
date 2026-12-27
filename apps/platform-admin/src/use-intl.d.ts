// Types every useTranslations() key against the console's texts: a missing key does not compile.
import type messages from './messages/en.json';

declare module 'use-intl' {
  interface AppConfig {
    Messages: typeof messages;
  }
}
