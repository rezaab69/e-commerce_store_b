// What the settings screens share: the header with the way back, a load that failed, the dialog a
// form of theirs opens in, and the question before something is deleted.
import {
  Banner,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  PageHeader,
} from '@sb/ui';
import { Link } from '@tanstack/react-router';
import { ChevronLeftIcon } from 'lucide-react';
import type { JSX, ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { useDescribeFailure } from '../errors.ts';

export function SettingsHeader({
  storeId,
  title,
  description,
  actions,
}: {
  readonly storeId: string;
  readonly title: string;
  readonly description: string;
  readonly actions?: ReactNode;
}): JSX.Element {
  const t = useTranslations('admin.settings');
  return (
    <PageHeader
      title={title}
      description={description}
      actions={actions}
      back={
        <Link
          to="/stores/$storeId/settings"
          params={{ storeId }}
          className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
        >
          <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
          {t('title')}
        </Link>
      }
    />
  );
}

export function LoadFailed({
  title,
  retryLabel,
  error,
  retry,
}: {
  readonly title: string;
  readonly retryLabel: string;
  readonly error: unknown;
  readonly retry: () => void;
}): JSX.Element {
  const describeFailure = useDescribeFailure();
  return (
    <Banner
      tone="danger"
      title={title}
      description={describeFailure(error)}
      action={
        <Button variant="secondary" onClick={retry}>
          {retryLabel}
        </Button>
      }
    />
  );
}

/** A dialog around the form `formId`; it stays open while the form is saved. */
export function FormDialog({
  title,
  description,
  error,
  formId,
  saving,
  isReady = true,
  saveLabel,
  cancelLabel,
  onClose,
  children,
}: {
  readonly title: string;
  readonly description: string;
  /** Why saving failed, when that is about no one field. */
  readonly error: string | undefined;
  readonly formId: string;
  readonly saving: boolean;
  /** `false` while what would be saved is still being worked out. */
  readonly isReady?: boolean;
  readonly saveLabel: string;
  readonly cancelLabel: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}): JSX.Element {
  const tDialog = useTranslations('ui.dialog');
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {error === undefined ? null : <Banner tone="danger" title={error} />}
        {children}
        <DialogFooter>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button type="submit" form={formId} disabled={saving || !isReady}>
            {saveLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What is about to be deleted, and the words of the question. */
export interface Deletion {
  readonly title: string;
  readonly description: string;
  readonly run: () => Promise<unknown>;
}

export function DeleteDialog({
  deletion,
  pending,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onClose,
}: {
  readonly deletion: Deletion | null;
  readonly pending: boolean;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly onConfirm: (deletion: Deletion) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const tDialog = useTranslations('ui.dialog');
  return (
    <ConfirmDialog
      open={deletion !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={deletion?.title ?? ''}
      description={deletion?.description ?? ''}
      confirmLabel={confirmLabel}
      cancelLabel={cancelLabel}
      closeLabel={tDialog('close')}
      pending={pending}
      onConfirm={() => {
        if (deletion !== null) onConfirm(deletion);
      }}
    />
  );
}
