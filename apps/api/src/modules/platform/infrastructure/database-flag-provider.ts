// The OpenFeature provider of the platform's flags (system architecture §13, first adapter of
// `FeatureFlags`): it resolves boolean flags from `platform.feature_flags` through the cached
// `FlagDefinitions`. Flags here are switches; any other type is a mismatch, and an unknown key is
// not found, both of which the SDK answers with the caller's default.
import {
  type EvaluationContext,
  FlagNotFoundError,
  type JsonValue,
  type Provider,
  type ResolutionDetails,
  TypeMismatchError,
} from '@openfeature/server-sdk';
import type { Uuid } from '@sb/core';

import type { FlagDefinitions } from '../application/flag-definitions.ts';
import { evaluateFlag, type FlagSubject } from '../domain/flag-rules.ts';

/** The evaluation context's fields this provider reads. */
export const CONTEXT_STORE_ID = 'storeId';
export const CONTEXT_STAFF = 'staff';

function subjectOf(context: EvaluationContext): FlagSubject {
  const storeId = context[CONTEXT_STORE_ID];
  return {
    // Verified boundary: the adapter puts a store's UUID here, nothing else.
    ...(typeof storeId === 'string' ? { storeId: storeId as Uuid } : {}),
    staff: context[CONTEXT_STAFF] === true,
  };
}

function notBoolean(flagKey: string): Promise<never> {
  return Promise.reject(new TypeMismatchError(`Flag ${flagKey} is a switch: ask for a boolean`));
}

export class DatabaseFlagProvider implements Provider {
  readonly runsOn = 'server';
  readonly metadata = { name: 'StoreBuilder database flags' } as const;
  readonly #definitions: FlagDefinitions;

  constructor(definitions: FlagDefinitions) {
    this.#definitions = definitions;
  }

  async resolveBooleanEvaluation(
    flagKey: string,
    _defaultValue: boolean,
    context: EvaluationContext,
  ): Promise<ResolutionDetails<boolean>> {
    const flag = (await this.#definitions.all()).get(flagKey);
    if (flag === undefined) throw new FlagNotFoundError(`No flag ${flagKey}`);
    const { value, reason } = evaluateFlag(flag, subjectOf(context));
    return { value, reason, variant: value ? 'on' : 'off' };
  }

  resolveStringEvaluation(flagKey: string): Promise<ResolutionDetails<string>> {
    return notBoolean(flagKey);
  }

  resolveNumberEvaluation(flagKey: string): Promise<ResolutionDetails<number>> {
    return notBoolean(flagKey);
  }

  resolveObjectEvaluation<T extends JsonValue>(flagKey: string): Promise<ResolutionDetails<T>> {
    return notBoolean(flagKey);
  }
}
