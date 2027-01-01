// What staff do with a draft order that is saved (ORD-008): email its link, make it an order of what
// is paid elsewhere, or delete it.
import { DRAFT_MESSAGE_MAX_LENGTH, DRAFT_PAYMENT_NAME_MAX_LENGTH } from '@sb/contracts';
import {
  Button,
  ConfirmDialog,
  Form,
  SelectField,
  TextareaField,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type JSX, useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi, DraftOrder, MeStore } from '../../api.ts';
import { problemCodeOf, problemMeta, useDescribeError, useDescribeFailure } from '../../errors.ts';
import { FormDialog } from '../../settings/settings-page.tsx';
import { useStoreFormatters } from '../../stores/use-store-formatters.ts';
import { moneyText } from '../order-text.ts';
import { useRequestKey } from '../use-order-action.ts';
import type { Ids } from '../use-order-changed.ts';

interface DraftActionProps {
  readonly api: AdminApi;
  readonly ids: Ids;
  readonly store: MeStore;
  readonly draft: DraftOrder;
}

/** Why the API would not do it: what is missing, or what happened to the draft meanwhile. */
function useDescribeRefusal(): (error: unknown) => string {
  const t = useTranslations('admin.draftOrders');
  const describeFailure = useDescribeFailure();
  return (error) => {
    if (problemMeta(error, 'reason') === 'being_paid') return t('beingPaid');
    if (problemMeta(error, 'reason') === 'completed') return t('alreadyCompleted');
    const code = problemCodeOf(error);
    if (code === 'validation_error') return t('incomplete');
    return code === 'insufficient_stock' ? t('tooFew') : describeFailure(error);
  };
}

export function DraftActions({
  api,
  ids,
  store,
  draft,
  isDirty,
  onChanged,
  onDeleted,
}: DraftActionProps & {
  /** Whether there are changes which none of it would know about. */
  readonly isDirty: boolean;
  readonly onChanged: (saved: DraftOrder) => Promise<void>;
  readonly onDeleted: () => Promise<void>;
}): JSX.Element {
  const t = useTranslations('admin.draftOrders');
  const tDialog = useTranslations('ui.dialog');
  const helpId = useId();
  const toast = useToast();
  const navigate = useNavigate();
  const describeRefusal = useDescribeRefusal();
  const [asking, setAsking] = useState<'send' | 'complete' | 'delete' | null>(null);
  const close = () => {
    setAsking(null);
  };
  const remove = useMutation({
    mutationFn: () =>
      api.deleteDraftOrder({ params: { storeId: store.id, draftOrderId: draft.id } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      toast({ title: t('deleted'), tone: 'success' });
      await onDeleted();
      await navigate({
        to: '/stores/$storeId/orders/drafts',
        params: { storeId: store.id },
        ignoreBlocker: true,
      });
    },
    onError: (error) => {
      close();
      toast({ title: t('deleteFailed'), description: describeRefusal(error), tone: 'danger' });
    },
  });
  const dialog = { api, ids, store, draft, onChanged, onClose: close };
  return (
    <>
      {isDirty ? (
        <span id={helpId} className="text-sm text-fg-muted">
          {t('saveFirst')}
        </span>
      ) : null}
      <Button
        variant="danger-outline"
        onClick={() => {
          setAsking('delete');
        }}
      >
        {t('delete')}
      </Button>
      {(['complete', 'send'] as const).map((action) => (
        <Button
          key={action}
          variant={action === 'send' ? 'primary' : 'secondary'}
          disabled={isDirty}
          {...(isDirty ? { 'aria-describedby': helpId } : {})}
          onClick={() => {
            setAsking(action);
          }}
        >
          {t(`${action}.action`)}
        </Button>
      ))}
      <ConfirmDialog
        open={asking === 'delete'}
        onOpenChange={close}
        tone="danger"
        title={t('deleteTitle', { name: draft.name })}
        description={t('deleteDescription')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        closeLabel={tDialog('close')}
        pending={remove.isPending}
        onConfirm={() => {
          remove.mutate();
        }}
      />
      {asking === 'send' ? <SendDialog {...dialog} /> : null}
      {asking === 'complete' ? <CompleteDialog {...dialog} /> : null}
    </>
  );
}

interface DialogProps extends DraftActionProps {
  readonly onChanged: (saved: DraftOrder) => Promise<void>;
  readonly onClose: () => void;
}

function SendDialog({ api, ids, store, draft, onChanged, onClose }: DialogProps): JSX.Element {
  const t = useTranslations('admin.draftOrders');
  const toast = useToast();
  const formId = useId();
  const describeError = useDescribeError('admin.draftOrders.send.errors');
  const describeRefusal = useDescribeRefusal();
  const keyOf = useRequestKey(ids);
  const form = useForm({ defaultValues: { message: draft.message } });
  const send = useMutation({
    mutationFn: (body: { readonly message: string }) =>
      api.sendDraftOrder({
        params: { storeId: store.id, draftOrderId: draft.id },
        body,
        idempotencyKey: keyOf(body),
      }),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      toast({ title: t('send.done', { email: saved.email }), tone: 'success' });
      onClose();
      await onChanged(saved);
    },
    onError: (error) => {
      form.setError('root', { message: describeRefusal(error) });
    },
  });
  const isAddressed = draft.email !== '';
  return (
    <FormDialog
      title={t('send.title', { name: draft.name })}
      description={isAddressed ? t('send.description', { email: draft.email }) : t('send.noEmail')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={send.isPending}
      isReady={isAddressed}
      saveLabel={t('send.action')}
      cancelLabel={t('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            send.mutate(values);
          })(event)
        }
      >
        <TextareaField
          name="message"
          rows={4}
          label={t('send.message')}
          description={t('send.messageHelp')}
          maxLength={DRAFT_MESSAGE_MAX_LENGTH}
        />
      </Form>
    </FormDialog>
  );
}

function CompleteDialog({ api, ids, store, draft, onChanged, onClose }: DialogProps): JSX.Element {
  const t = useTranslations('admin.draftOrders');
  const toast = useToast();
  const formId = useId();
  const formatters = useStoreFormatters();
  const describeError = useDescribeError('admin.draftOrders.complete.errors');
  const describeRefusal = useDescribeRefusal();
  const keyOf = useRequestKey(ids);
  const form = useForm({ defaultValues: { paid: 'yes', paymentName: t('complete.suggested') } });
  const complete = useMutation({
    mutationFn: (body: { readonly paid: boolean; readonly paymentName: string }) =>
      api.completeDraftOrder({
        params: { storeId: store.id, draftOrderId: draft.id },
        body,
        idempotencyKey: keyOf(body),
      }),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      toast({ title: t('complete.done', { name: saved.order?.name ?? '' }), tone: 'success' });
      onClose();
      await onChanged(saved);
    },
    onError: (error) => {
      form.setError('root', { message: describeRefusal(error) });
    },
  });
  return (
    <FormDialog
      title={t('complete.title', { name: draft.name })}
      description={t('complete.description', { total: moneyText(formatters, draft.total) })}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={complete.isPending}
      saveLabel={t('complete.action')}
      cancelLabel={t('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit(({ paid, paymentName }) => {
            const named = paymentName.trim();
            if (named === '') form.setError('paymentName', { type: 'required' });
            else complete.mutate({ paid: paid === 'yes', paymentName: named });
          })(event)
        }
      >
        <SelectField
          name="paid"
          label={t('complete.paid')}
          options={(['yes', 'no'] as const).map((value) => ({
            value,
            label: t(`complete.paidOptions.${value}`),
          }))}
        />
        <TextField
          name="paymentName"
          label={t('complete.paymentName')}
          description={t('complete.paymentNameHelp')}
          maxLength={DRAFT_PAYMENT_NAME_MAX_LENGTH}
        />
      </Form>
    </FormDialog>
  );
}
