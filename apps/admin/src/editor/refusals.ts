// Why the editor cannot do something now, in words.
import type { Refusal } from '@sb/theme-sdk/document';
import { useTranslations } from 'use-intl';

export function useRefusalText(): (refusal: Refusal) => string {
  const t = useTranslations('admin.editor.refusals');
  return ({ code, maximum }) => {
    switch (code) {
      case 'too_many_sections':
        return t('tooManySections', { maximum });
      case 'too_many_blocks':
        return t('tooManyBlocks', { maximum });
      case 'too_many_of_type':
        return t('tooManyOfType', { maximum });
    }
  };
}
