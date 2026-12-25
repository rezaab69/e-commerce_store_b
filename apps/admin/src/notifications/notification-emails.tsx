// The emails a store sends (NTF-001; P4.10.5): each with its preview, which is shown in a frame
// without scripts or an origin, and a test to whoever asks for it.
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  LoadingState,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useRouteContext } from '@tanstack/react-router';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import {
  type MeStore,
  type NotificationType,
  notificationPreviewQuery,
  notificationTemplatesQuery,
} from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { messageKeyOf, useDescribeFailure } from '../errors.ts';
import { LoadFailed } from '../settings/settings-page.tsx';
import { can } from '../shell/navigation.ts';
import { EmailFrame } from './email-frame.tsx';

export function NotificationEmails({ store }: { readonly store: MeStore }): JSX.Element {
  const t = useTranslations('admin.settings.notifications');
  const { api } = useRouteContext({ from: '/_app/stores/$storeId' });
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const templates = useQuery(notificationTemplatesQuery(api, store.id));
  const [shown, setShown] = useState<NotificationType | null>(null);
  const test = useMutation({
    mutationFn: (type: NotificationType) =>
      api.sendTestNotification({ params: { storeId: store.id, type } }),
    meta: { failures: 'local' },
    onSuccess: async ({ to }) => {
      toast({ title: t('testSent', { to }), tone: 'success' });
      await queryClient.invalidateQueries({
        queryKey: ['stores', store.id, 'notifications', 'messages'],
      });
    },
    onError: (error) => {
      toast({ title: t('testFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <Section title={t('emails')} description={t('emailsHelp')}>
      {templates.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-32 w-full" />
        </LoadingState>
      ) : templates.isError ? (
        <LoadFailed
          title={t('loadFailed')}
          retryLabel={t('retry')}
          error={templates.error}
          retry={() => void templates.refetch()}
        />
      ) : (
        <ul className="divide-y divide-border">
          {templates.data.data.map(({ type, audience, customizedLocales }) => {
            const email = t(`types.${messageKeyOf(type)}`);
            return (
              <li key={type} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{email}</span>
                  <Badge tone="neutral">{t(`audiences.${audience}`)}</Badge>
                  {customizedLocales.length === 0 ? null : (
                    <Badge tone="success">{t('customized')}</Badge>
                  )}
                </span>
                <span className="flex flex-wrap gap-2">
                  {can(store, 'settings:write') ? (
                    <Button variant="secondary" size="sm" asChild>
                      <Link
                        to="/stores/$storeId/settings/notifications/$type"
                        params={{ storeId: store.id, type }}
                        aria-label={t('editOf', { email })}
                      >
                        {t('edit')}
                      </Link>
                    </Button>
                  ) : null}
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={t('previewOf', { email })}
                    onClick={() => {
                      setShown(type);
                    }}
                  >
                    {t('preview')}
                  </Button>
                  {can(store, 'settings:write') ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={t('sendTestOf', { email })}
                      disabled={test.isPending}
                      onClick={() => {
                        test.mutate(type);
                      }}
                    >
                      {t('sendTest')}
                    </Button>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {shown === null ? null : (
        <PreviewDialog
          store={store}
          type={shown}
          onClose={() => {
            setShown(null);
          }}
        />
      )}
    </Section>
  );
}

function PreviewDialog({
  store,
  type,
  onClose,
}: {
  readonly store: MeStore;
  readonly type: NotificationType;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.notifications');
  const { api } = useRouteContext({ from: '/_app/stores/$storeId' });
  const preview = useQuery(notificationPreviewQuery(api, store.id, type));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent closeLabel={t('previewDialog.close')} className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t(`types.${messageKeyOf(type)}`)}</DialogTitle>
          <DialogDescription>{t('previewDialog.description')}</DialogDescription>
        </DialogHeader>
        {preview.isPending ? (
          <LoadingState label={t('loading')}>
            <Skeleton className="h-64 w-full" />
          </LoadingState>
        ) : preview.isError ? (
          <LoadFailed
            title={t('previewDialog.failed')}
            retryLabel={t('retry')}
            error={preview.error}
            retry={() => void preview.refetch()}
          />
        ) : (
          <EmailFrame preview={preview.data} />
        )}
      </DialogContent>
    </Dialog>
  );
}
