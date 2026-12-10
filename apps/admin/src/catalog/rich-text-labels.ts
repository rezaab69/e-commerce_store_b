import type { RichTextLabels } from '@sb/ui/rich-text';
import { useMemo } from 'react';
import { useTranslations } from 'use-intl';

/** The rich-text editor's words, from the catalog. */
export function useRichTextLabels(): RichTextLabels {
  const t = useTranslations('admin.richText');
  return useMemo(
    () => ({
      toolbar: t('toolbar'),
      bold: t('bold'),
      italic: t('italic'),
      heading2: t('heading2'),
      heading3: t('heading3'),
      bulletList: t('bulletList'),
      orderedList: t('orderedList'),
      link: t('link'),
      unlink: t('unlink'),
      undo: t('undo'),
      redo: t('redo'),
      linkTitle: t('linkTitle'),
      linkDescription: t('linkDescription'),
      linkAddress: t('linkAddress'),
      linkApply: t('linkApply'),
      linkCancel: t('linkCancel'),
      linkInvalid: t('linkInvalid'),
    }),
    [t],
  );
}
