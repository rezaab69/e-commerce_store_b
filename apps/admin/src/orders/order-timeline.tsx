// The timeline of an order (ORD-002, ORD-005): everything that happened to it, the newest first,
// with who did it, and the box in which staff leave notes for each other.
import { ORDER_COMMENT_MAX_LENGTH } from '@sb/contracts';
import { Banner, Button, Form, LoadingState, Skeleton, TextareaField, useToast } from '@sb/ui';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { type JSX, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { useFormatter, useTranslations } from 'use-intl';

import type { AdminApi, MeStore, OrderEvent } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { messageKeyOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';
import { moneyText } from './order-text.ts';

const PAGE_SIZE = 20;

export function OrderTimeline({
  api,
  store,
  orderId,
  version,
  editable,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly orderId: string;
  /** Of the order: a new one has something new to tell. */
  readonly version: number;
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.orders.timeline');
  const formatters = useStoreFormatters();
  const describe = useDescribeEvent();
  const params = { storeId: store.id, orderId };
  const events = useInfiniteQuery({
    queryKey: ['stores', store.id, 'orders', orderId, 'events', version],
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) =>
      api.listOrderEvents(
        {
          params,
          query: { limit: PAGE_SIZE, ...(pageParam === null ? {} : { cursor: pageParam }) },
        },
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: ({ page }) => page.nextCursor,
  });
  const entries = events.data?.pages.flatMap(({ data }) => data) ?? [];
  return (
    <Section title={t('title')}>
      {editable ? <CommentBox api={api} params={params} /> : null}
      {events.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : events.isError ? (
        <Banner
          tone="danger"
          title={t('failed')}
          action={
            <Button variant="secondary" onClick={() => void events.refetch()}>
              {t('retry')}
            </Button>
          }
        />
      ) : (
        <ol aria-label={t('title')} className="flex flex-col gap-4">
          {entries.map((event) => (
            <li
              key={event.id}
              className="flex flex-col gap-1 border-s-2 border-border ps-3 text-sm"
            >
              <span className="font-medium">{describe(event)}</span>
              {event.message === null ? null : (
                <p className="break-words whitespace-pre-wrap">{event.message}</p>
              )}
              <span className="text-fg-muted">
                <time dateTime={event.createdAt}>
                  {formatters.dateTime(new Date(event.createdAt))}
                </time>
                {event.actor.name === null ? null : ` · ${event.actor.name}`}
              </span>
            </li>
          ))}
        </ol>
      )}
      {events.hasNextPage ? (
        <div>
          <Button
            variant="secondary"
            disabled={events.isFetchingNextPage}
            onClick={() => void events.fetchNextPage()}
          >
            {t('older')}
          </Button>
        </div>
      ) : null}
    </Section>
  );
}

function useDescribeEvent(): (event: OrderEvent) => string {
  const t = useTranslations('admin.orders.timeline');
  const tPage = useTranslations('admin.orders.page');
  const format = useFormatter();
  const formatters = useStoreFormatters();
  return useCallback(
    ({ type, data }: OrderEvent) => {
      switch (type) {
        case 'cancelled': {
          const reason =
            data.reason === undefined ? '' : tPage(`reasons.${messageKeyOf(data.reason)}`);
          return t(data.restocked === true ? 'cancelledRestocked' : 'cancelled', { reason });
        }
        case 'oversold':
          return t('oversold', { count: data.variantIds?.length ?? 0 });
        case 'tags_changed':
          return [
            ...(data.added?.length ? [t('tagsAdded', { tags: format.list(data.added) })] : []),
            ...(data.removed?.length
              ? [t('tagsRemoved', { tags: format.list(data.removed) })]
              : []),
          ].join(' ');
        case 'fulfilled':
          return t('fulfilled', { count: data.units ?? 0 });
        case 'refunded':
        case 'refund_failed': {
          const amount = data.amount === undefined ? '' : moneyText(formatters, data.amount);
          if (type === 'refund_failed') return t('refundFailed', { amount });
          return t(data.refundMethod === 'manual' ? 'refundedByHand' : 'refunded', { amount });
        }
        case 'tracking_changed':
          return t('trackingChanged');
        case 'placed':
        case 'paid':
        case 'archived':
        case 'unarchived':
        case 'comment':
          return t(type);
      }
    },
    [t, tPage, format, formatters],
  );
}

function CommentBox({
  api,
  params,
}: {
  readonly api: AdminApi;
  readonly params: { readonly storeId: string; readonly orderId: string };
}): JSX.Element {
  const t = useTranslations('admin.orders.timeline');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeError = useDescribeError('admin.orders.timeline.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm({ defaultValues: { message: '' } });
  const add = useMutation({
    mutationFn: (message: string) => api.createOrderComment({ params, body: { message } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      form.reset();
      await queryClient.invalidateQueries({
        queryKey: ['stores', params.storeId, 'orders', params.orderId, 'events'],
      });
    },
    onError: (error) => {
      toast({ title: t('commentFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <Form
      form={form}
      describeError={describeError}
      onSubmit={(event) =>
        void form.handleSubmit(({ message }) => {
          const text = message.trim();
          if (text === '') form.setError('message', { type: 'required' }, { shouldFocus: true });
          else add.mutate(text);
        })(event)
      }
    >
      <TextareaField
        name="message"
        label={t('commentLabel')}
        description={t('commentHelp')}
        rows={2}
        maxLength={ORDER_COMMENT_MAX_LENGTH}
      />
      <div>
        <Button type="submit" variant="secondary" disabled={add.isPending}>
          {t('addComment')}
        </Button>
      </div>
    </Form>
  );
}
