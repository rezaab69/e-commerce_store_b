import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import {
  authTokens,
  knownDevices,
  mfaRecoveryCodes,
  sessions,
  signIns,
  userIdentities,
  userMfa,
  users,
} from './index.ts';

const ofAccounts = [knownDevices, mfaRecoveryCodes, signIns, userIdentities, userMfa];

// Column names are the schema's keys; the database's snake_case comes from the connection.
describe('the identity tables (data model §3)', () => {
  it('are control-plane tables: in the platform schema, with no store column', () => {
    for (const table of [users, sessions, authTokens, ...ofAccounts]) {
      const config = getTableConfig(table);
      expect(config.schema).toBe('platform');
      expect(config.columns.map(({ name }) => name)).not.toContain('storeId');
    }
  });

  it('compare emails without case, one account per address', () => {
    const config = getTableConfig(users);
    const email = config.columns.find(({ name }) => name === 'email');

    expect(email?.getSQLType()).toBe('citext');
    expect(email?.isUnique).toBe(true);
    expect(config.checks.map(({ name }) => name)).toEqual(['users_status_check']);
  });

  it('keep sessions and tokens only with their user, found by the hash of their token', () => {
    for (const table of [sessions, authTokens]) {
      const config = getTableConfig(table);
      const [foreignKey] = config.foreignKeys;
      const reference = foreignKey?.reference();

      expect(config.foreignKeys).toHaveLength(1);
      expect(reference && getTableConfig(reference.foreignTable).name).toBe('users');
      expect(foreignKey?.onDelete).toBe('cascade');
      expect(config.columns.find(({ name }) => name === 'tokenHash')?.isUnique).toBe(true);
    }
  });

  it('allow only the two kinds of emailed token', () => {
    expect(getTableConfig(authTokens).checks.map(({ name }) => name)).toEqual([
      'auth_tokens_kind_check',
    ]);
  });

  it('delete what protects an account with the account', () => {
    for (const table of ofAccounts) {
      const { foreignKeys } = getTableConfig(table);
      expect(foreignKeys.map(({ onDelete }) => onDelete)).toEqual(['cascade']);
    }
  });

  it('know a browser, a recovery code and an external account once', () => {
    expect(getTableConfig(knownDevices).uniqueConstraints.map(({ name }) => name)).toEqual([
      'known_devices_user_id_token_hash_key',
    ]);
    expect(getTableConfig(mfaRecoveryCodes).uniqueConstraints.map(({ name }) => name)).toEqual([
      'mfa_recovery_codes_user_id_code_hash_key',
    ]);
    expect(getTableConfig(userIdentities).uniqueConstraints.map(({ name }) => name)).toEqual([
      'user_identities_issuer_subject_key',
    ]);
  });
});
