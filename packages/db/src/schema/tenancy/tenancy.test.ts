import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { STORE_ISOLATION_POLICY } from '../../tenant-table.ts';
import { domains } from '../domains/index.ts';
import {
  invitations,
  organizationMembers,
  organizations,
  roles,
  storeCounters,
  storeMembers,
  stores,
  storeSettings,
} from './index.ts';

/** `<column> → <table> (<on delete>)` for each foreign key. */
function foreignKeys(table: PgTable): string[] {
  return getTableConfig(table).foreignKeys.map((key) => {
    const reference = key.reference();
    const from = reference.columns.map((column) => column.name).join(',');
    return `${from} → ${getTableConfig(reference.foreignTable).name} (${key.onDelete ?? 'no action'})`;
  });
}

// Column names are the schema's keys; the database's snake_case comes from the connection.
describe('the tenancy and domains tables (data model §3, §7)', () => {
  it('keep the control plane in the platform schema', () => {
    for (const table of [
      organizations,
      organizationMembers,
      stores,
      roles,
      storeMembers,
      invitations,
      domains,
    ]) {
      expect(getTableConfig(table).schema).toBe('platform');
    }
  });

  it('link members, stores, roles and domains to what they belong to', () => {
    expect(foreignKeys(organizations)).toEqual(['ownerUserId → users (no action)']);
    expect(foreignKeys(organizationMembers)).toEqual([
      'organizationId → organizations (cascade)',
      'userId → users (cascade)',
    ]);
    expect(foreignKeys(stores)).toEqual(['organizationId → organizations (no action)']);
    expect(foreignKeys(roles)).toEqual(['storeId → stores (cascade)']);
    expect(foreignKeys(storeMembers)).toEqual([
      'storeId → stores (cascade)',
      'userId → users (cascade)',
      'roleId → roles (no action)',
    ]);
    expect(foreignKeys(domains)).toEqual(['storeId → stores (cascade)']);
    expect(foreignKeys(invitations)).toEqual([
      'organizationId → organizations (cascade)',
      'storeId → stores (cascade)',
      'roleId → roles (no action)',
      'invitedBy → users (set null)',
      'acceptedBy → users (set null)',
    ]);
  });

  it('keep one open invitation per address and store, and each link’s token unique', () => {
    const config = getTableConfig(invitations);
    const open = config.indexes.find(
      ({ config: index }) => index.name === 'invitations_open_store_id_email_key',
    );
    const email = config.columns.find(({ name }) => name === 'email');
    const tokenHash = config.columns.find(({ name }) => name === 'tokenHash');

    expect(open?.config.unique).toBe(true);
    expect(open?.config.where).toBeDefined();
    expect(email?.getSQLType()).toBe('citext');
    expect([tokenHash?.isUnique, tokenHash?.notNull]).toEqual([true, false]);
  });

  it('give every store one handle and every proven hostname one store, without case', () => {
    const handle = getTableConfig(stores).columns.find(({ name }) => name === 'handle');
    const hostname = getTableConfig(domains).columns.find(({ name }) => name === 'hostname');

    expect([handle?.getSQLType(), handle?.isUnique]).toEqual(['citext', true]);
    expect(hostname?.getSQLType()).toBe('citext');
    // Several stores may ask for a hostname; one of them can be verified there (DOM-004).
    const unique = getTableConfig(domains).indexes.filter(({ config }) => config.unique);
    expect(unique.map(({ config }) => [config.name, config.where !== undefined])).toEqual([
      ['domains_store_id_hostname_key', false],
      ['domains_one_verified_per_hostname_idx', true],
      ['domains_one_primary_per_store_idx', true],
    ]);
  });

  it('allow only the statuses of the lifecycle and the kinds of domain', () => {
    expect(getTableConfig(stores).checks.map(({ name }) => name)).toEqual([
      'stores_status_check',
      'stores_suspended_by_check',
      'stores_development_check',
      'stores_deleted_at_check',
    ]);
    expect(getTableConfig(domains).checks.map(({ name }) => name)).toEqual([
      'domains_kind_check',
      'domains_verification_status_check',
      'domains_problem_check',
      'domains_tls_status_check',
    ]);
  });

  it('keep settings and counters in the data plane, one store each, under the policy', () => {
    for (const table of [storeSettings, storeCounters]) {
      const config = getTableConfig(table);
      expect(config.schema).toBe('tenant');
      expect(config.enableRLS).toBe(true);
      expect(config.policies.map(({ name }) => name)).toEqual([STORE_ISOLATION_POLICY]);
      expect(config.foreignKeys).toEqual([]);
    }
    expect(getTableConfig(storeSettings).uniqueConstraints.map(({ name }) => name)).toContain(
      'store_settings_store_id_key',
    );
    expect(getTableConfig(storeCounters).uniqueConstraints.map(({ name }) => name)).toContain(
      'store_counters_store_id_key_key',
    );
  });
});
