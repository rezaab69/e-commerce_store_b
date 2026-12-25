// What becomes of a custom domain after a look at its DNS records and its certificate (P5.7.2, P5.7.4;
// security §4, T13). A domain serves its store only while a TXT record proves that whoever controls
// its DNS wants it so: before that it is `pending`, and once verified the proof is asked for again
// every day. A proof that stays away for three days releases the domain, so that a domain that
// changed hands cannot stay with its former owner's store. A DNS server that does not answer proves
// nothing, neither way.

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** How long the platform looks for the records of a new domain by itself. */
export const PENDING_FOR_MS = 14 * DAY_MS;
/** How long a verified domain may lack what it needs before it stops serving the store. */
export const GRACE_MS = 3 * DAY_MS;

/** What a merchant can put right, in the order it is looked for. */
type DomainProblem =
  | 'dns_unavailable'
  | 'ownership_missing'
  | 'ownership_mismatch'
  | 'taken'
  | 'not_routed'
  | 'certificate';

export interface ConnectionState {
  readonly verification: 'pending' | 'verified' | 'failed';
  readonly certificate: 'pending' | 'active' | 'failed';
  readonly isPrimary: boolean;
  readonly problem: DomainProblem | null;
  /** Since when something has been missing; `null` while nothing is. */
  readonly failingSince: Date | null;
  readonly verifiedAt: Date | null;
  /** When the platform looks again by itself; `null` when it no longer does. */
  readonly nextCheckAt: Date | null;
}

export interface Observation {
  readonly ownership: 'proven' | 'missing' | 'mismatch' | 'unknown';
  /** Whether another store's proof for the same hostname holds. */
  readonly verifiedElsewhere: boolean;
  /** Looked at once ownership is proven, or known from before. */
  readonly edge: {
    /** Whether the hostname leads to the platform; `null` when DNS did not say. */
    readonly routed: boolean | null;
    readonly certificate: 'active' | 'pending' | 'failed';
  } | null;
}

/** The state of a domain a merchant just added, or asks to have looked at again. */
export function toBeChecked(now: Date): ConnectionState {
  return {
    verification: 'pending',
    certificate: 'pending',
    isPrimary: false,
    problem: null,
    failingSince: null,
    verifiedAt: null,
    nextCheckAt: now,
  };
}

/** Often at first, while the merchant is likely to be at it, then less so. */
function nextCheck(failingSince: Date | null, now: Date): Date {
  if (failingSince === null) return new Date(now.getTime() + DAY_MS);
  const lasted = now.getTime() - failingSince.getTime();
  const wait = lasted < HOUR_MS ? MINUTE_MS : lasted < DAY_MS ? 10 * MINUTE_MS : HOUR_MS;
  return new Date(now.getTime() + wait);
}

function failing(state: ConnectionState, problem: DomainProblem, now: Date): ConnectionState {
  const failingSince = state.failingSince ?? now;
  return { ...state, problem, failingSince, nextCheckAt: nextCheck(failingSince, now) };
}

const lastedFor = (state: ConnectionState, now: Date) =>
  state.failingSince === null ? 0 : now.getTime() - state.failingSince.getTime();

/** The state after `seen`; a domain whose `verification` leaves `verified` is released. */
export function afterCheck(state: ConnectionState, seen: Observation, now: Date): ConnectionState {
  if (seen.ownership === 'unknown' && state.verification !== 'verified') {
    return failing(state, 'dns_unavailable', now);
  }
  if (seen.ownership === 'missing' || seen.ownership === 'mismatch') {
    const without = failing(state, `ownership_${seen.ownership}`, now);
    const patience = state.verification === 'verified' ? GRACE_MS : PENDING_FOR_MS;
    if (lastedFor(without, now) < patience) return without;
    return {
      ...without,
      verification: 'failed',
      certificate: 'pending',
      isPrimary: false,
      verifiedAt: null,
      nextCheckAt: null,
    };
  }
  if (state.verification !== 'verified' && seen.verifiedElsewhere) {
    return { ...failing(state, 'taken', now), verification: 'failed', nextCheckAt: null };
  }
  const verified: ConnectionState = {
    ...state,
    verification: 'verified',
    verifiedAt: state.verifiedAt ?? now,
    // What was missing until now was the proof.
    failingSince: state.verification === 'verified' ? state.failingSince : null,
  };
  return afterLookingAtEdge(verified, seen.edge, now);
}

function afterLookingAtEdge(
  state: ConnectionState,
  edge: Observation['edge'],
  now: Date,
): ConnectionState {
  if (typeof edge?.routed !== 'boolean') {
    // Nothing learned: soon again, without a mark against it.
    return { ...state, nextCheckAt: new Date(now.getTime() + 10 * MINUTE_MS) };
  }
  if (!edge.routed || edge.certificate !== 'active') {
    const without = failing(state, edge.routed ? 'certificate' : 'not_routed', now);
    // A primary domain that leads elsewhere takes the store with it: its free address takes over.
    const keeps = lastedFor(without, now) < GRACE_MS;
    return {
      ...without,
      isPrimary: state.isPrimary && keeps,
      certificate: edge.certificate === 'active' ? 'pending' : edge.certificate,
    };
  }
  return {
    ...state,
    certificate: 'active',
    problem: null,
    failingSince: null,
    nextCheckAt: nextCheck(null, now),
  };
}
