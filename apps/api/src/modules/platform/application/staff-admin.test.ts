import { manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { memoryStaff } from '../test-support/memory-staff.ts';
import { STAFF_TOPIC } from './feature-flags.ts';
import { StaffAdmin } from './staff-admin.ts';

const ada = '0193c0a0-0000-7000-8000-0000000000a1' as Uuid;
const grace = '0193c0a0-0000-7000-8000-0000000000a2' as Uuid;

function setup() {
  const repository = memoryStaff([
    { id: ada, email: 'ada@example.com', name: 'Ada Lovelace' },
    { id: grace, email: 'grace@example.com', name: 'Grace Hopper' },
  ]);
  const published: string[] = [];
  const admin = new StaffAdmin(repository, manualClock('2026-12-08T10:00:00Z'), (topic, key) => {
    published.push(`${topic} ${key}`);
    return Promise.resolve();
  });
  return { admin, repository, published };
}

describe('StaffAdmin', () => {
  it('grants a role to an existing account, audits it and tells every process', async () => {
    const { admin, repository, published } = setup();

    const granted = await admin.grant({
      email: 'Ada@Example.com',
      role: 'support',
      operator: 'ops',
    });

    expect(granted.ok && granted.value).toMatchObject({
      userId: ada,
      email: 'ada@example.com',
      role: 'support',
      isActive: true,
    });
    expect(repository.audit).toEqual([
      {
        action: 'platform_staff.granted',
        userId: ada,
        summary: { email: 'ada@example.com', role: 'support', operator: 'ops' },
      },
    ]);
    expect(published).toEqual([`${STAFF_TOPIC} ${ada}`]);
  });

  it('changes the role of active staff, recording the previous one', async () => {
    const { admin, repository } = setup();
    await admin.grant({ email: 'ada@example.com', role: 'support', operator: 'ops' });

    const changed = await admin.grant({ email: 'ada@example.com', role: 'admin', operator: 'ops' });

    expect(changed.ok && changed.value.role).toBe('admin');
    expect(repository.audit.at(-1)).toEqual({
      action: 'platform_staff.role_changed',
      userId: ada,
      summary: {
        email: 'ada@example.com',
        role: 'admin',
        previousRole: 'support',
        operator: 'ops',
      },
    });
  });

  it('changes nothing when the account already holds the role', async () => {
    const { admin, repository, published } = setup();
    await admin.grant({ email: 'ada@example.com', role: 'finance', operator: 'ops' });

    const again = await admin.grant({ email: 'ada@example.com', role: 'finance', operator: 'ops' });

    expect(again.ok && again.value.role).toBe('finance');
    expect(repository.audit).toHaveLength(1);
    expect(published).toHaveLength(1);
  });

  it('refuses a role outside the catalog and an unknown account, writing nothing', async () => {
    const { admin, repository, published } = setup();

    const role = await admin.grant({ email: 'ada@example.com', role: 'owner', operator: 'ops' });
    const account = await admin.grant({
      email: 'nobody@example.com',
      role: 'support',
      operator: 'ops',
    });

    expect(!role.ok && role.error).toMatchObject({
      code: 'validation_error',
      issues: [{ path: 'role', code: 'unknown_role' }],
    });
    expect(!account.ok && account.error.code).toBe('not_found');
    expect(repository.staff.size).toBe(0);
    expect(repository.audit).toEqual([]);
    expect(published).toEqual([]);
  });

  it('revokes staff access, keeps the row, and grants it again later', async () => {
    const { admin, repository, published } = setup();
    await admin.grant({ email: 'grace@example.com', role: 'trust_safety', operator: 'ops' });

    const revoked = await admin.revoke({ email: 'grace@example.com', operator: 'ops' });
    const regranted = await admin.grant({
      email: 'grace@example.com',
      role: 'support',
      operator: 'ops',
    });

    expect(revoked.ok && revoked.value).toMatchObject({ role: 'trust_safety', isActive: false });
    expect(regranted.ok && regranted.value).toMatchObject({ role: 'support', isActive: true });
    expect(repository.audit.map(({ action }) => action)).toEqual([
      'platform_staff.granted',
      'platform_staff.revoked',
      'platform_staff.granted',
    ]);
    expect(published).toEqual([
      `${STAFF_TOPIC} ${grace}`,
      `${STAFF_TOPIC} ${grace}`,
      `${STAFF_TOPIC} ${grace}`,
    ]);
  });

  it('revokes only staff, and only once', async () => {
    const { admin, repository } = setup();
    await admin.grant({ email: 'grace@example.com', role: 'support', operator: 'ops' });
    await admin.revoke({ email: 'grace@example.com', operator: 'ops' });

    const twice = await admin.revoke({ email: 'grace@example.com', operator: 'ops' });
    const notStaff = await admin.revoke({ email: 'ada@example.com', operator: 'ops' });
    const unknown = await admin.revoke({ email: 'nobody@example.com', operator: 'ops' });

    expect(twice.ok && twice.value.isActive).toBe(false);
    expect(!notStaff.ok && notStaff.error.code).toBe('not_found');
    expect(!unknown.ok && unknown.error.code).toBe('not_found');
    expect(repository.audit).toHaveLength(2);
  });

  it('lists staff, revoked members included', async () => {
    const { admin } = setup();
    await admin.grant({ email: 'grace@example.com', role: 'support', operator: 'ops' });
    await admin.grant({ email: 'ada@example.com', role: 'admin', operator: 'ops' });
    await admin.revoke({ email: 'grace@example.com', operator: 'ops' });

    expect(
      (await admin.list()).map(({ email, role, isActive }) => [email, role, isActive]),
    ).toEqual([
      ['ada@example.com', 'admin', true],
      ['grace@example.com', 'support', false],
    ]);
  });
});
