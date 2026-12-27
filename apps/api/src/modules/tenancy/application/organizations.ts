// Organizations (TEN-001): one is created with every account, owned by it; members see it, and
// owners and admins manage it. An organization the caller does not belong to is `not_found`,
// exactly like one that does not exist (API design §7).
import {
  type AppError,
  appError,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';
import { storeProfileIssues } from '../domain/store-profile.ts';
import type {
  Organization,
  OrganizationChanges,
  OrganizationRole,
  TenancyDependencies,
} from './ports.ts';

/** Far more than anyone belongs to; the list is not paginated yet (P1.6.4). */
export const LIST_LIMIT = 100;

export const ORGANIZATION_NOT_FOUND = notFoundError('Organization');

export function canManage(role: OrganizationRole): boolean {
  return role === 'owner' || role === 'admin';
}

export function forbidden(action: string): AppError {
  return appError('forbidden', `Only owners and admins of the organization can ${action}.`);
}

export type OrganizationWithRole = Organization & { readonly role: OrganizationRole };

export class CreateAccountOrganization {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /** In sign-up's transaction (P1.2.2): the account and its organization exist together. */
  async execute(
    transaction: ControlTransaction,
    account: {
      readonly userId: Uuid;
      readonly email: string;
      readonly name: string;
      readonly now: Date;
    },
  ): Promise<void> {
    const id = this.#deps.ids.next();
    await this.#deps.store.join(transaction, async ({ organizations, members }) => {
      await organizations.insert({
        id,
        name: account.name,
        billingEmail: account.email,
        countryCode: null,
        status: 'active',
        mfaRequired: false,
        createdAt: account.now,
        ownerUserId: account.userId,
        now: account.now,
      });
      await members.add({
        organizationId: id,
        userId: account.userId,
        role: 'owner',
        now: account.now,
      });
    });
  }
}

export class ListOrganizations {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  execute(userId: Uuid): Promise<readonly OrganizationWithRole[]> {
    return this.#deps.store.transaction(({ organizations }) =>
      organizations.listForUser(userId, LIST_LIMIT),
    );
  }
}

/** `403`, in every place of an organization that requires a second factor of its people. */
export const MFA_ENROLLMENT_REQUIRED = appError(
  'mfa_enrollment_required',
  'This organization requires two-step sign-in. Set it up for your account first.',
);

/** What is known of the person beside who they are. */
export interface AccountProof {
  readonly userId: Uuid;
  readonly hasSecondFactor: boolean;
}

export class AdmitToOrganization {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /** Whether the person's sign-in is what the organization asks for; not whether they belong. */
  async execute(user: AccountProof, organizationId: Uuid): Promise<Result<void, AppError>> {
    if (user.hasSecondFactor) return ok(undefined);
    const refused = await this.#deps.store.transaction(async ({ organizations, members }) => {
      if ((await members.roleOf(organizationId, user.userId)) === null) return false;
      return (await organizations.find(organizationId))?.mfaRequired === true;
    });
    return refused ? { ok: false, error: MFA_ENROLLMENT_REQUIRED } : ok(undefined);
  }
}

export class GetOrganization {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  execute(userId: Uuid, organizationId: Uuid): Promise<Result<OrganizationWithRole, AppError>> {
    return this.#deps.store.transaction(async ({ organizations, members }) => {
      const role = await members.roleOf(organizationId, userId);
      const organization = role === null ? null : await organizations.find(organizationId);
      if (role === null || organization === null) {
        return { ok: false, error: ORGANIZATION_NOT_FOUND };
      }
      return ok({ ...organization, role });
    });
  }
}

export class UpdateOrganization {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  async execute(
    userId: Uuid,
    organizationId: Uuid,
    input: OrganizationChanges,
  ): Promise<Result<OrganizationWithRole, AppError>> {
    const changes: OrganizationChanges = {
      ...input,
      ...(input.name === undefined ? {} : { name: input.name.trim() }),
    };
    const issues = storeProfileIssues({
      name: changes.name,
      countryCode: changes.countryCode ?? undefined,
    });
    const now = this.#deps.clock.now();
    return this.#deps.store.transaction(async ({ organizations, members, audit }) => {
      const role = await members.roleOf(organizationId, userId);
      if (role === null) return { ok: false, error: ORGANIZATION_NOT_FOUND };
      if (!canManage(role)) return { ok: false, error: forbidden('change it') };
      if (issues.length > 0) return { ok: false, error: validationError(issues) };
      await organizations.update(organizationId, changes, now);
      await audit.record({
        action: 'organization.updated',
        userId,
        organizationId,
        storeId: null,
        resourceId: organizationId,
        summary: { fields: Object.keys(input).sort() },
        occurredAt: now,
      });
      const organization = await organizations.find(organizationId);
      if (organization === null) return { ok: false, error: ORGANIZATION_NOT_FOUND };
      return ok({ ...organization, role });
    });
  }
}
