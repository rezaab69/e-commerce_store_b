// The fonts of the catalog as choices; the two of the device have names in the admin's language.
import { FONT_CATALOG } from '@sb/contracts';
import { useTranslations } from 'use-intl';

export function useFontOptions(): readonly { readonly value: string; readonly label: string }[] {
  const t = useTranslations('admin.themes.settingsForm');
  return FONT_CATALOG.map(({ id, name }) => ({
    value: id,
    label: id === 'system-sans' ? t('systemSans') : id === 'system-serif' ? t('systemSerif') : name,
  }));
}
