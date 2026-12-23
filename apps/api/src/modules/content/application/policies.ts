// The policy use cases (CNT-005; API design §10.2). They run in the store's unit of work, which the
// tenant interceptor opened after checking `content:read` or `content:write`. A change is sanitized
// and records `policy.updated` in the same unit, which tells the storefront's caches to drop it.
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import {
  hasText,
  type Policy,
  POLICY_TYPES,
  type PolicyType,
  UNSAVED_VERSION,
  unsavedPolicy,
} from '../domain/policies.ts';
import { type PolicyBusiness, policyTemplate } from './policy-template.ts';

export interface PolicyRepository {
  /** Those that were saved, in no particular order. */
  list(): Promise<readonly Policy[]>;
  find(type: PolicyType): Promise<Policy | null>;
  /** The first save; `null` when somebody saved it meanwhile. */
  insert(
    id: Uuid,
    policy: Pick<Policy, 'type' | 'bodyHtml' | 'version'>,
    now: Date,
  ): Promise<Uuid | null>;
  /** The identifier of the policy; `null` when its version is not `expectedVersion`. */
  update(
    type: PolicyType,
    bodyHtml: string,
    expectedVersion: number,
    now: Date,
  ): Promise<Uuid | null>;
}

export interface PolicyDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** The repository of the open unit's store. */
  readonly policies: () => PolicyRepository;
  readonly richText: { sanitize(html: string): string };
  readonly events: {
    updated(policy: { readonly id: Uuid; readonly type: PolicyType }, now: Date): Promise<void>;
  };
  readonly business: (storeId: Uuid) => Promise<PolicyBusiness>;
}

export type PolicyChange =
  | { readonly kind: 'changed'; readonly policy: Policy }
  | { readonly kind: 'conflict'; readonly current: Policy };

export class PolicyUseCases {
  readonly #deps: PolicyDependencies;

  constructor(deps: PolicyDependencies) {
    this.#deps = deps;
  }

  /** Every type, saved or not. */
  async list(): Promise<readonly Policy[]> {
    const saved = await this.#deps.policies().list();
    return POLICY_TYPES.map(
      (type) => saved.find((policy) => policy.type === type) ?? unsavedPolicy(type),
    );
  }

  async get(type: PolicyType): Promise<Policy> {
    return (await this.#deps.policies().find(type)) ?? unsavedPolicy(type);
  }

  async replace(type: PolicyType, expectedVersion: number, html: string): Promise<PolicyChange> {
    const { clock, ids, events } = this.#deps;
    const repository = this.#deps.policies();
    const sanitized = this.#deps.richText.sanitize(html);
    const bodyHtml = hasText(sanitized) ? sanitized : '';
    const now = clock.now();
    const version = expectedVersion + 1;
    const id =
      expectedVersion === UNSAVED_VERSION
        ? await repository.insert(ids.next(), { type, bodyHtml, version }, now)
        : await repository.update(type, bodyHtml, expectedVersion, now);
    if (id === null) return { kind: 'conflict', current: await this.get(type) };
    await events.updated({ id, type }, now);
    return { kind: 'changed', policy: { type, bodyHtml, version, updatedAt: now } };
  }

  /** The text to begin with; nothing is saved. */
  async template(storeId: Uuid, type: PolicyType): Promise<string> {
    return policyTemplate(type, await this.#deps.business(storeId));
  }
}

/** The policies as shoppers see them, in the open unit of the store: those with text. */
export class ShownPolicies {
  readonly #policies: PolicyDependencies['policies'];

  constructor(policies: PolicyDependencies['policies']) {
    this.#policies = policies;
  }

  async types(): Promise<readonly PolicyType[]> {
    const saved = await this.#policies().list();
    return POLICY_TYPES.filter((type) =>
      saved.some((policy) => policy.type === type && policy.bodyHtml !== ''),
    );
  }

  async get(type: PolicyType): Promise<(Policy & { readonly updatedAt: Date }) | null> {
    const policy = await this.#policies().find(type);
    if (policy === null || policy.bodyHtml === '' || policy.updatedAt === null) return null;
    return { ...policy, updatedAt: policy.updatedAt };
  }
}
