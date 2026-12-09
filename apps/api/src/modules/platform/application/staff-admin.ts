// Platform staff administration (security §13; P1-WP9): grants a role to an existing account,
// changes it, and revokes it. Each change is audited in its transaction, and then every process
// drops its cached answer for that user (`STAFF_TOPIC`), so staff-only flags follow at once. A
// revoked member keeps their row, inactive, so that the audit trail keeps pointing at it.
import {
  type AppError,
  type Clock,
  notFoundError,
  ok,
  type Result,
  validationError,
} from '@sb/core';

import { isStaffRole, STAFF_ROLES } from '../domain/staff-roles.ts';
import { STAFF_TOPIC } from './feature-flags.ts';
import type { StaffAdminRepository, StaffMember } from './ports.ts';

/** Tells every process to drop its cached entry `key` of `topic`. */
type Publish = (topic: string, key: string) => Promise<void>;

interface StaffChange {
  readonly email: string;
  /** Who made the change, for the audit log. */
  readonly operator: string;
}

export class StaffAdmin {
  readonly #repository: StaffAdminRepository;
  readonly #clock: Clock;
  readonly #publish: Publish;

  constructor(repository: StaffAdminRepository, clock: Clock, publish: Publish) {
    this.#repository = repository;
    this.#clock = clock;
    this.#publish = publish;
  }

  list(): Promise<readonly StaffMember[]> {
    return this.#repository.list();
  }

  /** Makes the account active staff with `role`: new staff, a new role, or access again. */
  async grant(
    change: StaffChange & { readonly role: string },
  ): Promise<Result<StaffMember, AppError>> {
    const { role } = change;
    if (!isStaffRole(role)) {
      return {
        ok: false,
        error: validationError([
          {
            path: 'role',
            code: 'unknown_role',
            message: `The role must be one of ${STAFF_ROLES.join(', ')}.`,
          },
        ]),
      };
    }
    const now = this.#clock.now();
    const outcome = await this.#repository.transaction(async (tx) => {
      const account = await tx.findAccount(change.email);
      if (account === null) return { changed: false, result: accountNotFound() } as const;
      const existing = await tx.find(account.id);
      if (existing?.isActive === true && existing.role === role) {
        return { changed: false, result: ok(existing) } as const;
      }
      await tx.save({ userId: account.id, role, isActive: true, now });
      const changingRole = existing?.isActive === true;
      await tx.audit({
        action: changingRole ? 'platform_staff.role_changed' : 'platform_staff.granted',
        userId: account.id,
        summary: {
          email: account.email,
          role,
          ...(changingRole ? { previousRole: existing.role } : {}),
          operator: change.operator,
        },
        occurredAt: now,
      });
      const member: StaffMember = {
        userId: account.id,
        email: account.email,
        name: account.name,
        role,
        isActive: true,
        updatedAt: now,
      };
      return { changed: true, result: ok(member) } as const;
    });
    if (outcome.changed) await this.#publish(STAFF_TOPIC, outcome.result.value.userId);
    return outcome.result;
  }

  /** Ends the account's staff access; its role is kept on the inactive row. */
  async revoke(change: StaffChange): Promise<Result<StaffMember, AppError>> {
    const now = this.#clock.now();
    const outcome = await this.#repository.transaction(async (tx) => {
      const account = await tx.findAccount(change.email);
      if (account === null) return { changed: false, result: accountNotFound() } as const;
      const existing = await tx.find(account.id);
      if (existing === null) {
        return {
          changed: false,
          result: { ok: false, error: notFoundError('Platform staff member') },
        } as const;
      }
      if (!existing.isActive) return { changed: false, result: ok(existing) } as const;
      await tx.save({ userId: account.id, role: existing.role, isActive: false, now });
      await tx.audit({
        action: 'platform_staff.revoked',
        userId: account.id,
        summary: { email: account.email, role: existing.role, operator: change.operator },
        occurredAt: now,
      });
      return {
        changed: true,
        result: ok({ ...existing, isActive: false, updatedAt: now }),
      } as const;
    });
    if (outcome.changed) await this.#publish(STAFF_TOPIC, outcome.result.value.userId);
    return outcome.result;
  }
}

function accountNotFound(): Result<never, AppError> {
  return { ok: false, error: notFoundError('Account') };
}
