// The customer list's search, in the URL (UX §5 "List page"). Apart from the list itself, so that a
// route can know it without loading the screen (NFR-PERF-05).
import { CUSTOMER_LISTED_STATES, CUSTOMER_TAG_MAX_LENGTH, SEARCH_MAX_LENGTH } from '@sb/contracts';
import { z } from 'zod';

import { cursorSearchFields } from '../lists/pages.ts';

export const CUSTOMER_SORTS = ['-createdAt', 'createdAt', '-updatedAt'] as const;
export const MARKETING_ANSWERS = ['subscribed', 'not_subscribed'] as const;

export const customerSearch = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined),
  state: z.enum(CUSTOMER_LISTED_STATES).optional().catch(undefined),
  marketing: z.enum(MARKETING_ANSWERS).optional().catch(undefined),
  tag: z.string().trim().min(1).max(CUSTOMER_TAG_MAX_LENGTH).optional().catch(undefined),
  segment: z.string().startsWith('seg_').max(40).optional().catch(undefined),
  sort: z.enum(CUSTOMER_SORTS).optional().catch(undefined),
  ...cursorSearchFields,
});

export type CustomerSearch = z.output<typeof customerSearch>;
