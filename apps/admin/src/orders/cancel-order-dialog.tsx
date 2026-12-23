// Cancelling an order (ORD-003; P4.8.4): why, whether its items can be sold again, and a note for
// the timeline. Giving the money back is a choice of its own, which comes with refunds (P4-WP9);
// until then the dialog says that a paid order's money stays where it is.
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

export function CancelOrderDialog({
  api,
  ids,
  store,
  order,
  onClose,
}: {
  readonly api: AdminApi;
  readonly ids: Ids;
  readonly store: MeStore;
  readonly order: Order;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.orders.page');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeError = useDescribeError('admin.orders.page.errors');
  const describeFailure = useDescribeFailure();
  const changed = useOrderChanged(api, store.id);
  const form = useForm<CancelBody>({
    defaultValues: { reason: 'customer', restock: true, note: '' },
  });
  const cancel = useMutation({
    mutationFn: (body: CancelBody) =>
      api.cancelOrder({
        params: { storeId: store.id, orderId: order.id },
        body,
        idempotencyKey: ids.next(),
      }),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      onClose();
      toast({ title: t('done.cancel'), tone: 'success' });
      await changed(saved);
    },
    onError: (error) => {
      const stale = problemCodeOf(error) === 'conflict';
      if (stale) {
        onClose();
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
        if (!open && !cancel.isPending) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{t('cancelTitle', { name: order.name })}</DialogTitle>
          <DialogDescription>{t('cancelDescription')}</DialogDescription>
        </DialogHeader>
        {order.financialStatus === 'pending' || order.payment === null ? null : (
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
          <Button variant="secondary" disabled={cancel.isPending} onClick={onClose}>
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
