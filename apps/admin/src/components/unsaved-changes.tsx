import { ConfirmDialog } from '@sb/ui';
import { useBlocker } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

/**
 * Asks before leaving a page with unsaved changes, in the admin and through the browser (UX §1:
 * unsaved changes are never lost silently).
 */
export function UnsavedChanges({ when }: { readonly when: boolean }): JSX.Element {
  const t = useTranslations('admin.unsavedChanges');
  const tDialog = useTranslations('ui.dialog');
  const blocker = useBlocker({
    shouldBlockFn: () => when,
    enableBeforeUnload: () => when,
    withResolver: true,
  });
  return (
    <ConfirmDialog
      open={blocker.status === 'blocked'}
      onOpenChange={(open) => {
        if (!open) blocker.reset?.();
      }}
      title={t('title')}
      description={t('description')}
      confirmLabel={t('leave')}
      cancelLabel={t('stay')}
      closeLabel={tDialog('close')}
      onConfirm={() => {
        blocker.proceed?.();
      }}
    />
  );
}
