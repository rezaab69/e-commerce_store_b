// What the endpoint interceptor records of reads in the platform console (security §13): looking at a
// customer's data is an action too. A change writes its own entry, in its own transaction.
import { Inject, Injectable } from '@nestjs/common';
import type { RuntimeDatabase } from '@sb/db';

import { asControlTransaction } from '../database/control-transaction.ts';
import { DATABASE } from '../tokens.ts';
import { type PlatformAuditEntry, recordPlatformAudit } from './audit-log.ts';

@Injectable()
export class PlatformAuditTrail {
  readonly #db: RuntimeDatabase;

  constructor(@Inject(DATABASE) db: RuntimeDatabase) {
    this.#db = db;
  }

  record(entry: PlatformAuditEntry): Promise<void> {
    return this.#db.transaction((tx) => recordPlatformAudit(asControlTransaction(tx), entry));
  }
}
