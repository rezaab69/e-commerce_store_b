// How a sign-in becomes a session (security §5.1), whichever way the person proved who they are: a
// new token replaces whatever the request carried, the browser is recognized or remembered, and the
// sign-in enters the account's history. With a second factor the first step gives a session that
// opens nothing and waits ten minutes for the code.
import type { Uuid } from '@sb/core';

import { MFA_PENDING_MS } from '../domain/second-factor.ts';
import { DEVICE_MEMORY_MS, newSessionTimes } from '../domain/sessions.ts';
import type {
  IdentityDependencies,
  IdentityRepositories,
  SignInMethod,
  StoredSession,
  User,
} from './ports.ts';

/** What the request of a sign-in says about the browser. */
export interface SignInRequest {
  readonly ip: string;
  readonly userAgent: string | null;
  /** The session token the request carried, which sign-in replaces. */
  readonly presentedToken?: string | undefined;
  /** The token by which the browser is known. */
  readonly deviceToken?: string | undefined;
}

/** A token for a cookie, and nowhere else. */
interface CookieToken {
  readonly token: string;
  readonly expiresAt: Date;
}

export interface SignedIn {
  readonly user: User;
  readonly session: CookieToken & { readonly id: Uuid };
  /** The browser's cookie, set again at every sign-in; null while the code is awaited. */
  readonly device: CookieToken | null;
  /** The session waits for the second factor. */
  readonly awaitsCode: boolean;
}

interface Proof {
  readonly method: SignInMethod;
  /** Whether the second factor was given now. */
  readonly secondFactor: boolean;
  /** Further changes of the same transaction. */
  readonly alongside?: (repositories: IdentityRepositories, now: Date) => Promise<void>;
}

export async function startSession(
  deps: IdentityDependencies,
  user: User,
  request: SignInRequest,
  proof: Proof,
): Promise<SignedIn> {
  const { clock, ids, tokens, store, emailRequests } = deps;
  const now = clock.now();
  const secret = tokens.create();
  const awaitsCode = user.hasSecondFactor && !proof.secondFactor;
  const times = newSessionTimes(now);
  const pendingUntil = awaitsCode ? new Date(now.getTime() + MFA_PENDING_MS) : null;
  const session: StoredSession = {
    id: ids.next(),
    userId: user.id,
    ip: request.ip,
    userAgent: request.userAgent,
    ...times,
    expiresAt: pendingUntil ?? times.expiresAt,
    revokedAt: null,
    authenticatedAt: now,
    mfaAt: proof.secondFactor ? now : null,
    pendingUntil,
    support: null,
  };
  const signInId = ids.next();
  const device = awaitsCode
    ? null
    : {
        token: request.deviceToken ?? tokens.create().token,
        expiresAt: new Date(now.getTime() + DEVICE_MEMORY_MS),
      };
  const isNewDevice = await store.transaction(async (repositories) => {
    const { sessions, users, audit, signIns } = repositories;
    // A new session at sign-in: whatever session the request carried ends (threat T3).
    if (request.presentedToken !== undefined) {
      const presented = await sessions.findByTokenHash(tokens.hash(request.presentedToken));
      if (presented !== null) await sessions.revoke(presented.userId, presented.id, now);
    }
    await sessions.insert({ ...session, tokenHash: secret.hash });
    await proof.alongside?.(repositories, now);
    if (device === null) return false;
    await users.recordSignIn(user.id, now);
    await signIns.record({
      id: signInId,
      userId: user.id,
      outcome: 'succeeded',
      method: proof.method,
      ip: request.ip,
      userAgent: request.userAgent,
      occurredAt: now,
    });
    await audit.record({
      action: 'user.signed_in',
      actorId: user.id,
      resourceType: 'session',
      resourceId: session.id,
      summary: { method: proof.method },
      occurredAt: now,
    });
    return isFirstVisit(deps, repositories, user.id, tokens.hash(device.token), now);
  });
  if (isNewDevice) await emailRequests.request('new_device', user.id, signInId);
  return {
    user,
    session: { id: session.id, token: secret.token, expiresAt: session.expiresAt },
    device,
    awaitsCode,
  };
}

/** Remembers the browser; true when the account is known from others, and not from this one. */
async function isFirstVisit(
  { ids }: IdentityDependencies,
  { devices }: IdentityRepositories,
  userId: Uuid,
  tokenHash: string,
  now: Date,
): Promise<boolean> {
  if (await devices.touch(userId, tokenHash, now)) return false;
  const others = await devices.count(userId);
  await devices.remember({ id: ids.next(), userId, tokenHash, now });
  return others > 0;
}
