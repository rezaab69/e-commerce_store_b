// The plan catalog (P7.1.1; BIL-001), managed by platform staff without a release: a change of
// price or entitlements is a new version of the plan's code, and a version never changes once it
// exists, because stores have subscribed to it. Only who may choose it changes: `public` plans are
// offered, `hidden` ones are given by staff, `legacy` ones only kept by the stores that have them.
import { Entitlements } from '@sb/contracts';
import {
  type AppError,
  appError,
  type Clock,
  type FieldIssue,
  isCurrencyCode,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { TRIAL_PLAN_CODE } from '../domain/trial.ts';
import type { EntitlementsService } from './entitlements-service.ts';

export type PlanVisibility = 'public' | 'hidden' | 'legacy';

export interface PlanRecord {
  readonly id: Uuid;
  readonly code: string;
  readonly name: string;
  readonly version: number;
  /** In minor units of `currencyCode`. */
  readonly priceMonthlyAmount: number;
  readonly priceAnnualAmount: number;
  readonly currencyCode: string;
  readonly entitlements: Entitlements;
  readonly visibility: PlanVisibility;
  readonly createdAt: Date;
}

export interface NewPlanVersion {
  readonly code: string;
  readonly name: string;
  readonly priceMonthlyAmount: number;
  readonly priceAnnualAmount: number;
  readonly currencyCode: string;
  readonly entitlements: unknown;
  readonly visibility: PlanVisibility;
}

/** Who changes the catalog, and why: both are kept in the audit log. */
export interface PlanOperator {
  /** The staff member's account; `null` for the command line, which names its operator. */
  readonly staffId: Uuid | null;
  readonly operator: string | null;
}

export interface PlanCatalogRepository {
  list(): Promise<readonly PlanRecord[]>;
  /**
   * Inserts the next version of the code, and makes every other version `legacy`; audited in the
   * same transaction. Concurrent publications of a code take their turns.
   */
  publish(plan: Omit<PlanRecord, 'id' | 'version'>, operator: PlanOperator): Promise<PlanRecord>;
  setVisibility(
    id: Uuid,
    visibility: PlanVisibility,
    operator: PlanOperator,
    now: Date,
  ): Promise<PlanRecord | null>;
}

const CODE = /^[a-z][a-z0-9_-]{1,39}$/;

function issuesOf(plan: NewPlanVersion): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (!CODE.test(plan.code)) {
    issues.push({
      path: 'code',
      code: 'invalid_format',
      message: 'A code is 2 to 40 lowercase letters, digits, hyphens and underscores.',
    });
  }
  if (plan.name.trim() === '' || plan.name.length > 60) {
    issues.push({ path: 'name', code: 'invalid', message: 'A name has 1 to 60 characters.' });
  }
  for (const path of ['priceMonthlyAmount', 'priceAnnualAmount'] as const) {
    if (!Number.isSafeInteger(plan[path]) || plan[path] < 0) {
      issues.push({ path, code: 'invalid', message: 'A price is a whole number of minor units.' });
    }
  }
  if (!isCurrencyCode(plan.currencyCode)) {
    issues.push({ path: 'currencyCode', code: 'invalid', message: 'An ISO 4217 currency.' });
  }
  const entitlements = Entitlements.safeParse(plan.entitlements);
  if (!entitlements.success) {
    issues.push(
      ...entitlements.error.issues.map((issue) => ({
        path: ['entitlements', ...issue.path.map(String)].join('.'),
        code: issue.code,
        message: issue.message,
      })),
    );
  }
  return issues;
}

export class PlanCatalog {
  readonly #repository: PlanCatalogRepository;
  readonly #clock: Clock;
  readonly #entitlements: Pick<EntitlementsService, 'invalidate'>;

  constructor(
    repository: PlanCatalogRepository,
    clock: Clock,
    entitlements: Pick<EntitlementsService, 'invalidate'>,
  ) {
    this.#repository = repository;
    this.#clock = clock;
    this.#entitlements = entitlements;
  }

  /** Every version of every plan, by code, the newest first. */
  list(): Promise<readonly PlanRecord[]> {
    return this.#repository.list();
  }

  /**
   * Publishes a new version of a plan, or a new plan. Stores keep the version they have; trials
   * start on the newest.
   */
  async publish(
    plan: NewPlanVersion,
    operator: PlanOperator,
  ): Promise<Result<PlanRecord, AppError>> {
    const issues = issuesOf(plan);
    if (issues.length > 0) return { ok: false, error: validationError(issues) };
    const published = await this.#repository.publish(
      {
        // Field by field: a caller may pass an earlier version, whose identifier must not come along.
        code: plan.code,
        name: plan.name.trim(),
        priceMonthlyAmount: plan.priceMonthlyAmount,
        priceAnnualAmount: plan.priceAnnualAmount,
        currencyCode: plan.currencyCode,
        visibility: plan.visibility,
        entitlements: Entitlements.parse(plan.entitlements),
        createdAt: this.#clock.now(),
      },
      operator,
    );
    await this.#entitlements.invalidate();
    return ok(published);
  }

  /** Offers, hides or retires a version. The newest version of the trials' plan cannot retire. */
  async setVisibility(
    id: Uuid,
    visibility: PlanVisibility,
    operator: PlanOperator,
  ): Promise<Result<PlanRecord, AppError>> {
    const plans = await this.#repository.list();
    const plan = plans.find((each) => each.id === id);
    if (plan === undefined) return { ok: false, error: notFoundError('Plan') };
    const others = plans.filter(
      (each) => each.code === plan.code && each.id !== id && each.visibility !== 'legacy',
    );
    if (visibility === 'legacy' && others.length === 0 && plan.code === TRIAL_PLAN_CODE) {
      return {
        ok: false,
        error: appError('conflict', 'New stores start their trial on this plan. Publish another.'),
      };
    }
    const changed = await this.#repository.setVisibility(
      id,
      visibility,
      operator,
      this.#clock.now(),
    );
    await this.#entitlements.invalidate();
    return changed === null ? { ok: false, error: notFoundError('Plan') } : ok(changed);
  }
}
