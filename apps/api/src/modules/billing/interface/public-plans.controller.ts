// The plans as everybody sees them on the platform's site (P7.9.1): the ones on offer, no others.
import { Controller, Inject } from '@nestjs/common';
import { listPublicPlans, type RouteReplyBody } from '@sb/contracts';

import { Endpoint } from '../../../runtime/http/endpoint.ts';
import { PlanCatalog } from '../application/plan-catalog.ts';
import { TRIAL_DAYS, TRIAL_PLAN_CODE } from '../domain/trial.ts';

@Controller()
export class PublicPlansController {
  readonly #plans: PlanCatalog;

  constructor(@Inject(PlanCatalog) plans: PlanCatalog) {
    this.#plans = plans;
  }

  @Endpoint(listPublicPlans)
  async list(): Promise<RouteReplyBody<typeof listPublicPlans, 200>> {
    const all = await this.#plans.list();
    const offered = all
      .filter(({ visibility }) => visibility === 'public')
      .sort((a, b) => (a.priceMonthlyAmount < b.priceMonthlyAmount ? -1 : 1));
    return {
      trialDays: TRIAL_DAYS,
      trialPlan: all.find(({ code }) => code === TRIAL_PLAN_CODE)?.name ?? TRIAL_PLAN_CODE,
      plans: offered.map((plan) => ({
        code: plan.code,
        name: plan.name,
        currency: plan.currencyCode,
        priceMonthly: plan.priceMonthlyAmount,
        priceAnnual: plan.priceAnnualAmount,
        entitlements: plan.entitlements,
      })),
    };
  }
}
