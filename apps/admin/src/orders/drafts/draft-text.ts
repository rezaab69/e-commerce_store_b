import type { DraftOrder } from '../../api.ts';

export const DRAFT_TONES = {
  open: 'neutral',
  sent: 'accent',
  completed: 'success',
} as const satisfies Record<DraftOrder['status'], string>;
