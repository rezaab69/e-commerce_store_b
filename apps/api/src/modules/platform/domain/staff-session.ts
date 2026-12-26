// A session of the platform console (security §13): short, whatever its owner does, and over sooner
// when they do nothing. The first step of signing in makes one that opens nothing yet.
const MINUTE_MS = 60_000;

const LIFETIME_MS = 8 * 60 * MINUTE_MS;
const IDLE_MS = 30 * MINUTE_MS;
const PENDING_MS = 10 * MINUTE_MS;

/** The last visit is written down at most this often. */
const TOUCH_MS = MINUTE_MS;

export interface StaffSessionTimes {
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly expiresAt: Date;
  /** Until when the second factor may be given; null once it was. */
  readonly pendingUntil: Date | null;
  readonly endedAt: Date | null;
}

export function pendingSession(now: Date): StaffSessionTimes {
  const until = new Date(now.getTime() + PENDING_MS);
  return { createdAt: now, lastSeenAt: now, expiresAt: until, pendingUntil: until, endedAt: null };
}

export function completeSession(now: Date): StaffSessionTimes {
  return {
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + LIFETIME_MS),
    pendingUntil: null,
    endedAt: null,
  };
}

export function sessionStateOf(session: StaffSessionTimes, now: Date): 'open' | 'pending' | 'over' {
  if (session.endedAt !== null || now >= session.expiresAt) return 'over';
  if (session.pendingUntil !== null) return now < session.pendingUntil ? 'pending' : 'over';
  return now.getTime() - session.lastSeenAt.getTime() < IDLE_MS ? 'open' : 'over';
}

export function isWorthATouch({ lastSeenAt }: StaffSessionTimes, now: Date): boolean {
  return now.getTime() - lastSeenAt.getTime() >= TOUCH_MS;
}
