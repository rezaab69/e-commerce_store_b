// The console's organizations, stores and users, and what staff do to them (P7.4.2, P7.4.3).
import { Controller, Inject } from '@nestjs/common';
import {
  closeConsoleStore,
  extendTrial,
  getConsoleOrganization,
  getConsoleStore,
  getConsoleUser,
  grantCredit,
  listConsoleOrganizations,
  listConsoleStores,
  listConsoleUsers,
  reinstateConsoleStore,
  removeEntitlementOverride,
  resetUserMfa,
  type RouteInput,
  type RouteReplyBody,
  setEntitlementOverride,
  suspendConsoleStore,
} from '@sb/contracts';
import {
  type AppError,
  appError,
  encodeTypeId,
  ID_PREFIXES,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import { EntitlementsService, StaffBilling, UsageMeters } from '../../modules/billing/index.ts';
import { StaffStoreActions } from '../../modules/tenancy/index.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { ContractInput, CurrentStaff, Endpoint } from '../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../runtime/http/problem-filter.ts';
import type { StaffContext } from '../../runtime/tenant/staff-context.ts';
import { SecondFactorReset } from '../second-factor-reset.ts';
import { ConsoleChanges } from './console-changes.ts';
import { ConsoleDirectory } from './console-directory.ts';
import { moment, organizationRow, personBody, storeRow, userRow, uuidOf } from './views.ts';

const found = <T>(value: T | null, what: string): T => {
  if (value === null) throw new AppErrorException(notFoundError(what));
  return value;
};

const STAFF_ACCOUNT = appError(
  'conflict',
  'This is the account of platform staff: an operator resets it at a terminal.',
  { meta: { reason: 'platform_staff' } },
);

@Controller()
export class ConsoleCustomersController {
  readonly #directory: ConsoleDirectory;
  readonly #changes: ConsoleChanges;
  readonly #actions: StaffStoreActions;
  readonly #billing: StaffBilling;
  readonly #entitlements: EntitlementsService;
  readonly #meters: UsageMeters;
  readonly #units: UnitOfWork;
  readonly #factors: SecondFactorReset;

  constructor(
    @Inject(ConsoleDirectory) directory: ConsoleDirectory,
    @Inject(ConsoleChanges) changes: ConsoleChanges,
    @Inject(StaffStoreActions) actions: StaffStoreActions,
    @Inject(StaffBilling) billing: StaffBilling,
    @Inject(EntitlementsService) entitlements: EntitlementsService,
    @Inject(UsageMeters) meters: UsageMeters,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(SecondFactorReset) factors: SecondFactorReset,
  ) {
    this.#directory = directory;
    this.#changes = changes;
    this.#actions = actions;
    this.#billing = billing;
    this.#entitlements = entitlements;
    this.#meters = meters;
    this.#units = units;
    this.#factors = factors;
  }

  @Endpoint(listConsoleOrganizations)
  async organizations(
    @ContractInput() { query }: RouteInput<typeof listConsoleOrganizations>,
  ): Promise<RouteReplyBody<typeof listConsoleOrganizations, 200>> {
    return { data: (await this.#directory.organizations(query.q)).map(organizationRow) };
  }

  @Endpoint(getConsoleOrganization)
  async organization(
    @ContractInput() { params }: RouteInput<typeof getConsoleOrganization>,
  ): Promise<RouteReplyBody<typeof getConsoleOrganization, 200>> {
    const id = uuidOf('organization', params.orgId, 'Organization');
    const { credits, members, stores, ...organization } = found(
      await this.#directory.organization(id),
      'Organization',
    );
    return {
      ...organizationRow(organization),
      billingEmail: organization.billingEmail,
      countryCode: organization.countryCode,
      mfaRequired: organization.mfaRequired,
      members: members.map(personBody),
      stores: stores.map(storeRow),
      credits: [...credits],
    };
  }

  @Endpoint(grantCredit)
  async grantCredit(
    @ContractInput() { body, params }: RouteInput<typeof grantCredit>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<void> {
    const organizationId = uuidOf('organization', params.orgId, 'Organization');
    found(await this.#directory.organization(organizationId), 'Organization');
    const { amount, currency, reason, requestId } = body;
    await this.#changes.onPlatform(staff, async (tx) => {
      const granted = await this.#billing.grantCredit(tx, {
        // Verified boundary: the contract takes a UUID.
        requestId: requestId as Uuid,
        organizationId,
        amount,
        currencyCode: currency,
        reason,
      });
      if (!granted.ok) return granted;
      return ok({
        value: undefined,
        entry: granted.value
          ? {
              action: grantCredit.audit,
              resourceId: organizationId,
              organizationId,
              summary: { amount, currency, reason },
            }
          : null,
      });
    });
  }

  @Endpoint(listConsoleStores)
  async stores(
    @ContractInput() { query }: RouteInput<typeof listConsoleStores>,
  ): Promise<RouteReplyBody<typeof listConsoleStores, 200>> {
    return { data: (await this.#directory.stores(query.q, query.status)).map(storeRow) };
  }

  @Endpoint(getConsoleStore)
  async store(
    @ContractInput() { params }: RouteInput<typeof getConsoleStore>,
  ): Promise<RouteReplyBody<typeof getConsoleStore, 200>> {
    const storeId = uuidOf('store', params.storeId, 'Store');
    const store = found(await this.#directory.store(storeId), 'Store');
    const { subscription } = store;
    const meters = await this.#units.run(
      { storeId, actor: { kind: 'system', task: 'platform_console' } },
      () => this.#meters.read(storeId),
    );
    return {
      ...storeRow(store),
      organizationId: encodeTypeId(ID_PREFIXES.organization, store.organizationId),
      organizationStatus: store.organizationStatus,
      ownerEmail: store.ownerEmail,
      statusChangedAt: store.statusChangedAt.toISOString(),
      suspendedBy: store.suspendedBy,
      countryCode: store.countryCode,
      currencyCode: store.currencyCode,
      timezone: store.timezone,
      defaultLocale: store.defaultLocale,
      launchedAt: moment(store.launchedAt),
      closedAt: moment(store.closedAt),
      deletesAt: moment(store.deletesAt),
      subscription:
        subscription === null
          ? null
          : {
              ...subscription,
              trialEndsAt: moment(subscription.trialEndsAt),
              currentPeriodEnd: moment(subscription.currentPeriodEnd),
            },
      invoices: store.invoices.map(({ issuedAt, paidAt, ...invoice }) => ({
        ...invoice,
        issuedAt: issuedAt.toISOString(),
        paidAt: moment(paidAt),
      })),
      domains: [...store.domains],
      meters: meters.map(({ entitlement, limit, used }) => ({ entitlement, limit, used })),
      entitlements: (await this.#entitlements.forStore(storeId)).values,
      overrides: store.overrides.map(({ expiresAt, ...override }) => ({
        ...override,
        expiresAt: moment(expiresAt),
      })),
      staff: store.staff.map(personBody),
    };
  }

  @Endpoint(suspendConsoleStore)
  suspend(
    @ContractInput() { body, params }: RouteInput<typeof suspendConsoleStore>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<void> {
    return this.#onStore(staff, params.storeId, suspendConsoleStore.audit, body.reason, (id) =>
      this.#actions.suspend(id),
    );
  }

  @Endpoint(reinstateConsoleStore)
  reinstate(
    @ContractInput() { body, params }: RouteInput<typeof reinstateConsoleStore>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<void> {
    return this.#onStore(staff, params.storeId, reinstateConsoleStore.audit, body.reason, (id) =>
      this.#actions.reinstate(id),
    );
  }

  @Endpoint(closeConsoleStore)
  close(
    @ContractInput() { body, params }: RouteInput<typeof closeConsoleStore>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<void> {
    return this.#onStore(staff, params.storeId, closeConsoleStore.audit, body.reason, (id) =>
      this.#actions.close(id),
    );
  }

  @Endpoint(extendTrial)
  async extendTrial(
    @ContractInput() { body, params }: RouteInput<typeof extendTrial>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof extendTrial, 200>> {
    const storeId = uuidOf('store', params.storeId, 'Store');
    const { days, reason } = body;
    const { trialEndsAt } = await this.#changes.inStore(
      staff,
      storeId,
      { action: extendTrial.audit, resourceId: storeId, summary: { days, reason } },
      () => this.#billing.extendTrial(storeId, days),
    );
    return { trialEndsAt: trialEndsAt.toISOString() };
  }

  @Endpoint(setEntitlementOverride)
  async setOverride(
    @ContractInput() { body, params }: RouteInput<typeof setEntitlementOverride>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<void> {
    const storeId = uuidOf('store', params.storeId, 'Store');
    const { expiresAt, reason, value } = body;
    await this.#changes.inStore(
      staff,
      storeId,
      {
        action: setEntitlementOverride.audit,
        resourceId: storeId,
        summary: { key: params.key, value, expiresAt, reason },
      },
      (tx) =>
        this.#billing.setOverride(tx, {
          storeId,
          key: params.key,
          value,
          reason,
          expiresAt: expiresAt === null ? null : new Date(expiresAt),
          staffId: staff.userId,
        }),
    );
    await this.#entitlements.invalidate(storeId);
  }

  @Endpoint(removeEntitlementOverride)
  async removeOverride(
    @ContractInput() { body, params }: RouteInput<typeof removeEntitlementOverride>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<void> {
    const storeId = uuidOf('store', params.storeId, 'Store');
    await this.#changes.inStore(
      staff,
      storeId,
      {
        action: removeEntitlementOverride.audit,
        resourceId: storeId,
        summary: { key: params.key, reason: body.reason },
      },
      (tx) => this.#billing.removeOverride(tx, storeId, params.key),
    );
    await this.#entitlements.invalidate(storeId);
  }

  @Endpoint(listConsoleUsers)
  async users(
    @ContractInput() { query }: RouteInput<typeof listConsoleUsers>,
  ): Promise<RouteReplyBody<typeof listConsoleUsers, 200>> {
    return { data: (await this.#directory.users(query.q)).map(userRow) };
  }

  @Endpoint(getConsoleUser)
  async user(
    @ContractInput() { params }: RouteInput<typeof getConsoleUser>,
  ): Promise<RouteReplyBody<typeof getConsoleUser, 200>> {
    const user = found(await this.#directory.user(uuidOf('user', params.userId, 'User')), 'User');
    return {
      ...userRow(user),
      emailVerified: user.emailVerified,
      hasMfa: user.hasMfa,
      platformRole: user.platformRole,
      sessions: user.sessions,
      organizations: user.organizations.map(({ id, ...organization }) => ({
        ...organization,
        id: encodeTypeId(ID_PREFIXES.organization, id),
      })),
      stores: user.stores.map(({ id, ...store }) => ({
        ...store,
        id: encodeTypeId(ID_PREFIXES.store, id),
      })),
    };
  }

  @Endpoint(resetUserMfa)
  async resetMfa(
    @ContractInput() { body, params }: RouteInput<typeof resetUserMfa>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<void> {
    const userId = uuidOf('user', params.userId, 'User');
    const user = found(await this.#directory.user(userId), 'User');
    // Otherwise one of the staff could take another's place with their password.
    if (user.platformRole !== null) throw new AppErrorException(STAFF_ACCOUNT);
    orProblem(
      await this.#factors.reset({
        account: { userId },
        reason: body.reason,
        operator: { staffId: staff.userId },
      }),
    );
  }

  async #onStore(
    staff: StaffContext,
    storeId: string,
    action: string,
    reason: string,
    act: (storeId: Uuid) => Promise<Result<unknown, AppError>>,
  ): Promise<void> {
    const id = uuidOf('store', storeId, 'Store');
    await this.#changes.inStore(staff, id, { action, resourceId: id, summary: { reason } }, () =>
      act(id),
    );
  }
}
