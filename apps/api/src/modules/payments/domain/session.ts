// The states of a payment session and what each move leaves in the ledger (commerce flows §5.2).
// Moves are monotonic: what a provider reports late, twice or out of order never takes a session
// back, because nothing leads back.

export const SESSION_STATUSES = [
  'pending',
  'requires_action',
  'authorized',
  'captured',
  'failed',
  'canceled',
  'expired',
] as const;

export type SessionStatus = (typeof SESSION_STATUSES)[number];

const MOVES: Readonly<Record<SessionStatus, readonly SessionStatus[]>> = Object.freeze({
  pending: ['requires_action', 'authorized', 'captured', 'failed', 'canceled', 'expired'],
  requires_action: ['authorized', 'captured', 'failed', 'canceled', 'expired'],
  // The provider holds the money until it is captured, voided or given back by itself.
  authorized: ['captured', 'failed', 'canceled', 'expired'],
  captured: [],
  failed: [],
  canceled: [],
  expired: [],
});

export function canMove(from: SessionStatus, to: SessionStatus): boolean {
  return MOVES[from].includes(to);
}

/** Whether the shopper may still pay. */
export function isOpen(status: SessionStatus): boolean {
  return status === 'pending' || status === 'requires_action';
}

/** Whether it ended without the money being taken. */
export function isEnded(status: SessionStatus): boolean {
  return status === 'failed' || status === 'canceled' || status === 'expired';
}

type TransactionKind = 'authorization' | 'capture' | 'sale' | 'refund' | 'void';

export interface LedgerEntry {
  readonly kind: TransactionKind;
  readonly status: 'success' | 'failure';
}

/** Whether the money of a payment without an order went back, by the platform or by hand. */
export function isReturned(
  entries: readonly { readonly kind: TransactionKind; readonly status: string }[],
): boolean {
  return entries.some(
    ({ kind, status }) => (kind === 'void' || kind === 'refund') && status === 'success',
  );
}

/** The transaction a move records; `null` when no money was held, moved or refused. */
export function ledgerEntryOf(from: SessionStatus, to: SessionStatus): LedgerEntry | null {
  const held = from === 'authorized';
  switch (to) {
    case 'authorized':
      return { kind: 'authorization', status: 'success' };
    case 'captured':
      return { kind: held ? 'capture' : 'sale', status: 'success' };
    case 'failed':
      return { kind: held ? 'capture' : 'authorization', status: 'failure' };
    case 'canceled':
    case 'expired':
      return held ? { kind: 'void', status: 'success' } : null;
    case 'pending':
    case 'requires_action':
      return null;
  }
}

const MINUTE = 60_000;

/** How long after the last answer a provider is asked again about an open payment. */
export function nextCheckAfter(
  { createdAt, expiresAt }: { readonly createdAt: Date; readonly expiresAt: Date },
  now: Date,
): number {
  const age = now.getTime() - createdAt.getTime();
  const wait = age < 5 * MINUTE ? MINUTE : 5 * MINUTE;
  // The last check comes just after the end, which it settles.
  const untilEnd = expiresAt.getTime() - now.getTime() + 1_000;
  return Math.max(1_000, Math.min(wait, untilEnd));
}
