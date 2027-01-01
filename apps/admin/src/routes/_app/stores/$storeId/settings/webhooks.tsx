import { WEBHOOKS_MAX } from '@sb/contracts';
import { Badge, Banner, Button, EmptyState, LoadingState, Skeleton, useToast } from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { WebhookIcon } from 'lucide-react';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type Webhook, webhooksQuery } from '../../../../../api.ts';
import { type MadeToken, SecretDialog } from '../../../../../api-tokens/token-dialogs.tsx';
import { useDescribeFailure } from '../../../../../errors.ts';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import { PlanLink } from '../../../../../plan/usage.tsx';
import {
  DeleteDialog,
  type Deletion,
  SettingsHeader,
} from '../../../../../settings/settings-page.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../../stores/use-store-formatters.ts';
import { DeliveryLog } from '../../../../../webhooks/delivery-log.tsx';
import { WebhookDialog } from '../../../../../webhooks/webhook-dialog.tsx';
import { useCurrentStore } from '../route.tsx';

/** Settings → Webhooks (API-005; P8-WP2): which programs hear of what happens in the store. */
export const Route = createFileRoute('/_app/stores/$storeId/settings/webhooks')({
  component: WebhooksPage,
});

function WebhooksPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="apps:manage">
      <Webhooks />
    </RequirePermission>
  );
}

/** The dialog that is open, and the webhook it is about. */
type Asked =
  | { readonly dialog: 'create' }
  | { readonly dialog: 'edit' | 'log'; readonly webhook: Webhook }
  | { readonly dialog: 'secret'; readonly made: MadeToken };

/** What is asked about before it is done. */
type Question = Deletion & { readonly what: 'delete' | 'secret' };

function Webhooks(): JSX.Element {
  const t = useTranslations('admin.webhooks');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const query = webhooksQuery(api, store.id);
  const webhooks = useQuery(query);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const included = store.entitlements['api.access'];
  const refresh = () => queryClient.invalidateQueries({ queryKey: query.queryKey });
  const close = () => {
    setAsked(null);
    void refresh();
  };
  const saved = (made: MadeToken | null) => {
    if (made === null) toast({ title: t('saved'), tone: 'success' });
    setAsked(made === null ? null : { dialog: 'secret', made });
    void refresh();
  };
  const answer = useMutation({
    mutationFn: (one: Question) => one.run(),
    meta: { failures: 'local' },
    onSuccess: (_, { what }) => {
      if (what === 'delete') toast({ title: t('deleted'), tone: 'success' });
    },
    onError: (error, { what }) => {
      toast({
        title: t(what === 'delete' ? 'deleteFailed' : 'secretFailed'),
        description: describeFailure(error),
        tone: 'danger',
      });
    },
    onSettled: async () => {
      setQuestion(null);
      await refresh();
    },
  });
  const turn = useMutation({
    mutationFn: ({ id, enabled }: Webhook) =>
      api.updateWebhook({
        params: { storeId: store.id, webhookId: id },
        body: { enabled: !enabled },
      }),
    meta: { failures: 'local' },
    onSuccess: ({ enabled }) => {
      toast({ title: t(enabled ? 'switchedOn' : 'switchedOff'), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('switchFailed'), description: describeFailure(error), tone: 'danger' });
    },
    onSettled: refresh,
  });
  const full = (webhooks.data?.data.length ?? 0) >= WEBHOOKS_MAX;
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6">
      <SettingsHeader
        storeId={store.id}
        title={t('title')}
        description={t('description')}
        actions={
          included ? (
            <Button
              disabled={webhooks.data === undefined || full}
              onClick={() => {
                setAsked({ dialog: 'create' });
              }}
            >
              {t('create')}
            </Button>
          ) : null
        }
      />
      {included ? null : (
        <Banner
          title={t('notInPlanTitle')}
          description={t('notInPlanDescription')}
          action={<PlanLink store={store} />}
        />
      )}
      {full ? <Banner tone="warning" title={t('full', { max: WEBHOOKS_MAX })} /> : null}
      {webhooks.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-32 w-full" />
        </LoadingState>
      ) : webhooks.isError ? (
        <ListFailed error={webhooks.error} retry={() => void webhooks.refetch()} />
      ) : webhooks.data.data.length === 0 ? (
        <EmptyState
          icon={<WebhookIcon />}
          title={t('emptyTitle')}
          description={t('emptyDescription')}
        />
      ) : (
        <ul aria-label={t('title')} className="flex flex-col gap-3">
          {webhooks.data.data.map((webhook) => {
            const { id: webhookId, name } = webhook;
            const params = { storeId: store.id, webhookId };
            return (
              <WebhookCard
                key={webhookId}
                webhook={webhook}
                turning={turn.isPending}
                onAsk={(dialog) => {
                  setAsked({ dialog, webhook });
                }}
                onTurn={() => {
                  turn.mutate(webhook);
                }}
                onNewSecret={() => {
                  setQuestion({
                    what: 'secret',
                    title: t('newSecretTitle', { name }),
                    description: t('newSecretDescription'),
                    run: async () => {
                      const { secret } = await api.rotateWebhookSecret({ params });
                      setAsked({ dialog: 'secret', made: { name, secret } });
                    },
                  });
                }}
                onDelete={() => {
                  setQuestion({
                    what: 'delete',
                    title: t('deleteTitle', { name }),
                    description: t('deleteDescription'),
                    run: () => api.deleteWebhook({ params }),
                  });
                }}
              />
            );
          })}
        </ul>
      )}
      {asked?.dialog === 'create' || asked?.dialog === 'edit' ? (
        <WebhookDialog
          api={api}
          store={store}
          webhook={asked.dialog === 'edit' ? asked.webhook : null}
          onSaved={saved}
          onClose={close}
        />
      ) : null}
      {asked?.dialog === 'log' ? (
        <DeliveryLog api={api} store={store} webhook={asked.webhook} onClose={close} />
      ) : null}
      {asked?.dialog === 'secret' ? (
        <SecretDialog made={asked.made} description={t('secretDescription')} onClose={close} />
      ) : null}
      <DeleteDialog
        deletion={question}
        pending={answer.isPending}
        confirmLabel={t(question?.what === 'secret' ? 'newSecret' : 'delete')}
        cancelLabel={t('cancel')}
        onConfirm={() => {
          if (question !== null) answer.mutate(question);
        }}
        onClose={() => {
          setQuestion(null);
        }}
      />
    </div>
  );
}

function WebhookCard({
  webhook,
  turning,
  onAsk,
  onTurn,
  onNewSecret,
  onDelete,
}: {
  readonly webhook: Webhook;
  readonly turning: boolean;
  readonly onAsk: (dialog: 'edit' | 'log') => void;
  readonly onTurn: () => void;
  readonly onNewSecret: () => void;
  readonly onDelete: () => void;
}): JSX.Element {
  const t = useTranslations('admin.webhooks');
  const format = useStoreFormatters();
  const { disabledReason, enabled, failingSince, lastDeliveredAt, name, topics, url } = webhook;
  const when = (value: string) => format.dateTime(new Date(value), 'short');
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border bg-surface-raised shadow-sm p-4">
      <div className="flex flex-col gap-1 text-sm">
        <h2 className="font-medium break-words">
          {name}
          {enabled && failingSince === null ? null : (
            <Badge
              tone={enabled ? 'warning' : disabledReason === 'failing' ? 'danger' : 'neutral'}
              className="ms-2"
            >
              {t(enabled ? 'failing' : disabledReason === 'failing' ? 'givenUp' : 'off')}
            </Badge>
          )}
        </h2>
        <bdi dir="ltr" className="self-start font-mono text-xs break-all text-fg-muted">
          {url}
        </bdi>
        <span className="text-fg-muted">{t('hears', { count: topics.length })}</span>
        <span className="text-fg-muted">
          {lastDeliveredAt === null
            ? t('never')
            : t('lastDelivered', { when: when(lastDeliveredAt) })}
        </span>
        {failingSince === null ? null : (
          <span className="text-danger">{t('failingSince', { when: when(failingSince) })}</span>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          aria-label={t('logOf', { name })}
          onClick={() => {
            onAsk('log');
          }}
        >
          {t('log')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          aria-label={t('editNamed', { name })}
          onClick={() => {
            onAsk('edit');
          }}
        >
          {t('edit')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={turning}
          aria-label={t(enabled ? 'switchOffNamed' : 'switchOnNamed', { name })}
          onClick={onTurn}
        >
          {t(enabled ? 'switchOff' : 'switchOn')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          aria-label={t('newSecretNamed', { name })}
          onClick={onNewSecret}
        >
          {t('newSecret')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('deleteNamed', { name })}
          onClick={onDelete}
        >
          {t('delete')}
        </Button>
      </div>
    </li>
  );
}
