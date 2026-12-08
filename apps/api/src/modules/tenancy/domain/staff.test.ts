import { describe, expect, it } from 'vitest';

import {
  checkInvitationRole,
  checkRemoval,
  checkRoleChange,
  entersStore,
  highestRole,
  INVITATION_LIFETIME_MS,
  invitationExpiry,
  invitationState,
  roleFromOrganization,
  roleKind,
} from './staff.ts';

const owner = new Set(['store:read', 'staff:manage', 'store:transfer']);
const admin = new Set(['store:read', 'staff:manage']);
const now = new Date('2026-12-07T10:00:00.000Z');

describe('access through the organization', () => {
  it('gives owners and admins of the organization the Owner and Admin roles', () => {
    expect(roleFromOrganization('owner')).toBe('owner');
    expect(roleFromOrganization('admin')).toBe('admin');
    expect(roleFromOrganization('member')).toBeNull();
    expect(roleFromOrganization(null)).toBeNull();
  });

  it('lets in owners and admins of the organization and members of the store, nobody else', () => {
    expect(entersStore('owner', false)).toBe(true);
    expect(entersStore('admin', false)).toBe(true);
    expect(entersStore('member', true)).toBe(true);
    expect(entersStore(null, true)).toBe(true);
    expect(entersStore('member', false)).toBe(false);
    expect(entersStore(null, false)).toBe(false);
  });
});

describe('roles', () => {
  it('tells system roles, presets and a store’s own roles apart', () => {
    expect(roleKind({ key: 'owner', storeId: null })).toBe('system');
    expect(roleKind({ key: 'admin', storeId: null })).toBe('system');
    expect(roleKind({ key: 'analyst', storeId: null })).toBe('preset');
    expect(roleKind({ key: 'owner', storeId: 'store' })).toBe('custom');
  });

  it('ranks the Owner above the Admin above every other role', () => {
    const analyst = { key: 'analyst' };
    const designer = { key: 'designer' };

    expect(highestRole([analyst, { key: 'admin' }, { key: 'owner' }])).toEqual({ key: 'owner' });
    expect(highestRole([analyst, { key: 'admin' }])).toEqual({ key: 'admin' });
    expect(highestRole([designer, analyst])).toBe(designer);
  });
});

describe('changing a member’s role', () => {
  it('lets a staff manager move a member between roles other than Owner', () => {
    expect(checkRoleChange({ actor: admin, from: 'analyst', to: 'admin', owners: 1 })).toBeNull();
    expect(checkRoleChange({ actor: admin, from: 'admin', to: 'designer', owners: 1 })).toBeNull();
  });

  it('needs ownership transfer to give or take the Owner role', () => {
    expect(checkRoleChange({ actor: admin, from: 'analyst', to: 'owner', owners: 1 })).toBe(
      'transfer_required',
    );
    expect(checkRoleChange({ actor: admin, from: 'owner', to: 'admin', owners: 2 })).toBe(
      'transfer_required',
    );
    expect(checkRoleChange({ actor: owner, from: 'analyst', to: 'owner', owners: 1 })).toBeNull();
    expect(checkRoleChange({ actor: owner, from: 'owner', to: 'admin', owners: 2 })).toBeNull();
  });

  it('keeps the last owner an owner', () => {
    expect(checkRoleChange({ actor: owner, from: 'owner', to: 'admin', owners: 1 })).toBe(
      'last_owner',
    );
  });

  it('changes nothing when the role stays', () => {
    expect(checkRoleChange({ actor: admin, from: 'owner', to: 'owner', owners: 1 })).toBeNull();
  });
});

describe('removing a member', () => {
  it('lets a staff manager remove anyone but an owner', () => {
    expect(checkRemoval({ actor: admin, role: 'admin', owners: 1 })).toBeNull();
    expect(checkRemoval({ actor: admin, role: 'owner', owners: 2 })).toBe('transfer_required');
  });

  it('lets an owner remove another owner, never the last', () => {
    expect(checkRemoval({ actor: owner, role: 'owner', owners: 2 })).toBeNull();
    expect(checkRemoval({ actor: owner, role: 'owner', owners: 1 })).toBe('last_owner');
  });
});

describe('invitations', () => {
  it('need ownership transfer to invite an owner', () => {
    expect(checkInvitationRole(admin, 'owner')).toBe('transfer_required');
    expect(checkInvitationRole(owner, 'owner')).toBeNull();
    expect(checkInvitationRole(admin, 'marketer')).toBeNull();
  });

  it('are valid for 7 days (security §5.1)', () => {
    expect(INVITATION_LIFETIME_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(invitationExpiry(now).toISOString()).toBe('2026-12-14T10:00:00.000Z');
  });

  it('are pending until they expire, unless accepted or revoked first', () => {
    const open = { acceptedAt: null, revokedAt: null, expiresAt: invitationExpiry(now) };
    const later = (ms: number): Date => new Date(now.getTime() + ms);

    expect(invitationState(open, now)).toBe('pending');
    expect(invitationState(open, later(INVITATION_LIFETIME_MS - 1))).toBe('pending');
    expect(invitationState(open, later(INVITATION_LIFETIME_MS))).toBe('expired');
    expect(invitationState({ ...open, acceptedAt: now }, now)).toBe('accepted');
    expect(invitationState({ ...open, revokedAt: now }, now)).toBe('revoked');
    expect(invitationState({ ...open, revokedAt: now }, later(INVITATION_LIFETIME_MS))).toBe(
      'revoked',
    );
  });
});
