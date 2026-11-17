// Types every useTranslations() key against the source catalog: a missing key does not compile.
import type { Messages } from '@sb/i18n';

declare module 'use-intl' {
  interface AppConfig {
    Messages: Messages;
  }
}
