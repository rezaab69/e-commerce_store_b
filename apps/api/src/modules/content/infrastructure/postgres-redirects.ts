// `tenant.redirects` and `tenant.form_submissions` (data model §8), in the open unit of work of a store.
// Many redirects are written with one statement, whatever their number.
import type { Uuid } from '@sb/core';
import { formSubmissions, redirects } from '@sb/db';
import { and, asc, count, eq, gt, inArray, lt, or, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { ContactMessage, ContactRepository } from '../application/contact.ts';
import type {
  RedirectListQuery,
  RedirectRecord,
  RedirectRepository,
} from '../application/redirects.ts';
import type { RedirectPair } from '../domain/redirects.ts';
import { likeLiteral } from './sql-helpers.ts';

function redirectOf(row: typeof redirects.$inferSelect): RedirectRecord {
  return {
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: row.id as Uuid,
    from: row.fromPath,
    to: row.toPath,
    kind: row.kind,
    createdAt: row.createdAt,
  };
}

class PostgresRedirects extends TenantRepository implements RedirectRepository {
  async list({ limit, after, search }: RedirectListQuery): Promise<readonly RedirectRecord[]> {
    const pattern = search === null ? null : `%${likeLiteral(search)}%`;
    const rows = await this.tx
      .select()
      .from(redirects)
      .where(
        and(
          this.ofStore(redirects.storeId),
          pattern === null
            ? undefined
            : or(
                sql`${redirects.fromPath} ilike ${pattern}`,
                sql`${redirects.toPath} ilike ${pattern}`,
              ),
          after === null ? undefined : gt(redirects.fromPath, after),
        ),
      )
      .orderBy(asc(redirects.fromPath))
      .limit(limit);
    return rows.map(redirectOf);
  }

  async count(): Promise<number> {
    const [row] = await this.tx
      .select({ count: count() })
      .from(redirects)
      .where(this.ofStore(redirects.storeId));
    return row?.count ?? 0;
  }

  async find(id: Uuid): Promise<RedirectRecord | null> {
    const [row] = await this.tx
      .select()
      .from(redirects)
      .where(and(this.ofStore(redirects.storeId), eq(redirects.id, id)));
    return row === undefined ? null : redirectOf(row);
  }

  async target(from: string): Promise<string | null> {
    const [row] = await this.tx
      .select({ to: redirects.toPath })
      .from(redirects)
      .where(and(this.ofStore(redirects.storeId), eq(redirects.fromPath, from)));
    return row?.to ?? null;
  }

  async insert({ id, from, to, kind, createdAt }: RedirectRecord): Promise<boolean> {
    const inserted = await this.tx
      .insert(redirects)
      .values({
        id,
        storeId: this.storeId,
        fromPath: from,
        toPath: to,
        kind,
        createdAt,
        updatedAt: createdAt,
      })
      .onConflictDoNothing()
      .returning({ id: redirects.id });
    return inserted.length > 0;
  }

  async delete(id: Uuid): Promise<boolean> {
    const deleted = await this.tx
      .delete(redirects)
      .where(and(this.ofStore(redirects.storeId), eq(redirects.id, id)))
      .returning({ id: redirects.id });
    return deleted.length > 0;
  }

  async save(pairs: readonly RedirectPair[], kind: 'auto' | 'manual', now: Date): Promise<number> {
    const [known] = await this.tx
      .select({ count: count() })
      .from(redirects)
      .where(
        and(
          this.ofStore(redirects.storeId),
          sql`${redirects.fromPath} in (select jsonb_array_elements_text(${JSON.stringify(
            pairs.map(({ from }) => from),
          )}::jsonb))`,
        ),
      );
    await this.tx.execute(sql`
      insert into ${redirects} (store_id, from_path, to_path, kind, created_at, updated_at)
      select ${this.storeId}, pair->>'from', pair->>'to', ${kind}, ${now}, ${now}
        from jsonb_array_elements(${JSON.stringify(pairs)}::jsonb) as pair
      on conflict (store_id, from_path) do update
         set to_path = excluded.to_path, kind = excluded.kind, updated_at = excluded.updated_at`);
    return known?.count ?? 0;
  }

  async follow(moves: readonly RedirectPair[], now: Date): Promise<void> {
    // An address that shows something again: in its stored form, as an old address is compared.
    const shown = moves.map(({ to }) => decodeURI(to).toLowerCase());
    await this.tx
      .delete(redirects)
      .where(and(this.ofStore(redirects.storeId), inArray(redirects.fromPath, shown)));
    const pairs = moves.map(({ from, to }) => ({ from: encodeURI(from).toLowerCase(), to }));
    await this.tx.execute(sql`
      update ${redirects} as redirect
         set to_path = pair->>'to', updated_at = ${now}
        from jsonb_array_elements(${JSON.stringify(pairs)}::jsonb) as pair
       where redirect.store_id = ${this.storeId}
         and lower(redirect.to_path) = pair->>'from'`);
  }
}

class PostgresContactMessages extends TenantRepository implements ContactRepository {
  async insert(
    id: Uuid,
    { name, email, message, ipHash }: ContactMessage & { readonly ipHash: string | null },
    now: Date,
  ): Promise<void> {
    await this.tx.insert(formSubmissions).values({
      id,
      storeId: this.storeId,
      form: 'contact',
      email,
      payload: { name, message },
      ipHash,
      createdAt: now,
    });
  }

  async find(id: Uuid): Promise<ContactMessage | null> {
    const [row] = await this.tx
      .select({ email: formSubmissions.email, payload: formSubmissions.payload })
      .from(formSubmissions)
      .where(and(this.ofStore(formSubmissions.storeId), eq(formSubmissions.id, id)));
    if (row === undefined) return null;
    // Verified boundary: the payload is what `insert` wrote.
    const { name, message } = row.payload as Pick<ContactMessage, 'name' | 'message'>;
    return { email: row.email, name, message };
  }

  async deleteBefore(before: Date): Promise<number> {
    const deleted = await this.tx
      .delete(formSubmissions)
      .where(and(this.ofStore(formSubmissions.storeId), lt(formSubmissions.createdAt, before)))
      .returning({ id: formSubmissions.id });
    return deleted.length;
  }
}

/** Repositories of the open unit's store, per use; outside a unit of work they throw. */
export const redirectRepositoryOf = (units: Pick<UnitOfWork, 'scope'>) => (): RedirectRepository =>
  new PostgresRedirects(units.scope);
export const contactRepositoryOf = (units: Pick<UnitOfWork, 'scope'>) => (): ContactRepository =>
  new PostgresContactMessages(units.scope);
