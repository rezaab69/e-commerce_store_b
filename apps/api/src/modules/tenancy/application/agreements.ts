// Accepting the platform's legal documents (DAT-003; P7.6.4): a record for each text, version and
// person that can only be added, with the time and from where, and an entry in the audit log.
import { type AppError, appError, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import { type AgreementKey, refusalOf } from './pending-agreements.ts';
import { LIST_LIMIT } from './organizations.ts';
import type { TenancyDependencies } from './ports.ts';

export class AcceptAgreements {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  execute(
    userId: Uuid,
    asked: readonly AgreementKey[],
    from: { readonly ip: string; readonly userAgent: string | null },
  ): Promise<Result<void, AppError>> {
    const { clock, ids, store } = this.#deps;
    const now = clock.now();
    return store.transaction(async ({ agreements, audit, organizations }) => {
      const owned = (await organizations.listForUser(userId, LIST_LIMIT))
        .filter(({ role }) => role === 'owner')
        .map(({ id }) => id);
      const refusals = asked.map((key) => refusalOf(key, owned));
      if (refusals.includes('not_theirs')) {
        return { ok: false, error: notFoundError('Organization') };
      }
      if (refusals.includes('outdated')) {
        const message = 'There is a newer version of the document. Load it and accept that one.';
        return { ok: false, error: appError('conflict', message) };
      }
      for (const key of asked) {
        const isNew = await agreements.accept({ ...key, id: ids.next(), userId, ...from, now });
        if (!isNew) continue;
        await audit.record({
          action: 'agreement.accepted',
          userId,
          organizationId: key.organizationId,
          storeId: null,
          resourceId: key.organizationId ?? userId,
          summary: { document: key.document, version: key.version },
          occurredAt: now,
        });
      }
      return ok(undefined);
    });
  }
}
