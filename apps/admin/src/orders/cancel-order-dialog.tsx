// Cancelling an order (ORD-003; P4.8.4): why, whether its items can be sold again, and a note for
// the timeline. Giving the money of a paid order back is a step of its own, which follows on
// request (P4-WP9); staff who may not refund are told that the money stays where it is.
import { ORDER_CANCEL_REASONS, ORDER_COMMENT_MAX_LENGTH } from '@sb/contracts';
import {
  Banner,
  Button,
  CheckboxField,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Form,
  SelectField,
  TextareaField,
  useToast,
} from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi, MeStore, Order } from '../api.ts';
import { messageKeyOf, problemCodeOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { type Ids, useOrderChanged } from './use-order-changed.ts';

type CancelBody = Parameters<AdminApi['cancelOrder']>[0]['body'];

type CancelValues = Required<CancelBody> & { readonly refund: boolean };

export function CancelOrderDialog({
  api,
  ids,
  store,
  order,
  canRefund,
  onClose,
}: {
  readonly api: AdminApi;
  readonly ids: Ids;
  readonly store: MeStore;
  readonly order: Order;
  /** Whether the order holds money this member of staff may give back. */
  readonly canRefund: boolean;
  readonly onClose: (isRefundNext: boolean) => void;
}): JSX.Element {
  const t = useTranslations('admin.orders.page');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeError = useDescribeError('admin.orders.page.errors');
  const describeFailure = useDescribeFailure();
  const changed = useOrderChanged(api, store.id);
  const form = useForm<CancelValues>({
    defaultValues: { reason: 'customer', restock: true, note: '', refund: canRefund },
  });
  const cancel = useMutation({
    mutationFn: ({ reason, restock, note }: CancelValues) =>
      api.cancelOrder({
        params: { storeId: store.id, orderId: order.id },
        body: { reason, restock, note },
        idempotencyKey: ids.next(),
      }),
    meta: { failures: 'local' },
    onSuccess: async (saved, { refund }) => {
      toast({ title: t('done.cancel'), tone: 'success' });
      // The refund is of the order as it is now.
      const shown = changed(saved);
      onClose(refund);
      await shown;
    },
    onError: (error) => {
      const stale = problemCodeOf(error) === 'conflict';
      if (stale) {
        onClose(false);
        void queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'orders', order.id] });
      }
      toast({
        title: t('actionFailed'),
        description: stale ? t('changedMeanwhile') : describeFailure(error),
        tone: 'danger',
      });
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !cancel.isPending) onClose(false);
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{t('cancelTitle', { name: order.name })}</DialogTitle>
          <DialogDescription>{t('cancelDescription')}</DialogDescription>
        </DialogHeader>
        {canRefund || order.financialStatus === 'pending' || order.payment === null ? null : (
          <Banner tone="warning" title={t('notRefunded')} />
        )}
        <Form
          id="cancel-order"
          form={form}
          describeError={describeError}
          onSubmit={(event) =>
            void form.handleSubmit((values) => {
              cancel.mutate(values);
            })(event)
          }
        >
          <fieldset disabled={cancel.isPending} className="contents">
            <SelectField
              name="reason"
              label={t('reason')}
              options={ORDER_CANCEL_REASONS.map((value) => ({
                value,
                label: t(`reasons.${messageKeyOf(value)}`),
              }))}
            />
            <CheckboxField
              name="restock"
              label={t('restock')}
              description={t('restockDescription')}
            />
            {canRefund ? (
              <CheckboxField
                name="refund"
                label={t('refundNext')}
                description={t('refundNextDescription')}
              />
            ) : null}
            <TextareaField
              name="note"
              label={t('cancelNote')}
              description={t('cancelNoteDescription')}
              rows={2}
              maxLength={ORDER_COMMENT_MAX_LENGTH}
            />
          </fieldset>
        </Form>
        <DialogFooter>
          <Button
            variant="secondary"
            disabled={cancel.isPending}
            onClick={() => {
              onClose(false);
            }}
          >
            {t('keep')}
          </Button>
          <Button
            type="submit"
            form="cancel-order"
            variant="danger"
            disabled={cancel.isPending}
            aria-busy={cancel.isPending}
          >
            {t('cancelOrder')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
