// Seals every secret in the database with the newest of `CREDENTIAL_KEYS` (security §8, P7.8.5), so
// that an older key can be taken out of the settings afterwards. Until then both are configured: what
// was sealed with either opens. It may stop and be run again at any moment; a secret that somebody
// changes meanwhile keeps their change, and one that does not open is left as it is and counted.
// Free of decorated classes: the CLI runs under Node's type
// stripping.
import type { Clock } from '@sb/core';
import { platformAuditLogs } from '@sb/db';
import type { SystemDatabase } from '@sb/db/system';
import { type SQL, sql } from 'drizzle-orm';

import { type Operator, operatorActor, operatorNote } from '../runtime/audit/operator.ts';
import type { SealedSecret, SecretBox } from '../runtime/security/key-management.ts';
import {
  appSecretContext,
  authenticatorSecretContext,
  paymentCredentialsContext,
  senderKeyContext,
  webhookSecretContext,
} from '../runtime/security/sealed-contexts.ts';

interface SealedColumn {
  readonly table: string;
  readonly ciphertext: string;
  readonly keyId: string;
  /** What names a row, and with it the context its secret was sealed for. */
  readonly identity: readonly string[];
  readonly contextOf: (first: string, second: string) => string;
}

/** Every place with a sealed secret; a test compares it with the columns of the database. */
export const SEALED_COLUMNS: readonly SealedColumn[] = Object.freeze([
  {
    table: 'tenant.payment_provider_configs',
    ciphertext: 'credentials_encrypted',
    keyId: 'credentials_key_id',
    identity: ['store_id', 'id'],
    contextOf: paymentCredentialsContext,
  },
  {
    table: 'tenant.sender_domains',
    ciphertext: 'private_key_encrypted',
    keyId: 'private_key_id',
    identity: ['store_id', 'id'],
    contextOf: senderKeyContext,
  },
  {
    table: 'tenant.webhooks',
    ciphertext: 'secret_encrypted',
    keyId: 'secret_key_id',
    identity: ['store_id', 'id'],
    contextOf: webhookSecretContext,
  },
  {
    table: 'tenant.webhooks',
    ciphertext: 'previous_secret_encrypted',
    keyId: 'previous_secret_key_id',
    identity: ['store_id', 'id'],
    contextOf: webhookSecretContext,
  },
  {
    table: 'platform.apps',
    ciphertext: 'secret_encrypted',
    keyId: 'secret_key_id',
    identity: ['id'],
    contextOf: appSecretContext,
  },
  {
    table: 'platform.apps',
    ciphertext: 'previous_secret_encrypted',
    keyId: 'previous_secret_key_id',
    identity: ['id'],
    contextOf: appSecretContext,
  },
  {
    table: 'platform.user_mfa',
    ciphertext: 'secret_encrypted',
    keyId: 'secret_key_id',
    identity: ['user_id'],
    contextOf: authenticatorSecretContext,
  },
]);

const BATCH = 100;

export interface RotationReport {
  /** By table. */
  readonly sealed: Readonly<Record<string, number>>;
  /** Secrets that no configured key opens, or that were altered. */
  readonly unopened: number;
  readonly keyId: string;
}

interface Done {
  readonly sealed: number;
  readonly unopened: number;
}

export class KeyRotation {
  readonly #db: SystemDatabase;
  readonly #box: Pick<SecretBox, 'seal' | 'open'>;
  readonly #currentKeyId: string;
  readonly #clock: Clock;

  constructor(
    db: SystemDatabase,
    box: Pick<SecretBox, 'seal' | 'open'>,
    currentKeyId: string,
    clock: Clock,
  ) {
    this.#db = db;
    this.#box = box;
    this.#currentKeyId = currentKeyId;
    this.#clock = clock;
  }

  /** How many secrets each key still seals. */
  async inUse(): Promise<ReadonlyMap<string, number>> {
    const counts = new Map<string, number>();
    for (const { keyId, table } of SEALED_COLUMNS) {
      const { rows } = await this.#db.execute<{ key: string; count: number }>(sql`
        SELECT ${sql.raw(keyId)} AS key, count(*)::int AS count FROM ${sql.raw(table)}
         WHERE ${sql.raw(keyId)} IS NOT NULL GROUP BY 1`);
      for (const { count, key } of rows) counts.set(key, (counts.get(key) ?? 0) + count);
    }
    return counts;
  }

  async rotate(operator: Operator): Promise<RotationReport> {
    const sealed: Record<string, number> = {};
    let unopened = 0;
    for (const column of SEALED_COLUMNS) {
      const done = await this.#rotateTable(column);
      sealed[column.table] = (sealed[column.table] ?? 0) + done.sealed;
      unopened += done.unopened;
    }
    const keyId = this.#currentKeyId;
    const actor = operatorActor(operator);
    await this.#db.insert(platformAuditLogs).values({
      occurredAt: this.#clock.now(),
      actorType: actor.type,
      actorId: actor.id,
      action: 'secrets.rotated',
      resourceType: 'credential_key',
      resourceId: null,
      summary: { keyId, unopened, ...sealed, ...operatorNote(operator) },
      ip: null,
      userAgent: null,
      requestId: null,
      organizationId: null,
      storeId: null,
    });
    return { sealed, unopened, keyId };
  }

  /** Sealed again for the same row; `null` when it does not open. */
  async #again(old: SealedSecret, context: string): Promise<SealedSecret | null> {
    let secret: string;
    try {
      secret = await this.#box.open(old, context);
    } catch {
      return null;
    }
    return this.#box.seal(secret, context);
  }

  async #rotateTable(column: SealedColumn): Promise<Done> {
    const { ciphertext, contextOf, identity, keyId, table } = column;
    const names = identity.map((name) => sql.raw(name));
    const key = sql.join(names, sql`, `);
    let after: readonly string[] | null = null;
    let sealed = 0;
    let unopened = 0;
    for (;;) {
      const beyond: SQL = after === null ? sql`true` : sql`(${key}) > (${uuids(after)})`;
      const { rows } = await this.#db.execute(sql`
        SELECT ${sql.join(
          names.map((name) => sql`${name}::text`),
          sql`, `,
        )}, ${sql.raw(ciphertext)} AS ciphertext, ${sql.raw(keyId)} AS key_id
          FROM ${sql.raw(table)}
         WHERE ${sql.raw(keyId)} <> ${this.#currentKeyId} AND ${beyond}
         ORDER BY ${key} LIMIT ${BATCH}`);
      for (const row of rows) {
        const id = identity.map((name) => String(row[name]));
        // Verified boundary: a `bytea` and a `text` column, both filled.
        const old = { ciphertext: row.ciphertext, keyId: row.key_id } as SealedSecret;
        const context = contextOf(id[0] ?? '', id[1] ?? '');
        const fresh = await this.#again(old, context);
        after = id;
        if (fresh === null) {
          unopened += 1;
          continue;
        }
        const { rowCount } = await this.#db.execute(sql`
          UPDATE ${sql.raw(table)}
             SET ${sql.raw(ciphertext)} = ${fresh.ciphertext}, ${sql.raw(keyId)} = ${fresh.keyId}
           WHERE (${key}) = (${uuids(id)}) AND ${sql.raw(ciphertext)} = ${old.ciphertext}`);
        sealed += rowCount ?? 0;
      }
      if (rows.length < BATCH) return { sealed, unopened };
    }
  }
}

const uuids = (values: readonly string[]): SQL =>
  sql.join(
    values.map((value) => sql`${value}::uuid`),
    sql`, `,
  );
