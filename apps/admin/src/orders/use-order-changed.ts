import { useQueryClient } from '@tanstack/react-query';

import { type AdminApi, type Order, orderQuery } from '../api.ts';
import type { RouterContext } from '../router-context.ts';

export type Ids = RouterContext['ids'];

/** Shows the order as it is now, and lets its timeline, the lists and its customer be read again. */
export function useOrderChanged(api: AdminApi, storeId: string): (order: Order) => Promise<void> {
  const queryClient = useQueryClient();
  return async (order) => {
    queryClient.setQueryData(orderQuery(api, storeId, order.id).queryKey, order);
    await Promise.all(
      [
        ['stores', storeId, 'orders', 'list'],
        ['stores', storeId, 'orders', order.id, 'events'],
        ['stores', storeId, 'customers'],
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
  };
}
