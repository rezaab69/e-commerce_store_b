// The tags of an order (ORD-005), typed as words between commas and saved at the version read: a
// change somebody else made meanwhile is shown, not overwritten.
import { ApiError } from '@sb/api-client';
import { Order as OrderSchema, updateOrder } from '@sb/contracts';
import { Badge, Button, Form, TextField, useToast } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi, MeStore, Order } from '../api.ts';
import { splitValues } from '../catalog/product-form.ts';
import { Section } from '../catalog/section.tsx';
import { problemCodeOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { useOrderChanged } from './use-order-changed.ts';

export function OrderTags({
  api,
  store,
  order,
  editable,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly order: Order;
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.orders.page');
  const toast = useToast();
  const describeError = useDescribeError('admin.orders.page.errors');
  const describeFailure = useDescribeFailure();
  const changed = useOrderChanged(api, store.id);
  const form = useForm({ values: { tags: order.tags.join(', ') } });
  const save = useMutation({
    mutationFn: (tags: string[]) =>
      api.updateOrder({
        params: { storeId: store.id, orderId: order.id },
        body: { tags },
        expectedVersion: order.version,
      }),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      toast({ title: t('tagsSaved'), tone: 'success' });
      await changed(saved);
    },
    onError: async (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const current = OrderSchema.safeParse(error.current);
        if (current.success) {
          toast({ title: t('changedMeanwhile'), description: t('tagsReloaded'), tone: 'danger' });
          form.reset({ tags: current.data.tags.join(', ') });
          await changed(current.data);
          return;
        }
      }
      toast({ title: t('actionFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  if (!editable) {
    return (
      <Section title={t('tags')}>
        {order.tags.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('noTags')}</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {order.tags.map((tag) => (
              <li key={tag}>
                <Badge>{tag}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Section>
    );
  }
  return (
    <Section title={t('tags')}>
      <Form
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit(({ tags }) => {
            const parsed = updateOrder.body.safeParse({ tags: splitValues(tags) });
            if (parsed.success) save.mutate(parsed.data.tags);
            else form.setError('tags', { type: 'too_big' }, { shouldFocus: true });
          })(event)
        }
      >
        <TextField
          name="tags"
          label={t('tagsLabel')}
          description={t('tagsHelp')}
          autoComplete="off"
        />
        <div>
          <Button
            type="submit"
            variant="secondary"
            disabled={!form.formState.isDirty || save.isPending}
          >
            {t('saveTags')}
          </Button>
        </div>
      </Form>
    </Section>
  );
}
