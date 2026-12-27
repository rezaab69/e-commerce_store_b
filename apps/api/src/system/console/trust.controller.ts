// Visits to a store's admin (P7.4.4) and reports of abuse (P7.4.5).
import { Controller, Inject } from '@nestjs/common';
import {
  type AbuseReport,
  endImpersonation,
  fileAbuseReport,
  getAbuseReport,
  listAbuseReports,
  listImpersonations,
  resolveAbuseReport,
  type RouteInput,
  type RouteReplyBody,
  startImpersonation,
  takeAbuseReport,
} from '@sb/contracts';
import {
  appError,
  type Clock,
  encodeTypeId,
  err,
  ID_PREFIXES,
  type IdGenerator,
  notFoundError,
  ok,
  type Uuid,
  validationError,
} from '@sb/core';
import type { z } from 'zod';

import type { ApiEnv } from '../../env.ts';
import { ConsoleIdentity } from '../../modules/identity/index.ts';
import { StaffStoreActions } from '../../modules/tenancy/index.ts';
import type { ControlTransaction } from '../../runtime/database/control-transaction.ts';
import { ContractInput, CurrentStaff, Endpoint } from '../../runtime/http/endpoint.ts';
import { pageOf } from '../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../runtime/http/problem-filter.ts';
import type { StaffContext } from '../../runtime/tenant/staff-context.ts';
import { API_ENV, CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { AbuseReports, type ReportRecord } from './abuse-reports.ts';
import { ConsoleChanges } from './console-changes.ts';
import { ConsoleDirectory } from './console-directory.ts';
import { Oversight } from './oversight.ts';
import { moment, optionalUuidOf, positionOf, uuidOf } from './views.ts';

const ADMINS_ONLY = (what: string) =>
  appError('forbidden', `Only admins of the platform ${what}.`, { meta: { role: 'admin' } });

const DECIDED = appError('conflict', 'Somebody has decided this report already.');

function reportBody(report: ReportRecord): z.input<typeof AbuseReport> {
  const { createdAt, id, resolvedAt, store, ...rest } = report;
  return {
    ...rest,
    id: encodeTypeId(ID_PREFIXES.abuseReport, id),
    store: store === null ? null : { ...store, id: encodeTypeId(ID_PREFIXES.store, store.id) },
    resolvedAt: moment(resolvedAt),
    createdAt: createdAt.toISOString(),
  };
}

@Controller()
export class ConsoleTrustController {
  readonly #env: ApiEnv;
  readonly #identity: ConsoleIdentity;
  readonly #directory: ConsoleDirectory;
  readonly #oversight: Oversight;
  readonly #changes: ConsoleChanges;
  readonly #actions: StaffStoreActions;
  readonly #reports: AbuseReports;
  readonly #ids: IdGenerator;
  readonly #clock: Clock;

  constructor(
    @Inject(API_ENV) env: ApiEnv,
    @Inject(ConsoleIdentity) identity: ConsoleIdentity,
    @Inject(ConsoleDirectory) directory: ConsoleDirectory,
    @Inject(Oversight) oversight: Oversight,
    @Inject(ConsoleChanges) changes: ConsoleChanges,
    @Inject(StaffStoreActions) actions: StaffStoreActions,
    @Inject(AbuseReports) reports: AbuseReports,
    @Inject(ID_GENERATOR) ids: IdGenerator,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#env = env;
    this.#identity = identity;
    this.#directory = directory;
    this.#oversight = oversight;
    this.#changes = changes;
    this.#actions = actions;
    this.#reports = reports;
    this.#ids = ids;
    this.#clock = clock;
  }

  @Endpoint(listImpersonations)
  async visits(
    @ContractInput() { query }: RouteInput<typeof listImpersonations>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof listImpersonations, 200>> {
    const visits = await this.#oversight.visits({
      staffUserId: staff.role === 'admin' ? null : staff.userId,
      storeId: optionalUuidOf('store', query.storeId),
    });
    return {
      data: visits.map(({ createdAt, endedAt, expiresAt, id, storeId, ...visit }) => ({
        ...visit,
        id: encodeTypeId(ID_PREFIXES.impersonation, id),
        storeId: encodeTypeId(ID_PREFIXES.store, storeId),
        createdAt: createdAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
        endedAt: moment(endedAt),
      })),
    };
  }

  @Endpoint(startImpersonation)
  async startVisit(
    @ContractInput() { body }: RouteInput<typeof startImpersonation>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof startImpersonation, 201>> {
    const { elevated, minutes, reason } = body;
    if (elevated && staff.role !== 'admin') {
      throw new AppErrorException(ADMINS_ONLY('change something on a visit'));
    }
    const storeId = uuidOf('store', body.storeId, 'Store');
    if ((await this.#directory.store(storeId)) === null) {
      throw new AppErrorException(notFoundError('Store'));
    }
    const begun = await this.#identity.beginVisit({
      staffUserId: staff.userId,
      storeId,
      reason,
      minutes,
      elevated,
    });
    const { code, visit } = begun;
    // Without this entry the code is never told to anybody, and the visit never takes place.
    await this.#changes.onPlatform(staff, () =>
      Promise.resolve(
        ok({
          value: undefined,
          entry: {
            action: startImpersonation.audit,
            resourceId: visit.id,
            storeId,
            summary: { reason, minutes, elevated },
          },
        }),
      ),
    );
    return {
      id: encodeTypeId(ID_PREFIXES.impersonation, visit.id),
      // In the fragment, which browsers send to nobody.
      url: `${this.#env.ADMIN_URL.replace(/\/+$/, '')}/support#${code}`,
      expiresAt: visit.expiresAt.toISOString(),
    };
  }

  @Endpoint(endImpersonation)
  async endVisit(
    @ContractInput() { params }: RouteInput<typeof endImpersonation>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<void> {
    const id = uuidOf('impersonation', params.impersonationId, 'Visit');
    const visit = orProblem(
      await this.#identity.endVisit(id, staff.role === 'admin' ? null : staff.userId),
    );
    await this.#changes.onPlatform(staff, () =>
      Promise.resolve(
        ok({
          value: undefined,
          entry: { action: endImpersonation.audit, resourceId: id, storeId: visit.storeId },
        }),
      ),
    );
  }

  @Endpoint(listAbuseReports)
  async reports(
    @ContractInput() { query }: RouteInput<typeof listAbuseReports>,
  ): Promise<RouteReplyBody<typeof listAbuseReports, 200>> {
    const { limit, status } = query;
    const sort = `createdAt:${status}`;
    const rows = await this.#reports.list(status, positionOf(query.cursor, sort), limit + 1);
    const { data, page } = pageOf(rows, limit, sort, ({ createdAt, id }) => [
      createdAt.toISOString(),
      id,
    ]);
    return { data: data.map(reportBody), page };
  }

  @Endpoint(getAbuseReport)
  async report(
    @ContractInput() { params }: RouteInput<typeof getAbuseReport>,
  ): Promise<RouteReplyBody<typeof getAbuseReport, 200>> {
    return this.#body(uuidOf('abuseReport', params.reportId, 'Report'));
  }

  @Endpoint(fileAbuseReport)
  async fileReport(
    @ContractInput() { body }: RouteInput<typeof fileAbuseReport>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof fileAbuseReport, 201>> {
    const id = this.#ids.next();
    await this.#changes.onPlatform(staff, async (tx) => {
      const now = this.#clock.now();
      const storeId = await this.#reports.file(tx, {
        ...body,
        id,
        source: 'staff',
        filedBy: staff.userId,
        now,
      });
      return ok({
        value: undefined,
        entry: {
          action: fileAbuseReport.audit,
          resourceId: id,
          summary: { category: body.category, url: body.url },
          ...(storeId === null ? {} : { storeId }),
        },
      });
    });
    return this.#body(id);
  }

  @Endpoint(takeAbuseReport)
  async takeReport(
    @ContractInput() { params }: RouteInput<typeof takeAbuseReport>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof takeAbuseReport, 200>> {
    const id = uuidOf('abuseReport', params.reportId, 'Report');
    await this.#changes.onPlatform(staff, async (tx) => {
      const taken = await this.#reports.take(tx, id, staff.userId, this.#clock.now());
      return taken
        ? ok({ value: undefined, entry: { action: takeAbuseReport.audit, resourceId: id } })
        : err(notFoundError('Report'));
    });
    return this.#body(id);
  }

  @Endpoint(resolveAbuseReport)
  async resolveReport(
    @ContractInput() { body, params }: RouteInput<typeof resolveAbuseReport>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof resolveAbuseReport, 200>> {
    const { outcome, reason } = body;
    const id = uuidOf('abuseReport', params.reportId, 'Report');
    if (outcome === 'closed' && staff.role !== 'admin') {
      throw new AppErrorException(ADMINS_ONLY('close a store'));
    }
    const report = await this.#reports.find(id);
    if (report === null) throw new AppErrorException(notFoundError('Report'));
    const storeId = report.store?.id ?? null;
    const stops = outcome === 'suspended' || outcome === 'closed';
    if (stops && storeId === null) {
      throw new AppErrorException(
        validationError([
          { path: 'outcome', code: 'not_an_option', message: 'The report is about no store.' },
        ]),
      );
    }
    const entry = { resourceId: id, summary: { outcome, reason } };
    const decide = async (tx: ControlTransaction) => {
      const now = this.#clock.now();
      const decision = { outcome, resolution: reason, staffId: staff.userId, now };
      return (await this.#reports.resolve(tx, id, decision)) ? ok(undefined) : err(DECIDED);
    };
    if (!stops || storeId === null) {
      await this.#changes.onPlatform(staff, async (tx) => {
        const decided = await decide(tx);
        return decided.ok
          ? ok({
              value: undefined,
              entry: {
                ...entry,
                action: resolveAbuseReport.audit,
                ...(storeId === null ? {} : { storeId }),
              },
            })
          : decided;
      });
      return this.#body(id);
    }
    await this.#changes.inStore(
      staff,
      storeId,
      {
        action: outcome === 'closed' ? 'store.closed' : 'store.suspended',
        resourceId: storeId,
        summary: { reason },
      },
      async (tx) => {
        const decided = await decide(tx);
        if (!decided.ok) return decided;
        await this.#changes.record(tx, staff, {
          ...entry,
          action: resolveAbuseReport.audit,
          storeId,
        });
        return outcome === 'closed' ? this.#actions.close(storeId) : this.#actions.suspend(storeId);
      },
    );
    return this.#body(id);
  }

  async #body(id: Uuid): Promise<z.input<typeof AbuseReport>> {
    const report = await this.#reports.find(id);
    if (report === null) throw new AppErrorException(notFoundError('Report'));
    return reportBody(report);
  }
}
