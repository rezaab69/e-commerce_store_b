// Where a page of orders, or of a timeline, starts: after a moment and an identifier.
import type { Uuid } from '@sb/core';
import { z } from 'zod';

import type { TimePosition } from '../application/ports.ts';

export const ORDER_POSITION = z.tuple([z.coerce.date(), z.uuid()]);

/** The sort of a shopper's own orders. */
export const ORDER_SORT = 'placedAt:desc';

export function positionOf(cursor: z.output<typeof ORDER_POSITION> | null): TimePosition | null {
  // Verified boundary: the cursor's schema checked that the identifier is a UUID.
  return cursor === null ? null : { at: cursor[0], id: cursor[1] as Uuid };
}
