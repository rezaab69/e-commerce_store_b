// What was sent to a webhook and how its program answered (P8.2.3): anything can be sent again, and a
// test tries the address out.
import { WEBHOOK_DELIVERY_STATUSES, WEBHOOK_LOG_DAYS } from '@sb/contracts';
import {
  Badge,
  type BadgeProps,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Label,
  LoadingState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import {
  type AdminApi,
  type MeStore,
  type Webhook,
  type WebhookDelivery,
  webhookDeliveryQuery,
} from '../api.ts';
import { useDescribeFailure } from '../errors.ts';
import { ListFailed } from '../lists/list-failed.tsx';
import { useFormattersOf } from '../stores/use-store-formatters.ts';
import { useTopicName } from './topics.ts';

const TONES: Readonly<Record<WebhookDelivery['status'], NonNullable<BadgeProps['tone']>>> = {
  queued: 'neutral',
  delivered: 'success',
  failed: 'danger',
  cancelled: 'neutral',
};

/** How often the log is read again while a first attempt is on its way. */
const FOLLOW_MS = 2_000;

type StatusFilter = WebhookDelivery['status'] | 'all';

export function DeliveryLog({
  api,
  store,
  webhook,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly webhook: Webhook;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.webhooks');
  const tDialog = useTranslations('ui.dialog');
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const filterId = useId();
  const [status, setStatus] = useState<StatusFilter>('all');
  const params = { storeId: store.id, webhookId: webhook.id };
  const listKey = ['stores', store.id, 'webhooks', webhook.id, 'deliveries'] as const;
  const log = useInfiniteQuery({
    queryKey: [...listKey, status] as const,
    queryFn: ({ pageParam, signal }) =>
      api.listWebhookDeliveries(
        {
          params,
          query: {
            ...(status === 'all' ? {} : { status }),
            ...(pageParam === undefined ? {} : { cursor: pageParam }),
          },
        },
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: ({ page }) => page.nextCursor ?? undefined,
    refetchInterval: ({ state }) =>
      state.data?.pages[0]?.data.some((one) => one.status === 'queued' && one.attempts === 0) ===
      true
        ? FOLLOW_MS
        : false,
  });
  const send = useMutation({
    mutationFn: (delivery: WebhookDelivery | null) =>
      delivery === null
        ? api.testWebhook({ params })
        : api.replayWebhookDelivery({ params: { ...params, webhookDeliveryId: delivery.id } }),
    meta: { failures: 'local' },
    onSuccess: (_, delivery) => {
      toast({ title: t(delivery === null ? 'tested' : 'replayed'), tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: listKey });
    },
    onError: (error, delivery) => {
      toast({
        title: t(delivery === null ? 'testFailed' : 'replayFailed'),
        description: describeFailure(error),
        tone: 'danger',
      });
    },
  });
  const deliveries = log.data?.pages.flatMap(({ data }) => data) ?? [];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{t('logOf', { name: webhook.name })}</DialogTitle>
          <DialogDescription>{t('logDescription', { count: WEBHOOK_LOG_DAYS })}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={filterId}>{t('filter')}</Label>
            <Select
              value={status}
              onValueChange={(value) => {
                setStatus(WEBHOOK_DELIVERY_STATUSES.find((one) => one === value) ?? 'all');
              }}
            >
              <SelectTrigger id={filterId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('all')}</SelectItem>
                {WEBHOOK_DELIVERY_STATUSES.map((one) => (
                  <SelectItem key={one} value={one}>
                    {t(`status.${one}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {webhook.enabled ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={send.isPending}
              onClick={() => {
                send.mutate(null);
              }}
            >
              {t('test')}
            </Button>
          ) : null}
        </div>
        {log.isError ? (
          <ListFailed error={log.error} retry={() => void log.refetch()} />
        ) : log.isPending ? (
          <LoadingState label={t('loadingLog')}>
            <Skeleton className="h-32 w-full" />
          </LoadingState>
        ) : deliveries.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('emptyLog')}</p>
        ) : (
          <div className="flex max-h-96 flex-col gap-3 overflow-y-auto">
            <ul aria-label={t('log')} className="flex flex-col divide-y divide-border">
              {deliveries.map((delivery) => (
                <DeliveryRow
                  key={delivery.id}
                  api={api}
                  store={store}
                  webhook={webhook}
                  delivery={delivery}
                  sending={send.isPending}
                  onReplay={() => {
                    send.mutate(delivery);
                  }}
                />
              ))}
            </ul>
            {log.hasNextPage ? (
              <Button
                size="sm"
                variant="secondary"
                className="self-start"
                disabled={log.isFetchingNextPage}
                onClick={() => void log.fetchNextPage()}
              >
                {t('more')}
              </Button>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DeliveryRow({
  api,
  store,
  webhook,
  delivery,
  sending,
  onReplay,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly webhook: Webhook;
  readonly delivery: WebhookDelivery;
  readonly sending: boolean;
  readonly onReplay: () => void;
}): JSX.Element {
  const t = useTranslations('admin.webhooks');
  const format = useFormattersOf(api, store.id);
  const nameOf = useTopicName();
  const contentId = useId();
  const [open, setOpen] = useState(false);
  const { attempts, createdAt, durationMs, failure, nextAttemptAt, responseStatus } = delivery;
  const when = (value: string) => format.dateTime(new Date(value), 'short');
  const named = { topic: nameOf(delivery.topic), when: when(createdAt) };
  const facts = [
    ...(responseStatus === null
      ? failure === null || failure === 'status'
        ? []
        : [t(`failure.${failure}`)]
      : [
          t('answer', {
            status: String(responseStatus),
            duration: format.number(durationMs ?? 0),
          }),
        ]),
    ...(attempts > 1 ? [t('attempts', { count: attempts })] : []),
    ...(nextAttemptAt === null || attempts === 0
      ? []
      : [t('nextAttempt', { when: when(nextAttemptAt) })]),
  ];
  return (
    <li className="flex flex-col gap-2 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{named.topic}</span>
        <Badge tone={TONES[delivery.status]}>{t(`status.${delivery.status}`)}</Badge>
        <span className="text-fg-muted">{named.when}</span>
      </div>
      {facts.length === 0 ? null : <p className="text-fg-muted">{facts.join(' · ')}</p>}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={open}
          aria-controls={contentId}
          aria-label={t('showNamed', named)}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {t('show')}
        </Button>
        {webhook.enabled ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={sending}
            aria-label={t('replayNamed', named)}
            onClick={onReplay}
          >
            {t('replay')}
          </Button>
        ) : null}
      </div>
      <div id={contentId}>
        {open ? <DeliveryContent api={api} store={store} delivery={delivery} of={webhook} /> : null}
      </div>
    </li>
  );
}

function DeliveryContent({
  api,
  store,
  delivery,
  of,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly delivery: WebhookDelivery;
  readonly of: Webhook;
}): JSX.Element {
  const t = useTranslations('admin.webhooks');
  const detail = useQuery(webhookDeliveryQuery(api, store.id, of.id, delivery.id));
  if (detail.isError) {
    return <ListFailed error={detail.error} retry={() => void detail.refetch()} />;
  }
  if (detail.data === undefined) return <Skeleton className="h-24 w-full" />;
  return (
    <pre
      dir="ltr"
      // It scrolls, so the keyboard has to reach it.
      tabIndex={0}
      role="region"
      aria-label={t('content')}
      className="max-h-64 overflow-auto rounded-md bg-surface-muted p-3 font-mono text-xs"
    >
      {indented(detail.data.payload)}
    </pre>
  );
}

/** The body for reading; the log's own text when it is no JSON. */
function indented(payload: string): string {
  try {
    return JSON.stringify(JSON.parse(payload), null, 2);
  } catch {
    return payload;
  }
}
