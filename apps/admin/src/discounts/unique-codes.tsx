// The unique codes of a discount (DSC-007; P8.7.3): batches to generate, download and withdraw.
import { zodResolver } from '@hookform/resolvers/zod';
import { CreateDiscountCodesRequest, DISCOUNT_CODES_PER_BATCH_MAX } from '@sb/contracts';
import { Button, ConfirmDialog, Form, TextField, useToast } from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import {
  type AdminApi,
  type Discount,
  type DiscountCodeBatch,
  discountCodeBatchesQuery,
  type MeStore,
} from '../api.ts';
import { saveText } from '../bulk/transfer.ts';
import { Section } from '../catalog/section.tsx';
import { useDescribeError, useDescribeFailure } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import { can } from '../shell/navigation.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';

const schema = z.object({
  quantity: z.string().regex(/^\d{1,4}$/),
  prefix: CreateDiscountCodesRequest.shape.prefix.unwrap(),
});

export function UniqueCodes({
  api,
  store,
  discount,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly discount: Discount;
}): JSX.Element {
  const t = useTranslations('admin.discounts.codes');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const tDialog = useTranslations('ui.dialog');
  const formatters = useStoreFormatters();
  const queryClient = useQueryClient();
  const [generating, setGenerating] = useState(false);
  const [withdrawing, setWithdrawing] = useState<DiscountCodeBatch | null>(null);
  const query = discountCodeBatchesQuery(api, store.id, discount.id);
  const batches = useQuery(query).data?.data ?? [];
  const editable = can(store, 'discounts:write');
  const params = { storeId: store.id, discountId: discount.id };
  const changed = () => queryClient.invalidateQueries({ queryKey: query.queryKey });

  const download = useMutation({
    mutationFn: (batch: DiscountCodeBatch) =>
      api.listDiscountCodes({ params: { ...params, batchId: batch.id } }),
    meta: { failures: 'local' },
    onSuccess: ({ data }, batch) => {
      const lines = data.map(({ code, used }) => `${code},${used ? 'yes' : 'no'}`);
      const name = ['codes', batch.prefix.toLowerCase(), batch.createdAt.slice(0, 10)];
      saveText(`${name.filter(Boolean).join('-')}.csv`, ['Code,Used', ...lines, ''].join('\r\n'));
    },
    onError: (error) => {
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const withdraw = useMutation({
    mutationFn: (batch: DiscountCodeBatch) =>
      api.withdrawDiscountCodes({ params: { ...params, batchId: batch.id } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await changed();
      toast({ title: t('withdrawn'), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
    onSettled: () => {
      setWithdrawing(null);
    },
  });
  return (
    <Section title={t('title')} description={t('description')}>
      {batches.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('none')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {batches.map((batch) => (
            <li key={batch.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="flex flex-col gap-1 text-sm">
                <span className="font-medium">
                  {t('batch', { count: batch.codesCount, used: batch.usedCount })}
                </span>
                <span className="text-fg-muted">
                  {t(batch.prefix === '' ? 'made' : 'madeWithPrefix', {
                    date: formatters.date(new Date(batch.createdAt), 'long'),
                    prefix: batch.prefix,
                  })}
                </span>
              </span>
              <span className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={download.isPending}
                  onClick={() => {
                    download.mutate(batch);
                  }}
                >
                  {t('download')}
                </Button>
                {editable && batch.usedCount < batch.codesCount ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setWithdrawing(batch);
                    }}
                  >
                    {t('withdraw')}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {editable ? (
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => {
            setGenerating(true);
          }}
        >
          {t('generate')}
        </Button>
      ) : null}
      {generating ? (
        <GenerateDialog
          api={api}
          params={params}
          onClose={() => {
            setGenerating(false);
          }}
          onDone={async () => {
            await changed();
            toast({ title: t('generated'), tone: 'success' });
            setGenerating(false);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={withdrawing !== null}
        title={t('withdrawTitle')}
        description={t('withdrawDescription')}
        confirmLabel={t('withdraw')}
        cancelLabel={t('cancel')}
        closeLabel={tDialog('close')}
        pending={withdraw.isPending}
        onConfirm={() => {
          if (withdrawing !== null) withdraw.mutate(withdrawing);
        }}
        onOpenChange={(open) => {
          if (!open) setWithdrawing(null);
        }}
      />
    </Section>
  );
}

function GenerateDialog({
  api,
  params,
  onClose,
  onDone,
}: {
  readonly api: AdminApi;
  readonly params: { readonly storeId: string; readonly discountId: string };
  readonly onClose: () => void;
  readonly onDone: () => Promise<void>;
}): JSX.Element {
  const t = useTranslations('admin.discounts.codes');
  const formId = useId();
  const describeError = useDescribeError('admin.discounts.codes.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<z.input<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { quantity: '100', prefix: '' },
  });
  const generate = useMutation({
    mutationFn: ({ quantity, prefix }: z.output<typeof schema>) =>
      api.createDiscountCodes({ params, body: { quantity: Number(quantity), prefix } }),
    meta: { failures: 'local' },
    onSuccess: onDone,
    onError: (error) => {
      form.setError('root', { message: describeFailure(error) });
    },
  });
  return (
    <FormDialog
      title={t('generate')}
      description={t('generateDescription', { max: DISCOUNT_CODES_PER_BATCH_MAX })}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={generate.isPending}
      saveLabel={t('generate')}
      cancelLabel={t('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            const count = Number(values.quantity);
            if (count < 1 || count > DISCOUNT_CODES_PER_BATCH_MAX) {
              form.setError('quantity', { type: 'invalid_format' });
            } else generate.mutate(values);
          })(event)
        }
      >
        <TextField name="quantity" label={t('quantity')} inputMode="numeric" required />
        <TextField name="prefix" label={t('prefix')} description={t('prefixHelp')} />
      </Form>
    </FormDialog>
  );
}
