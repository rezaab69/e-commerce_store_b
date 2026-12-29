// The way back into an account whose owner lost the authenticator app and the recovery codes
// (P7.5.1; runbook: docs/operations/platform-cli.md): an operator who has checked who they are takes
// the second factor off. Every session ends and the owner is told by email, so a reset that somebody
// talked support into does not go unnoticed; the password is still needed. Free of decorated classes:
// the CLI runs under Node's type stripping.
import {
  type AppError,
  appError,
  type Clock,
  err,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';
import { mfaRecoveryCodes, passkeys, type RuntimeDatabase, sessions, userMfa, users } from '@sb/db';
import { and, eq, isNull } from 'drizzle-orm';

import { accountEmailJob } from '../modules/identity/infrastructure/account-email-queue.ts';
import { recordPlatformAudit } from '../runtime/audit/audit-log.ts';
import { type Operator, operatorActor, operatorNote } from '../runtime/audit/operator.ts';
import { asControlTransaction } from '../runtime/database/control-transaction.ts';
import { enqueueJob, type JobQueue } from '../runtime/queue/job.ts';

export interface SecondFactorResetRequest {
  readonly account: { readonly email: string } | { readonly userId: Uuid };
  /** How the operator made sure of the person; kept in the audit log. */
  readonly reason: string;
  readonly operator: Operator;
}

export class SecondFactorReset {
  readonly #db: RuntimeDatabase;
  readonly #emails: JobQueue;
  readonly #clock: Clock;

  constructor(db: RuntimeDatabase, emails: JobQueue, clock: Clock) {
    this.#db = db;
    this.#emails = emails;
    this.#clock = clock;
  }

  async reset({
    account,
    reason,
    operator,
  }: SecondFactorResetRequest): Promise<Result<null, AppError>> {
    const now = this.#clock.now();
    const done = await this.#db.transaction(async (tx): Promise<Result<Uuid, AppError>> => {
      const [user] = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          'userId' in account
            ? eq(users.id, account.userId)
            : eq(users.email, account.email.trim()),
        );
      if (user === undefined) return err(notFoundError('Account'));
      const removed = await tx
        .delete(userMfa)
        .where(eq(userMfa.userId, user.id))
        .returning({ confirmedAt: userMfa.confirmedAt });
      // The passkeys go as well: they may be on the phone that was lost, and open it without a code.
      const keys = await tx
        .delete(passkeys)
        .where(eq(passkeys.userId, user.id))
        .returning({ id: passkeys.id });
      const hadApp = removed[0] !== undefined && removed[0].confirmedAt !== null;
      if (!hadApp && keys.length === 0) {
        return err(appError('conflict', 'This account has no second factor.'));
      }
      await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, user.id));
      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt)));
      await recordPlatformAudit(asControlTransaction(tx), {
        action: 'user.mfa_reset',
        actor: operatorActor(operator),
        organizationId: null,
        storeId: null,
        resourceType: 'user',
        resourceId: user.id as Uuid,
        summary: { reason, ...operatorNote(operator) },
        occurredAt: now,
      });
      return ok(user.id as Uuid);
    });
    if (!done.ok) return done;
    await enqueueJob(this.#emails, accountEmailJob, { kind: 'mfa_disabled', userId: done.value });
    return ok(null);
  }
}
