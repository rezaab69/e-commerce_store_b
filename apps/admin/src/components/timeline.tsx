// A timeline (ORD-005, CUS-004): what happened to an order or a customer, the newest first, with who
// did it, and the box in which staff leave notes for each other.
import { Banner, Button, Form, LoadingState, Skeleton, TextareaField, useToast } from '@sb/ui';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import type { JSX, ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import { Section } from '../catalog/section.tsx';
import { useDescribeError, useDescribeFailure } from '../errors.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';

interface TimelineEvent {
  readonly id: string;
  readonly message: string | null;
  readonly actor: { readonly name: string | null };
  readonly createdAt: string;
}

export interface TimelineProps<E extends TimelineEvent> {
  /** `admin.orders.timeline` or `admin.customers.timeline`, which have the same words. */
  readonly texts: 'admin.orders.timeline' | 'admin.customers.timeline';
  readonly queryKey: readonly unknown[];
  readonly load: (
    cursor: string | null,
    signal: AbortSignal,
  ) => Promise<{
    readonly data: readonly E[];
    readonly page: { readonly nextCursor: string | null };
  }>;
  readonly describe: (event: E) => ReactNode;
  /** Adds a note; none for who may only read. */
  readonly comment: ((message: string) => Promise<unknown>) | null;
  readonly commentMaxLength: number;
}

export function Timeline<E extends TimelineEvent>({
  texts,
  queryKey,
  load,
  describe,
  comment,
  commentMaxLength,
}: TimelineProps<E>): JSX.Element {
  const t = useTranslations(texts);
  const formatters = useStoreFormatters();
  const events = useInfiniteQuery({
    queryKey,
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) => load(pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: ({ page }) => page.nextCursor,
  });
  const entries = events.data?.pages.flatMap(({ data }) => data) ?? [];
  return (
    <Section title={t('title')}>
      {comment === null ? null : (
        <CommentBox
          texts={texts}
          queryKey={queryKey}
          comment={comment}
          maxLength={commentMaxLength}
        />
      )}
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
      ) : entries.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('empty')}</p>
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

function CommentBox({
  texts,
  queryKey,
  comment,
  maxLength,
}: {
  readonly texts: TimelineProps<TimelineEvent>['texts'];
  readonly queryKey: readonly unknown[];
  readonly comment: (message: string) => Promise<unknown>;
  readonly maxLength: number;
}): JSX.Element {
  const t = useTranslations(texts);
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeError = useDescribeError(`${texts}.errors`);
  const describeFailure = useDescribeFailure();
  const form = useForm({ defaultValues: { message: '' } });
  const add = useMutation({
    mutationFn: comment,
    meta: { failures: 'local' },
    onSuccess: async () => {
      form.reset();
      await queryClient.invalidateQueries({ queryKey });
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
        maxLength={maxLength}
      />
      <div>
        <Button type="submit" variant="secondary" disabled={add.isPending}>
          {t('addComment')}
        </Button>
      </div>
    </Form>
  );
}
