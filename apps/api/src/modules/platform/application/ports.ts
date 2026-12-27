// What the platform module's use cases need from the outside world.
import type { Uuid } from '@sb/core';

import type { AuditSummary } from '../../../runtime/audit/audit-log.ts';
import type { Operator } from '../../../runtime/audit/operator.ts';
import type { StaffRole } from '../domain/staff-roles.ts';

/** A row of `platform.feature_flags`; its rules are checked when they are read. */
export interface StoredFlag {
  readonly id: Uuid;
  readonly key: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly rules: unknown;
  readonly updatedAt: Date;
}

interface FlagWrite {
  readonly key: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly rules: object | null;
  readonly now: Date;
}

/** The writes of one transaction: the flag, and its audit entry. */
export interface FlagTransaction {
  find(key: string): Promise<StoredFlag | null>;
  upsert(flag: FlagWrite): Promise<Uuid>;
  remove(key: string): Promise<Uuid | null>;
  audit(entry: {
    readonly action: string;
    readonly operator: Operator;
    readonly flagId: Uuid;
    readonly summary: AuditSummary;
    readonly occurredAt: Date;
  }): Promise<void>;
}

export interface FlagRepository {
  list(): Promise<readonly StoredFlag[]>;
  transaction<T>(work: (transaction: FlagTransaction) => Promise<T>): Promise<T>;
}

export interface StaffRepository {
  /** Whether the user is active platform staff. */
  isActiveStaff(userId: Uuid): Promise<boolean>;
}

/** A platform staff member, with the account they sign in with. */
export interface StaffMember {
  readonly userId: Uuid;
  readonly email: string;
  readonly name: string;
  readonly role: StaffRole;
  readonly isActive: boolean;
  readonly updatedAt: Date;
}

/** An account of the identity module, found by its address. */
export interface StaffAccount {
  readonly id: Uuid;
  readonly email: string;
  readonly name: string;
}

/**
 * The writes of one staff change: the row and its audit entry. Only the system role may write
 * `platform.platform_staff` (data model §3), so the platform CLI provides this.
 */
export interface StaffAdminTransaction {
  /** The account with this address, case ignored. */
  findAccount(email: string): Promise<StaffAccount | null>;
  find(userId: Uuid): Promise<StaffMember | null>;
  save(staff: {
    readonly userId: Uuid;
    readonly role: StaffRole;
    readonly isActive: boolean;
    readonly now: Date;
  }): Promise<void>;
  audit(entry: {
    readonly action: string;
    readonly userId: Uuid;
    readonly summary: AuditSummary;
    readonly occurredAt: Date;
  }): Promise<void>;
}

export interface StaffAdminRepository {
  /** Every staff member, revoked ones included, by address. */
  list(): Promise<readonly StaffMember[]>;
  transaction<T>(work: (transaction: StaffAdminTransaction) => Promise<T>): Promise<T>;
}
