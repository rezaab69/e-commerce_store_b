// Closing a store (TEN-009), at the end of Settings → General for its owners: what happens and when,
// the exports to take along first, and the store's handle to type before it is done.
import { Button, ConfirmDialog, useToast } from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi, MeStore } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { useDescribeFailure } from '../errors.ts';
import { can } from '../shell/navigation.ts';

export function CloseStore({
  api,
  store,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
}): JSX.Element | null {
  const t = useTranslations('admin.closeStore');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const queryClient = useQueryClient();
  const [asked, setAsked] = useState(false);
  const close = useMutation({
    mutationFn: () =>
      api.closeStore({ params: { storeId: store.id }, body: { confirmation: store.handle } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      setAsked(false);
      await queryClient.invalidateQueries();
      toast({ title: t('closed') });
    },
    onError: (error) => {
      setAsked(false);
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  if (store.status === 'closed' || !can(store, 'store:close')) return null;
  return (
    <Section title={t('title')}>
      <p className="text-sm">{t('what')}</p>
      <p className="text-sm">
        {t.rich('export', {
          link: (chunks) => (
            <Link
              to="/stores/$storeId/bulk-jobs"
              params={{ storeId: store.id }}
              className="font-semibold underline underline-offset-2"
            >
              {chunks}
            </Link>
          ),
        })}
      </p>
      <div>
        <Button
          variant="danger"
          onClick={() => {
            setAsked(true);
          }}
        >
          {t('action')}
        </Button>
      </div>
      <ConfirmDialog
        open={asked}
        onOpenChange={setAsked}
        title={t('confirm.title', { name: store.name })}
        description={t('confirm.description')}
        confirmLabel={t('action')}
        cancelLabel={t('confirm.cancel')}
        closeLabel={t('confirm.close')}
        pending={close.isPending}
        typeToConfirm={{
          value: store.handle,
          label: t('confirm.type', { handle: store.handle }),
        }}
        onConfirm={() => {
          close.mutate();
        }}
      />
    </Section>
  );
}
