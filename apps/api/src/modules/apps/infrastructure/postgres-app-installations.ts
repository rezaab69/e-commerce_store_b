// `tenant.app_installations`, `app_codes` and `app_tokens` (data model §9), in the open unit of work of
// a store.
import { isApiTokenPermission } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { appCodes, appInstallations, appTokens } from '@sb/db';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  notInArray,
  type SQL,
  sql,
} from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type {
  CodeRecord,
  CodeRepository,
  InstallationRecord,
  InstallationRepository,
  TokenRecord,
  TokenRepository,
} from '../application/app-ports.ts';

function installationOf(row: typeof appInstallations.$inferSelect): InstallationRecord {
  return {
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: row.id as Uuid,
    appId: row.appId as Uuid,
    permissions: row.permissions.filter(isApiTokenPermission),
    extensions: row.extensions,
    activeExtensions: row.activeExtensions,
    installedBy: row.installedBy as Uuid,
    installedAt: row.installedAt,
    updatedAt: row.updatedAt,
    lastUsedAt: row.lastUsedAt,
  };
}

export class PostgresInstallations extends TenantRepository implements InstallationRepository {
  async list(): Promise<readonly InstallationRecord[]> {
    const rows = await this.tx
      .select()
      .from(appInstallations)
      .where(this.#there())
      .orderBy(asc(appInstallations.installedAt), asc(appInstallations.id));
    return rows.map(installationOf);
  }

  async find(id: Uuid): Promise<InstallationRecord | null> {
    const [row] = await this.tx
      .select()
      .from(appInstallations)
      .where(and(this.#there(), eq(appInstallations.id, id)));
    return row === undefined ? null : installationOf(row);
  }

  async ofApp(appId: Uuid): Promise<InstallationRecord | null> {
    // Also when there is none yet, whose row could not be locked.
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`app:${this.storeId}:${appId}`}, 0))`,
    );
    const [row] = await this.tx
      .select()
      .from(appInstallations)
      .where(and(this.#there(), eq(appInstallations.appId, appId)));
    return row === undefined ? null : installationOf(row);
  }

  async insert(installation: InstallationRecord): Promise<void> {
    await this.tx.insert(appInstallations).values({
      ...installation,
      permissions: [...installation.permissions],
      activeExtensions: [...installation.activeExtensions],
      storeId: this.storeId,
    });
  }

  async update(installation: InstallationRecord): Promise<void> {
    await this.tx
      .update(appInstallations)
      .set({
        permissions: [...installation.permissions],
        extensions: installation.extensions,
        activeExtensions: [...installation.activeExtensions],
        installedBy: installation.installedBy,
        updatedAt: installation.updatedAt,
        lastUsedAt: installation.lastUsedAt,
      })
      .where(and(this.#there(), eq(appInstallations.id, installation.id)));
  }

  async uninstall(id: Uuid, now: Date): Promise<void> {
    await this.tx
      .update(appInstallations)
      .set({ uninstalledAt: now, updatedAt: now })
      .where(and(this.#there(), eq(appInstallations.id, id)));
  }

  /** Those that are over included. */
  async everyOne(
    ids: readonly Uuid[],
  ): Promise<readonly (InstallationRecord & { readonly uninstalledAt: Date | null })[]> {
    if (ids.length === 0) return [];
    const rows = await this.tx
      .select()
      .from(appInstallations)
      .where(and(this.ofStore(appInstallations.storeId), inArray(appInstallations.id, [...ids])));
    return rows.map((row) => ({ ...installationOf(row), uninstalledAt: row.uninstalledAt }));
  }

  #there(): SQL | undefined {
    return and(this.ofStore(appInstallations.storeId), isNull(appInstallations.uninstalledAt));
  }
}

export class PostgresAppCodes extends TenantRepository implements CodeRepository {
  async insert(code: CodeRecord): Promise<void> {
    await this.tx
      .insert(appCodes)
      .values({ ...code, permissions: [...code.permissions], storeId: this.storeId });
  }

  async find(codeHash: string): Promise<CodeRecord | null> {
    const [row] = await this.tx
      .select()
      .from(appCodes)
      .where(and(this.ofStore(appCodes.storeId), eq(appCodes.codeHash, codeHash)))
      .for('update');
    if (row === undefined) return null;
    return {
      ...row,
      id: row.id as Uuid,
      appId: row.appId as Uuid,
      grantedBy: row.grantedBy as Uuid,
      permissions: row.permissions.filter(isApiTokenPermission),
    };
  }

  async markUsed(id: Uuid, now: Date): Promise<void> {
    await this.tx
      .update(appCodes)
      .set({ usedAt: now })
      .where(and(this.ofStore(appCodes.storeId), eq(appCodes.id, id)));
  }

  async forget(what: { readonly appId: Uuid } | { readonly before: Date }): Promise<void> {
    await this.tx
      .delete(appCodes)
      .where(
        and(
          this.ofStore(appCodes.storeId),
          'appId' in what ? eq(appCodes.appId, what.appId) : lt(appCodes.createdAt, what.before),
        ),
      );
  }
}

export class PostgresAppTokens extends TenantRepository implements TokenRepository {
  async insert(tokens: readonly TokenRecord[]): Promise<void> {
    await this.tx
      .insert(appTokens)
      .values(tokens.map((token) => ({ ...token, storeId: this.storeId })));
  }

  async working(
    tokenHash: string,
    now: Date,
  ): Promise<{ readonly installation: InstallationRecord } | null> {
    const found = await this.#find('access', tokenHash, gt(appTokens.expiresAt, now));
    return found === null ? null : { installation: found.installation };
  }

  async findRefresh(tokenHash: string): Promise<{
    readonly token: TokenRecord;
    readonly installation: InstallationRecord;
  } | null> {
    // Held first: of two that trade the same one at once, the second sees that it was replaced.
    await this.tx
      .select({ id: appTokens.id })
      .from(appTokens)
      .where(and(this.ofStore(appTokens.storeId), eq(appTokens.tokenHash, tokenHash)))
      .for('update');
    return this.#find('refresh', tokenHash);
  }

  async markReplaced(id: Uuid, now: Date): Promise<void> {
    await this.tx
      .update(appTokens)
      .set({ replacedAt: now })
      .where(and(this.ofStore(appTokens.storeId), eq(appTokens.id, id)));
  }

  async end(appInstallationId: Uuid): Promise<void> {
    await this.tx.delete(appTokens).where(this.#of(appInstallationId));
  }

  async tidy(appInstallationId: Uuid, now: Date, keep: number): Promise<void> {
    await this.tx
      .delete(appTokens)
      .where(and(this.#of(appInstallationId), lte(appTokens.expiresAt, now)));
    const access = and(this.#of(appInstallationId), eq(appTokens.kind, 'access'));
    const newest = this.tx
      .select({ id: appTokens.id })
      .from(appTokens)
      .where(access)
      .orderBy(desc(appTokens.createdAt), desc(appTokens.id))
      .limit(keep);
    await this.tx.delete(appTokens).where(and(access, notInArray(appTokens.id, newest)));
  }

  async #find(kind: TokenRecord['kind'], tokenHash: string, alive?: SQL) {
    const [row] = await this.tx
      .select()
      .from(appTokens)
      .innerJoin(
        appInstallations,
        and(
          eq(appInstallations.storeId, appTokens.storeId),
          eq(appInstallations.id, appTokens.appInstallationId),
        ),
      )
      .where(
        and(
          this.ofStore(appTokens.storeId),
          eq(appTokens.tokenHash, tokenHash),
          eq(appTokens.kind, kind),
          isNull(appInstallations.uninstalledAt),
          alive,
        ),
      );
    if (row === undefined) return null;
    const token: TokenRecord = {
      ...row.app_tokens,
      id: row.app_tokens.id as Uuid,
      appInstallationId: row.app_tokens.appInstallationId as Uuid,
      kind,
    };
    return { token, installation: installationOf(row.app_installations) };
  }

  #of(appInstallationId: Uuid): SQL | undefined {
    return and(this.ofStore(appTokens.storeId), eq(appTokens.appInstallationId, appInstallationId));
  }
}
