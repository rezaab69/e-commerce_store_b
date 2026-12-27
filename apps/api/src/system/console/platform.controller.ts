// What admins manage of the platform itself: the theme catalog, flags and plans (P7.4.6), and what
// they oversee: the staff, the audit log and the figures (P7.4.7).
import { Controller, Inject } from '@nestjs/common';
import {
  getPlatformMetrics,
  listConsoleFlags,
  listConsolePlans,
  listConsoleThemes,
  listPlatformAuditLog,
  listPlatformStaff,
  publishConsolePlan,
  removeConsoleFlag,
  type RouteInput,
  type RouteReplyBody,
  setConsoleFlag,
  setPlanVisibility,
  setThemeStatus,
  setThemeVersionStatus,
} from '@sb/contracts';
import { type Clock, encodeTypeId, ID_PREFIXES, notFoundError, ok } from '@sb/core';

import { PlanCatalog, type PlanRecord } from '../../modules/billing/index.ts';
import { FlagAdmin, type FlagView } from '../../modules/platform/application/flag-admin.ts';
import { ContractInput, CurrentStaff, Endpoint } from '../../runtime/http/endpoint.ts';
import { pageOf } from '../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../runtime/http/problem-filter.ts';
import type { StaffContext } from '../../runtime/tenant/staff-context.ts';
import { CLOCK } from '../../runtime/tokens.ts';
import { ConsoleChanges } from './console-changes.ts';
import { Oversight } from './oversight.ts';
import { ThemeShelf } from './theme-shelf.ts';
import { moment, optionalUuidOf, positionOf, uuidOf } from './views.ts';

const DAY_MS = 86_400_000;
const AUDIT_SORT = 'occurredAt:desc';

type FlagBody = RouteReplyBody<typeof setConsoleFlag, 200>;
type PlanBody = RouteReplyBody<typeof setPlanVisibility, 200>;

function flagBody({ rules, updatedAt, ...flag }: FlagView): FlagBody {
  const read = rules === 'invalid' ? null : rules;
  return {
    ...flag,
    isBroken: rules === 'invalid',
    rules:
      read === null
        ? null
        : {
            ...(read.percentage === undefined ? {} : { percentage: read.percentage }),
            ...(read.staff === undefined ? {} : { staff: read.staff }),
            ...(read.stores === undefined
              ? {}
              : { stores: read.stores.map((id) => encodeTypeId(ID_PREFIXES.store, id)) }),
          },
    updatedAt: updatedAt.toISOString(),
  };
}

const planBody = (plan: PlanRecord): PlanBody => ({
  id: encodeTypeId(ID_PREFIXES.plan, plan.id),
  code: plan.code,
  name: plan.name,
  version: plan.version,
  currency: plan.currencyCode,
  priceMonthly: plan.priceMonthlyAmount,
  priceAnnual: plan.priceAnnualAmount,
  entitlements: plan.entitlements,
  visibility: plan.visibility,
  createdAt: plan.createdAt.toISOString(),
});

@Controller()
export class ConsolePlatformController {
  readonly #shelf: ThemeShelf;
  readonly #flags: FlagAdmin;
  readonly #plans: PlanCatalog;
  readonly #oversight: Oversight;
  readonly #changes: ConsoleChanges;
  readonly #clock: Clock;

  constructor(
    @Inject(ThemeShelf) shelf: ThemeShelf,
    @Inject(FlagAdmin) flags: FlagAdmin,
    @Inject(PlanCatalog) plans: PlanCatalog,
    @Inject(Oversight) oversight: Oversight,
    @Inject(ConsoleChanges) changes: ConsoleChanges,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#shelf = shelf;
    this.#flags = flags;
    this.#plans = plans;
    this.#oversight = oversight;
    this.#changes = changes;
    this.#clock = clock;
  }

  @Endpoint(listConsoleThemes)
  async themes(): Promise<RouteReplyBody<typeof listConsoleThemes, 200>> {
    return {
      data: (await this.#shelf.list()).map(({ id, versions, ...theme }) => ({
        ...theme,
        id: encodeTypeId(ID_PREFIXES.theme, id),
        versions: versions.map(({ releasedAt, ...version }) => ({
          ...version,
          releasedAt: releasedAt.toISOString(),
        })),
      })),
    };
  }

  @Endpoint(setThemeStatus)
  async themeStatus(
    @ContractInput() { body, params }: RouteInput<typeof setThemeStatus>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<void> {
    const id = uuidOf('theme', params.themeId, 'Theme');
    const { reason, status } = body;
    await this.#changes.onPlatform(staff, async (tx) => {
      const slug = await this.#shelf.setStatus(tx, id, status, this.#clock.now());
      return slug.ok
        ? ok({
            value: undefined,
            entry: {
              action: setThemeStatus.audit,
              resourceId: id,
              summary: { theme: slug.value, status, reason },
            },
          })
        : slug;
    });
  }

  @Endpoint(setThemeVersionStatus)
  async themeVersionStatus(
    @ContractInput() { body, params }: RouteInput<typeof setThemeVersionStatus>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<void> {
    const id = uuidOf('theme', params.themeId, 'Theme');
    const { reason, status } = body;
    const { version } = params;
    await this.#changes.onPlatform(staff, async (tx) => {
      const slug = await this.#shelf.setVersionStatus(tx, id, version, status);
      return slug.ok
        ? ok({
            value: undefined,
            entry: {
              action: setThemeVersionStatus.audit,
              resourceId: id,
              summary: { theme: slug.value, version, status, reason },
            },
          })
        : slug;
    });
  }

  @Endpoint(listConsoleFlags)
  async flags(): Promise<RouteReplyBody<typeof listConsoleFlags, 200>> {
    return { data: (await this.#flags.list()).map(flagBody) };
  }

  @Endpoint(setConsoleFlag)
  async setFlag(
    @ContractInput() { body, params }: RouteInput<typeof setConsoleFlag>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof setConsoleFlag, 200>> {
    const { description, enabled, rules } = body;
    const changed = await this.#flags.set({
      key: params.key,
      description,
      enabled,
      rules:
        rules === null
          ? null
          : {
              ...(rules.percentage === undefined ? {} : { percentage: rules.percentage }),
              ...(rules.staff === undefined ? {} : { staff: rules.staff }),
              ...(rules.stores === undefined
                ? {}
                : { stores: rules.stores.map((id) => uuidOf('store', id, 'Store')) }),
            },
      operator: { staffId: staff.userId },
    });
    return flagBody(orProblem(changed));
  }

  @Endpoint(removeConsoleFlag)
  async removeFlag(
    @ContractInput() { params }: RouteInput<typeof removeConsoleFlag>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<void> {
    if (!(await this.#flags.remove(params.key, { staffId: staff.userId }))) {
      throw new AppErrorException(notFoundError('Flag'));
    }
  }

  @Endpoint(listConsolePlans)
  async plans(): Promise<RouteReplyBody<typeof listConsolePlans, 200>> {
    return { data: (await this.#plans.list()).map(planBody) };
  }

  @Endpoint(publishConsolePlan)
  async publishPlan(
    @ContractInput() { body }: RouteInput<typeof publishConsolePlan>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof publishConsolePlan, 201>> {
    const { currency, priceAnnual, priceMonthly, ...plan } = body;
    const published = await this.#plans.publish(
      {
        ...plan,
        currencyCode: currency,
        priceMonthlyAmount: priceMonthly,
        priceAnnualAmount: priceAnnual,
      },
      { staffId: staff.userId, operator: null },
    );
    return planBody(orProblem(published));
  }

  @Endpoint(setPlanVisibility)
  async planVisibility(
    @ContractInput() { body, params }: RouteInput<typeof setPlanVisibility>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof setPlanVisibility, 200>> {
    const id = uuidOf('plan', params.planId, 'Plan');
    const operator = { staffId: staff.userId, operator: null };
    return planBody(orProblem(await this.#plans.setVisibility(id, body.visibility, operator)));
  }

  @Endpoint(listPlatformStaff)
  async staff(): Promise<RouteReplyBody<typeof listPlatformStaff, 200>> {
    return {
      data: (await this.#oversight.staff()).map(({ updatedAt, userId, ...member }) => ({
        ...member,
        userId: encodeTypeId(ID_PREFIXES.user, userId),
        updatedAt: updatedAt.toISOString(),
      })),
    };
  }

  @Endpoint(listPlatformAuditLog)
  async auditLog(
    @ContractInput() { query }: RouteInput<typeof listPlatformAuditLog>,
  ): Promise<RouteReplyBody<typeof listPlatformAuditLog, 200>> {
    const { limit, staffOnly } = query;
    const rows = await this.#oversight.auditLog(
      {
        storeId: optionalUuidOf('store', query.storeId),
        actorId: optionalUuidOf('user', query.actorId),
        staffOnly,
      },
      positionOf(query.cursor, AUDIT_SORT),
      limit + 1,
    );
    const { data, page } = pageOf(rows, limit, AUDIT_SORT, ({ id, occurredAt }) => [
      occurredAt.toISOString(),
      id,
    ]);
    return {
      data: data.map(({ id, occurredAt, storeId, ...entry }) => ({
        ...entry,
        id: encodeTypeId(ID_PREFIXES.auditEntry, id),
        occurredAt: occurredAt.toISOString(),
        storeId: storeId === null ? null : encodeTypeId(ID_PREFIXES.store, storeId),
      })),
      page,
    };
  }

  @Endpoint(getPlatformMetrics)
  async metrics(
    @ContractInput() { query }: RouteInput<typeof getPlatformMetrics>,
  ): Promise<RouteReplyBody<typeof getPlatformMetrics, 200>> {
    const from = new Date(this.#clock.now().getTime() - (query.days - 1) * DAY_MS);
    const { series, updatedAt } = await this.#oversight.metrics(from.toISOString().slice(0, 10));
    return {
      updatedAt: moment(updatedAt),
      series: series.map(({ points, ...one }) => ({ ...one, points: [...points] })),
    };
  }
}
