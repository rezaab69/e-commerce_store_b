// What the platform module's use cases need from the outside world.
import type { Uuid } from '@sb/core';

import type { AuditSummary } from '../../../runtime/audit/audit-log.ts';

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
