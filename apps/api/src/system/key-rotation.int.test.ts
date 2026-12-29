// The drill of a rotation of `CREDENTIAL_KEYS` (P7.8.5; security §8) against PostgreSQL: a new key in
// front of the old one, every secret sealed again, and then the old key taken away.
import { randomBytes, randomUUID } from 'node:crypto';

import { type KeyRing, parseKeyRing } from '@sb/contracts/signed-token';
import { systemClock } from '@sb/core';
import { createSystemDatabase } from '@sb/db/system';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../test/api-harness.ts';
import { LocalKeyManagement, SecretBox } from '../runtime/security/key-management.ts';
import { authenticatorSecretContext } from '../runtime/security/sealed-contexts.ts';
import { KeyRotation, SEALED_COLUMNS } from './key-rotation.ts';

const { database } = inject('testServices');
const systemDatabase = createSystemDatabase({
  url: database.system,
  applicationName: 'test',
  maxConnections: 1,
  onIdleError: () => undefined,
});
const system = new Pool({ connectionString: database.system });
let harness: Harness;
let merchant: Merchant;
let before: KeyRing;

const boxOf = (ring: KeyRing) => new SecretBox(new LocalKeyManagement(ring));
const rotationTo = (ring: KeyRing) =>
  new KeyRotation(systemDatabase.db, boxOf(ring), ring[0].id, systemClock);

beforeAll(async () => {
  harness = await startHarness();
  merchant = await harness.merchantWithStore('rotation');
  before = parseKeyRing(harness.env.CREDENTIAL_KEYS);
});

afterAll(async () => {
  await harness.close();
  await Promise.all([system.end(), systemDatabase.close()]);
});

async function sealedSecret(userId: string) {
  const { rows } = await system.query<{ ciphertext: Buffer; keyId: string }>(
    `SELECT secret_encrypted AS ciphertext, secret_key_id AS "keyId"
       FROM platform.user_mfa WHERE user_id = $1`,
    [userId],
  );
  const [row] = rows;
  if (row === undefined) throw new Error('No secret');
  return row;
}

describe('rotating the credential keys (P7.8.5)', () => {
  it('knows every column with a sealed secret', async () => {
    const { rows } = await system.query<{ place: string }>(
      `SELECT table_schema || '.' || table_name || '.' || column_name AS place
         FROM information_schema.columns
        WHERE table_schema IN ('platform', 'tenant') AND column_name LIKE '%\\_encrypted'
        ORDER BY 1`,
    );
    expect(rows.map(({ place }) => place)).toEqual(
      SEALED_COLUMNS.map(({ ciphertext, table }) => `${table}.${ciphertext}`).toSorted(),
    );
  });

  it('seals all with the new key, after which the old one is not needed', async () => {
    const { rows } = await system.query<{ id: string }>(
      'SELECT id FROM platform.users WHERE email = $1',
      [merchant.email],
    );
    const userId = rows[0]?.id ?? '';
    const context = authenticatorSecretContext(userId);
    const secret = await boxOf(before).seal('JBSWY3DPEHPK3PXP', context);
    await system.query(
      `INSERT INTO platform.user_mfa (user_id, secret_encrypted, secret_key_id, created_at)
       VALUES ($1, $2, $3, now())`,
      [userId, secret.ciphertext, secret.keyId],
    );

    const only = parseKeyRing(
      `drill-${randomUUID().slice(0, 8)}:${randomBytes(32).toString('hex')}`,
    );
    const [fresh] = only;
    const both: KeyRing = [fresh, ...before];
    const report = await rotationTo(both).rotate('Ada');
    expect(report).toMatchObject({ keyId: fresh.id });
    expect(report.sealed['platform.user_mfa']).toBeGreaterThanOrEqual(1);

    const after = await sealedSecret(userId);
    expect(after.keyId).toBe(fresh.id);
    await expect(boxOf(only).open(after, context)).resolves.toBe('JBSWY3DPEHPK3PXP');
    await expect(boxOf(before).open(after, context)).rejects.toThrow('not configured');
    // Another run finds nothing to do.
    const again = await rotationTo(both).rotate('Ada');
    // Counted by table, of which one has two such columns.
    expect(again.sealed).toEqual(Object.fromEntries(SEALED_COLUMNS.map(({ table }) => [table, 0])));

    const entries = await system.query<{ summary: Record<string, unknown> }>(
      `SELECT summary FROM platform.audit_logs
        WHERE action = 'secrets.rotated' AND summary->>'keyId' = $1`,
      [fresh.id],
    );
    expect(entries.rows).toHaveLength(2);
    expect(entries.rows[0]?.summary).toMatchObject({ operator: 'Ada' });

    // Back to the keys of the other tests, which is a rotation like any other.
    const back: KeyRing = [...before, fresh];
    await rotationTo(back).rotate('Ada');
    expect((await rotationTo(back).inUse()).has(fresh.id)).toBe(false);
  });

  it('leaves a secret that does not open, and counts it', async () => {
    const box = boxOf(parseKeyRing(`lost:${randomBytes(32).toString('hex')}`));
    const { rows } = await system.query<{ id: string }>(
      'SELECT id FROM platform.users WHERE email = $1',
      [merchant.email],
    );
    const userId = rows[0]?.id ?? '';
    const lost = await box.seal('lost', authenticatorSecretContext(userId));
    await system.query(
      'UPDATE platform.user_mfa SET secret_encrypted = $2, secret_key_id = $3 WHERE user_id = $1',
      [userId, lost.ciphertext, lost.keyId],
    );
    expect((await rotationTo(before).rotate('Ada')).unopened).toBeGreaterThanOrEqual(1);
    expect((await sealedSecret(userId)).keyId).toBe('lost');
    await system.query('DELETE FROM platform.user_mfa WHERE user_id = $1', [userId]);
  });
});
