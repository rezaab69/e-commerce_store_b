// The adapter of `FeatureFlags` over the OpenFeature API (tech stack: OpenFeature server SDK). The
// API is a process-wide singleton, so each instance registers its provider under a domain of its
// own and leaves it to the no-op provider when the application shuts down.
import type { OnApplicationShutdown } from '@nestjs/common';
import {
  type Client,
  type EvaluationContext,
  NOOP_PROVIDER,
  OpenFeature,
  type Provider,
} from '@openfeature/server-sdk';
import type { Clock, Uuid } from '@sb/core';

import { EVERY_KEY } from '../../../runtime/cache/cache-invalidation.ts';
import { ExpiringCache } from '../../../runtime/cache/expiring-cache.ts';
import { type FeatureFlags, type FlagContext, STAFF_TOPIC } from '../application/feature-flags.ts';
import type { FlagDefinitions, Subscriptions } from '../application/flag-definitions.ts';
import type { StaffRepository } from '../application/ports.ts';
import { CONTEXT_STAFF, CONTEXT_STORE_ID } from './database-flag-provider.ts';

/** How long a process trusts that a user is, or is not, platform staff, without an invalidation. */
const STAFF_TTL_MS = 60_000;

export class OpenFeatureFlags implements FeatureFlags, OnApplicationShutdown {
  readonly #domain: string;
  readonly #client: Client;
  readonly #definitions: FlagDefinitions;
  readonly #staff: StaffRepository;
  readonly #staffCache: ExpiringCache<Uuid, boolean>;

  private constructor(
    domain: string,
    definitions: FlagDefinitions,
    staff: StaffRepository,
    clock: Clock,
    invalidation: Subscriptions,
  ) {
    this.#domain = domain;
    this.#client = OpenFeature.getClient(domain);
    this.#definitions = definitions;
    this.#staff = staff;
    const staffCache = new ExpiringCache<Uuid, boolean>(clock, STAFF_TTL_MS);
    this.#staffCache = staffCache;
    invalidation.subscribe(STAFF_TOPIC, (key) => {
      // Verified boundary: the topic's keys are user ids.
      if (key === EVERY_KEY) staffCache.clear();
      else staffCache.delete(key as Uuid);
    });
  }

  /** Registers `provider` under `domain` and waits until it is ready. */
  static async create(
    domain: string,
    provider: Provider,
    definitions: FlagDefinitions,
    staff: StaffRepository,
    clock: Clock,
    invalidation: Subscriptions,
  ): Promise<OpenFeatureFlags> {
    await OpenFeature.setProviderAndWait(domain, provider);
    return new OpenFeatureFlags(domain, definitions, staff, clock, invalidation);
  }

  async isEnabled(key: string, context: FlagContext): Promise<boolean> {
    return this.#client.getBooleanValue(key, false, await this.#evaluationContext(context));
  }

  async evaluateAll(context: FlagContext): Promise<Readonly<Record<string, boolean>>> {
    const evaluation = await this.#evaluationContext(context);
    const keys = [...(await this.#definitions.all()).keys()].sort();
    const values = await Promise.all(
      keys.map((key) => this.#client.getBooleanValue(key, false, evaluation)),
    );
    return Object.fromEntries(keys.map((key, index) => [key, values[index] === true]));
  }

  async onApplicationShutdown(): Promise<void> {
    await OpenFeature.setProviderAndWait(this.#domain, NOOP_PROVIDER);
  }

  async #evaluationContext(context: FlagContext): Promise<EvaluationContext> {
    const { storeId, userId } = context;
    const staff =
      userId === undefined
        ? false
        : await this.#staffCache.get(userId, () => this.#staff.isActiveStaff(userId));
    return {
      ...(storeId === undefined ? {} : { targetingKey: storeId, [CONTEXT_STORE_ID]: storeId }),
      [CONTEXT_STAFF]: staff,
    };
  }
}
