import { REVIEW_STATUSES, SEARCH_MAX_LENGTH } from '@sb/contracts';
import {
  Badge,
  type BadgeTone,
  Button,
  ConfirmDialog,
  EmptyState,
  LoadingState,
  PageHeader,
  Pagination,
  Skeleton,
  useToast,
} from '@sb/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { StarIcon } from 'lucide-react';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import type { Review } from '../../../../api.ts';
import { useDescribeFailure } from '../../../../errors.ts';
import { ChoiceFilter, SearchBox } from '../../../../lists/filters.tsx';
import { ListFailed } from '../../../../lists/list-failed.tsx';
import { cursorSearchFields, firstPage, nextPage, previousPage } from '../../../../lists/pages.ts';
import { can } from '../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from './route.tsx';

const RATINGS = [5, 4, 3, 2, 1] as const;

/** Products → Reviews (CAT-011; P6.8.2): what shoppers wrote, and what of it others see. */
export const Route = createFileRoute('/_app/stores/$storeId/reviews')({
  validateSearch: z.object({
    q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined),
    status: z.enum(REVIEW_STATUSES).optional().catch(undefined),
    rating: z.literal(RATINGS).optional().catch(undefined),
    ...cursorSearchFields,
  }),
  component: ReviewsPage,
});

const PAGE_SIZE = 25;
const TONES = {
  pending: 'warning',
  published: 'success',
  rejected: 'neutral',
} as const satisfies Record<Review['status'], BadgeTone>;

function ReviewsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="products:read">
      <Reviews />
    </RequirePermission>
  );
}

function Reviews(): JSX.Element {
  const t = useTranslations('admin.reviews');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { q, status, rating, cursor } = search;
  const query = {
    limit: PAGE_SIZE,
    ...(q === undefined ? {} : { q }),
    ...(status === undefined ? {} : { status }),
    ...(rating === undefined ? {} : { rating }),
    ...(cursor === undefined ? {} : { cursor }),
  };
  const reviews = useQuery({
    queryKey: ['stores', store.id, 'reviews', query] as const,
    queryFn: ({ signal }) => api.listReviews({ params: { storeId: store.id }, query }, { signal }),
    placeholderData: keepPreviousData,
  });
  const isNarrowed = q !== undefined || status !== undefined || rating !== undefined;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          can(store, 'settings:read') ? (
            <Button asChild variant="secondary">
              <Link to="/stores/$storeId/settings/reviews" params={{ storeId: store.id }}>
                {t('settings')}
              </Link>
            </Button>
          ) : undefined
        }
      />
      <search className="flex flex-wrap items-center gap-2">
        <SearchBox
          label={t('search')}
          value={q ?? ''}
          onSearch={(text) => {
            void navigate({
              search: (current) => firstPage({ ...current, q: text === '' ? undefined : text }),
            });
          }}
        />
        <ChoiceFilter
          label={t('status')}
          value={status}
          anyLabel={t('anyStatus')}
          options={REVIEW_STATUSES.map((value) => ({ value, label: t(`statuses.${value}`) }))}
          onChange={(next) => {
            void navigate({ search: (current) => firstPage({ ...current, status: next }) });
          }}
        />
        <ChoiceFilter
          label={t('rating')}
          value={rating === undefined ? undefined : String(rating)}
          anyLabel={t('anyRating')}
          options={RATINGS.map((value) => ({
            value: String(value),
            label: t('stars', { rating: value }),
          }))}
          onChange={(next) => {
            const chosen = RATINGS.find((value) => String(value) === next);
            void navigate({ search: (current) => firstPage({ ...current, rating: chosen }) });
          }}
        />
      </search>
      {reviews.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </LoadingState>
      ) : reviews.isError ? (
        <ListFailed error={reviews.error} retry={() => void reviews.refetch()} />
      ) : reviews.data.data.length === 0 ? (
        <EmptyState
          icon={<StarIcon aria-hidden />}
          title={t(isNarrowed ? 'noMatchTitle' : 'emptyTitle')}
          description={t(isNarrowed ? 'noMatchDescription' : 'emptyDescription')}
        />
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {reviews.data.data.map((review) => (
              <ReviewCard key={review.id} review={review} />
            ))}
          </ul>
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={cursor !== undefined}
            hasNext={reviews.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const next = reviews.data.page.nextCursor;
              if (next === null) return;
              void navigate({ search: (current) => nextPage(current, next) });
            }}
          />
        </>
      )}
    </div>
  );
}

function ReviewCard({ review }: { readonly review: Review }): JSX.Element {
  const t = useTranslations('admin.reviews');
  const tDialog = useTranslations('ui.dialog');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const formatters = useStoreFormatters();
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const [asking, setAsking] = useState(false);
  const { id, status, rating, title, body, authorName, suspicions, product, order } = review;
  const params = { storeId: store.id, reviewId: id };
  const act = useMutation({
    mutationFn: async (action: 'published' | 'rejected' | 'delete') => {
      if (action === 'delete') await api.deleteReview({ params });
      else await api.moderateReview({ params, body: { status: action } });
    },
    meta: { failures: 'local' },
    onSuccess: async (_done, action) => {
      setAsking(false);
      toast({ title: t(`done.${action}`), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'reviews'] });
    },
    onError: (error) => {
      setAsking(false);
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const heading = title === '' ? t('untitled', { name: authorName }) : title;
  const headingId = `review-${id}`;
  return (
    <li
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span role="img" aria-label={t('stars', { rating })} className="flex text-fg">
          {RATINGS.toReversed().map((star) => (
            <StarIcon
              key={star}
              aria-hidden
              className={star <= rating ? 'size-4 fill-current' : 'size-4 text-fg-muted'}
            />
          ))}
        </span>
        <h2 id={headingId} className="font-medium break-words">
          {heading}
        </h2>
        <Badge tone={TONES[status]}>{t(`statuses.${status}`)}</Badge>
        {suspicions.map((suspicion) => (
          <Badge key={suspicion} tone="warning">
            {t(`suspicions.${suspicion}`)}
          </Badge>
        ))}
      </div>
      {body === '' ? null : (
        <p dir="auto" className="break-words whitespace-pre-line">
          {body}
        </p>
      )}
      <p className="text-fg-muted">
        {t.rich('about', {
          name: authorName,
          date: formatters.date(new Date(review.createdAt)),
          orderName: order.name,
          title: product.title,
          product: (chunks) => (
            <Link
              to="/stores/$storeId/products/$productId"
              params={{ storeId: store.id, productId: product.id }}
              className="underline"
            >
              {chunks}
            </Link>
          ),
          order: (chunks) => (
            <Link
              to="/stores/$storeId/orders/$orderId"
              params={{ storeId: store.id, orderId: order.id }}
              className="underline"
            >
              {chunks}
            </Link>
          ),
        })}
      </p>
      {can(store, 'products:write') ? (
        <div className="flex flex-wrap gap-2">
          {status === 'published' ? null : (
            <Button
              size="sm"
              disabled={act.isPending}
              aria-label={t('publishNamed', { title: heading })}
              onClick={() => {
                act.mutate('published');
              }}
            >
              {t('publish')}
            </Button>
          )}
          {status === 'rejected' ? null : (
            <Button
              size="sm"
              variant="secondary"
              disabled={act.isPending}
              aria-label={t('rejectNamed', { title: heading })}
              onClick={() => {
                act.mutate('rejected');
              }}
            >
              {t('reject')}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={act.isPending}
            aria-label={t('deleteNamed', { title: heading })}
            onClick={() => {
              setAsking(true);
            }}
          >
            {t('delete')}
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('deleteTitle')}
        description={t('deleteDescription')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        closeLabel={tDialog('close')}
        tone="danger"
        pending={act.isPending}
        onConfirm={() => {
          act.mutate('delete');
        }}
      />
    </li>
  );
}
