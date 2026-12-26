import { keepPreviousData, queryOptions } from '@tanstack/react-query';

import type { AdminApi } from '../api.ts';
import type { DateRange } from '../lists/date-range-search.ts';

// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types -- the query's own type, which names its data
export function overviewQuery(api: AdminApi, storeId: string, range: DateRange) {
  return queryOptions({
    queryKey: ['stores', storeId, 'analytics', 'overview', range] as const,
    queryFn: ({ signal }) =>
      api.getAnalyticsOverview({ params: { storeId }, query: range }, { signal }),
    placeholderData: keepPreviousData,
  });
}
