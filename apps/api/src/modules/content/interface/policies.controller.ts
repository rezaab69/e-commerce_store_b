// Policies in the Admin API (API design §10.2; CNT-005). The tenant interceptor admits the caller to
// the store, checks the permission and opens the store's unit of work.
import { Controller, Inject } from '@nestjs/common';
import {
  getPolicy,
  getPolicyTemplate,
  listPolicies,
  replacePolicy,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { PolicyUseCases } from '../application/policies.ts';
import type { Policy } from '../domain/policies.ts';

type PolicyBody = RouteReplyBody<typeof getPolicy, 200>;

function policyBody({ type, bodyHtml, version, updatedAt }: Policy): PolicyBody {
  return {
    type,
    bodyHtml,
    isWritten: bodyHtml !== '',
    version,
    updatedAt: updatedAt?.toISOString() ?? null,
  };
}

@Controller()
export class PoliciesController {
  readonly #useCases: PolicyUseCases;

  constructor(@Inject(PolicyUseCases) useCases: PolicyUseCases) {
    this.#useCases = useCases;
  }

  @Endpoint(listPolicies)
  async list(): Promise<RouteReplyBody<typeof listPolicies, 200>> {
    const policies = await this.#useCases.list();
    return {
      data: policies.map((policy) => {
        const { type, isWritten, updatedAt } = policyBody(policy);
        return { type, isWritten, updatedAt };
      }),
    };
  }

  @Endpoint(getPolicy)
  async get(@ContractInput() { params }: RouteInput<typeof getPolicy>): Promise<PolicyBody> {
    return policyBody(await this.#useCases.get(params.policyType));
  }

  @Endpoint(replacePolicy)
  async replace(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof replacePolicy>,
  ): Promise<PolicyBody> {
    const outcome = await this.#useCases.replace(params.policyType, expectedVersion, body.bodyHtml);
    if (outcome.kind === 'conflict') versionConflict(policyBody(outcome.current));
    const answer = policyBody(outcome.policy);
    noteAudit({ type: answer.type, isWritten: answer.isWritten });
    return answer;
  }

  @Endpoint(getPolicyTemplate)
  async template(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof getPolicyTemplate>,
  ): Promise<RouteReplyBody<typeof getPolicyTemplate, 200>> {
    const { policyType: type } = params;
    return { type, bodyHtml: await this.#useCases.template(store.storeId, type) };
  }
}
