// What a customer may ask a store for (CUS-006; P7.6.1): a copy of everything it holds about them, and
// to be forgotten. The erasure cannot be undone, so the customer's email is typed first, and the
// member of staff proves who they are.
import { Button, ConfirmDialog, useToast } from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi, Customer, MeStore } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { downloadFile } from '../components/save-file.ts';
import { problemMeta, useDescribeFailure } from '../errors.ts';
import { can } from '../shell/navigation.ts';
import { customerName } from './customer-form.ts';

const OBSTACLES = {
  open_orders: 'openOrders',
  payment_in_progress: 'paymentInProgress',
} as const;

const isObstacle = (reason: unknown): reason is keyof typeof OBSTACLES =>
  typeof reason === 'string' && reason in OBSTACLES;

export function PersonalDataSection({
  api,
  store,
  customer,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly customer: Customer;
}): JSX.Element | null {
  const t = useTranslations('admin.customers.personalData');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const [asking, setAsking] = useState(false);
  const params = { storeId: store.id, customerId: customer.id };

  const copy = useMutation({
    mutationFn: () => api.exportCustomerData({ params }),
    meta: { failures: 'local' },
    onSuccess: (data) => {
      const text = JSON.stringify(data, null, 2);
      downloadFile(`${customer.id}.json`, new Blob([text], { type: 'application/json' }));
      toast({ title: t('copied'), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('copyFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const erase = useMutation({
    mutationFn: () => api.eraseCustomer({ params }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await navigate({
        to: '/stores/$storeId/customers',
        params: { storeId: store.id },
        // What was being typed about them goes with them.
        ignoreBlocker: true,
        replace: true,
      });
      queryClient.removeQueries({ queryKey: ['stores', store.id, 'customers'] });
      toast({ title: t('erased'), tone: 'success' });
    },
    onError: (error) => {
      setAsking(false);
      const reason = problemMeta(error, 'reason');
      toast({
        title: t('eraseFailed'),
        description: isObstacle(reason)
          ? t(`obstacles.${OBSTACLES[reason]}`)
          : describeFailure(error),
        tone: 'danger',
      });
    },
  });

  const mayCopy = can(store, 'customers:export');
  const mayErase = can(store, 'customers:erase');
  if (!mayCopy && !mayErase) return null;
  return (
    <Section title={t('title')} description={t('description')}>
      <div className="flex flex-wrap gap-2">
        {mayCopy ? (
          <Button
            variant="secondary"
            disabled={copy.isPending}
            onClick={() => {
              copy.mutate();
            }}
          >
            {t('copy')}
          </Button>
        ) : null}
        {mayErase ? (
          <Button
            variant="danger"
            onClick={() => {
              setAsking(true);
            }}
          >
            {t('erase')}
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('confirmTitle', { name: customerName(customer) })}
        description={t('confirmDescription')}
        confirmLabel={t('erase')}
        cancelLabel={t('cancel')}
        closeLabel={tDialog('close')}
        pending={erase.isPending}
        typeToConfirm={{
          value: customer.email,
          label: t('confirmType', { email: customer.email }),
        }}
        onConfirm={() => {
          erase.mutate();
        }}
      />
    </Section>
  );
}
