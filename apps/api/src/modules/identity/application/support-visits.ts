// Visits of platform staff to a store's admin (PLT-002; security §13). A visit begins in the console
// with a reason and a single-use code of one minute; the admin exchanges the code for a session that
// opens that store alone and ends with the visit, at most an hour later. The merchant reads in the
// store's audit log that somebody of the platform was there, why, and whether they could change
// anything: that entry and the session are made in one transaction, so there is no silent visit.
import { SUPPORT_ACCESS_MAX_MINUTES } from '@sb/contracts';
import {
  type AppError,
  appError,
  invariant,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import { newSessionTimes } from '../domain/sessions.ts';
import { admitAttempt } from './outcomes.ts';
import type { IdentityDependencies, SupportVisit } from './ports.ts';
import type { SignInRequest } from './session-start.ts';

const MINUTE_MS = 60_000;

/** Long enough to open a browser tab. */
const CODE_LIFETIME_MS = MINUTE_MS;

const NOT_A_VISIT = appError(
  'unauthenticated',
  'This visit has ended or was opened already. Begin another one in the console.',
);

export interface NewVisit {
  readonly staffUserId: Uuid;
  readonly storeId: Uuid;
  readonly reason: string;
  readonly minutes: number;
  readonly elevated: boolean;
}

export class SupportVisits {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  /** The code goes to the browser of the staff member, and nowhere else; only its hash is kept. */
  async begin({
    minutes,
    ...visit
  }: NewVisit): Promise<{ readonly visit: SupportVisit; readonly code: string }> {
    invariant(
      minutes > 0 && minutes <= SUPPORT_ACCESS_MAX_MINUTES,
      'A visit lasts an hour at most',
    );
    const { clock, ids, tokens, store } = this.#deps;
    const now = clock.now();
    const secret = tokens.create();
    const begun: SupportVisit = {
      ...visit,
      id: ids.next(),
      createdAt: now,
      expiresAt: new Date(now.getTime() + minutes * MINUTE_MS),
      codeExpiresAt: new Date(now.getTime() + CODE_LIFETIME_MS),
      codeUsedAt: null,
      endedAt: null,
    };
    await store.transaction(({ visits }) => visits.insert({ ...begun, codeHash: secret.hash }));
    return { visit: begun, code: secret.token };
  }

  /** The admin's side: a session for the code. Whatever session the browser had there ends. */
  async enter({
    code,
    ...request
  }: SignInRequest & { readonly code: string }): Promise<
    Result<{ readonly visit: SupportVisit; readonly token: string }, AppError>
  > {
    const { clock, ids, tokens, limiter, merchantLog } = this.#deps;
    const admitted = await admitAttempt(limiter, [
      { action: 'support_visit', scope: 'ip', value: request.ip },
    ]);
    if (!admitted.ok) return admitted;
    const codeHash = tokens.hash(code);
    const visit = await this.#deps.store.transaction(({ visits }) => visits.findByCode(codeHash));
    const now = clock.now();
    if (visit?.endedAt !== null || now >= visit.codeExpiresAt) {
      return { ok: false, error: NOT_A_VISIT };
    }
    const session = tokens.create();
    const entered = await merchantLog.inStore(visit.storeId, () =>
      this.#deps.store.transaction(async ({ visits, sessions }) => {
        if (!(await visits.useCode(visit.id, now))) return false;
        if (request.presentedToken !== undefined) {
          const presented = await sessions.findByTokenHash(tokens.hash(request.presentedToken));
          if (presented !== null) await sessions.revoke(presented.userId, presented.id, now);
        }
        await sessions.insert({
          ...newSessionTimes(now),
          id: ids.next(),
          userId: visit.staffUserId,
          tokenHash: session.hash,
          ip: request.ip,
          userAgent: request.userAgent,
          expiresAt: visit.expiresAt,
          revokedAt: null,
          // A visit never passes for a recent proof of who one is: that is the merchant's to give.
          authenticatedAt: null,
          mfaAt: null,
          pendingUntil: null,
          support: { visitId: visit.id, storeId: visit.storeId, elevated: visit.elevated },
        });
        await merchantLog.record({
          action: 'support_access.started',
          staffUserId: visit.staffUserId,
          visitId: visit.id,
          summary: {
            purpose: visit.reason,
            elevated: visit.elevated,
            until: visit.expiresAt.toISOString(),
          },
          occurredAt: now,
        });
        return true;
      }),
    );
    if (!entered) return { ok: false, error: NOT_A_VISIT };
    return ok({ visit, token: session.token });
  }

  /** Ends the visit and its session. With `staffUserId`, only that person's own. */
  async end(visitId: Uuid, staffUserId: Uuid | null): Promise<Result<SupportVisit, AppError>> {
    const { clock, merchantLog, store } = this.#deps;
    const visit = await store.transaction(({ visits }) => visits.find(visitId));
    if (visit === null || (staffUserId !== null && visit.staffUserId !== staffUserId)) {
      return { ok: false, error: notFoundError('Visit') };
    }
    const now = clock.now();
    if (visit.endedAt !== null || now >= visit.expiresAt) return ok(visit);
    await merchantLog.inStore(visit.storeId, () =>
      store.transaction(async ({ visits, sessions }) => {
        if (!(await visits.end(visit.id, now))) return;
        await sessions.revokeVisit(visit.id, now);
        // A visit whose code was never used never took place.
        if (visit.codeUsedAt === null) return;
        await merchantLog.record({
          action: 'support_access.ended',
          staffUserId: visit.staffUserId,
          visitId: visit.id,
          summary: {},
          occurredAt: now,
        });
      }),
    );
    return ok({ ...visit, endedAt: now });
  }
}
