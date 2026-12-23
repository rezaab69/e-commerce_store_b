import { useMutation, type UseMutationResult, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@sb/ui';
import { useCallback, useRef } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi, Order } from '../api.ts';
import { problemCodeOf, useDescribeFailure } from '../errors.ts';
import { type Ids, useOrderChanged } from './use-order-changed.ts';

/**
 * The idempotency key of a request: the same one while the request is the same, so that sending it
 * again after an answer that was lost neither ships nor refunds twice.
 */
export function useRequestKey(ids: Ids): (body: unknown) => string {
  const lastRef = useRef<{ readonly body: string; readonly key: string } | null>(null);
  return useCallback(
    (body) => {
      const text = JSON.stringify(body);
      if (lastRef.current?.body !== text) lastRef.current = { body: text, key: ids.next() };
      return lastRef.current.key;
    },
    [ids],
  );
}

/**
 * What a dialog of an order asks for. A conflict closes it and shows the order as it is now; of any
 * other failure `onRefused` takes what belongs to its fields, and says whether that was all.
 */
export function useOrderAction<Body>({
  api,
  storeId,
  orderId,
  run,
  done,
  onRefused,
  onClose,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly orderId: string;
  readonly run: (body: Body) => Promise<Order>;
  readonly done: (saved: Order) => string;
  readonly onRefused?: (error: unknown) => boolean;
  readonly onClose: (saved: Order | null) => void;
}): UseMutationResult<Order, Error, Body> {
  const t = useTranslations('admin.orders.page');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const changed = useOrderChanged(api, storeId);
  return useMutation({
    mutationFn: run,
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      toast({ title: done(saved), tone: 'success' });
      onClose(saved);
      await changed(saved);
    },
    onError: (error) => {
      const stale = problemCodeOf(error) === 'conflict';
      if (stale) {
        onClose(null);
        void queryClient.invalidateQueries({ queryKey: ['stores', storeId, 'orders', orderId] });
      } else if (onRefused?.(error) === true) return;
      toast({
        title: t('actionFailed'),
        description: stale ? t('changedMeanwhile') : describeFailure(error),
        tone: 'danger',
      });
    },
  });
}
