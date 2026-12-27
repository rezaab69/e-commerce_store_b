// Changing flags without a release (PLT-005): platform staff create, switch, target and remove
// flags (`pnpm flags`). Each change is audited in `platform.audit_logs` in its transaction, and
// once it committed every process drops its cached flags.
import { FEATURE_FLAG_KEY_PATTERN } from '@sb/contracts';
import { type AppError, type Clock, ok, type Result, validationError } from '@sb/core';

import type { Operator } from '../../../runtime/audit/operator.ts';
import { EVERY_KEY } from '../../../runtime/cache/cache-invalidation.ts';
import type { FlagRules } from '../domain/flag-rules.ts';
import { FLAGS_TOPIC, FlagRulesSchema, parseRules } from './flag-definitions.ts';
import type { FlagRepository, StoredFlag } from './ports.ts';

export interface FlagView {
  readonly key: string;
  readonly description: string;
  readonly enabled: boolean;
  /** Null: everyone while enabled; `invalid`: stored rules that turn the flag off. */
  readonly rules: FlagRules | null | 'invalid';
  readonly updatedAt: Date;
}

export interface FlagChange {
  readonly key: string;
  /** Required for a new flag. */
  readonly description?: string;
  /** A new flag starts off. */
  readonly enabled?: boolean;
  /** Replaces the rules; null for everyone; absent to keep them (none for a new flag). */
  readonly rules?: FlagRules | null;
  /** Who changes it, for the audit log. */
  readonly operator: Operator;
}

function view(flag: StoredFlag): FlagView {
  return {
    key: flag.key,
    description: flag.description,
    enabled: flag.enabled,
    rules: parseRules(flag.rules),
    updatedAt: flag.updatedAt,
  };
}

export class FlagAdmin {
  readonly #repository: FlagRepository;
  readonly #clock: Clock;
  readonly #publish: (topic: string, key: string) => Promise<void>;

  constructor(
    repository: FlagRepository,
    clock: Clock,
    publish: (topic: string, key: string) => Promise<void>,
  ) {
    this.#repository = repository;
    this.#clock = clock;
    this.#publish = publish;
  }

  async list(): Promise<readonly FlagView[]> {
    return (await this.#repository.list()).map(view);
  }

  async set(change: FlagChange): Promise<Result<FlagView, AppError>> {
    if (!FEATURE_FLAG_KEY_PATTERN.test(change.key)) {
      return {
        ok: false,
        error: validationError([
          {
            path: 'key',
            code: 'invalid_format',
            message: 'Lowercase letters, digits, dots, hyphens and underscores, 2–64 long.',
          },
        ]),
      };
    }
    if (change.rules !== undefined && change.rules !== null) {
      if (!FlagRulesSchema.safeParse(change.rules).success) {
        return {
          ok: false,
          error: validationError([
            { path: 'rules', code: 'invalid', message: 'Stores, a percentage of 0–100, or staff.' },
          ]),
        };
      }
    }
    const now = this.#clock.now();
    const result = await this.#repository.transaction(
      async (tx): Promise<Result<FlagView, AppError>> => {
        const existing = await tx.find(change.key);
        const description = change.description?.trim() ?? existing?.description;
        if (description === undefined || description === '') {
          return {
            ok: false,
            error: validationError([
              { path: 'description', code: 'required', message: 'A new flag needs a description.' },
            ]),
          };
        }
        const enabled = change.enabled ?? existing?.enabled ?? false;
        const rules = change.rules === undefined ? (existing?.rules ?? null) : change.rules;
        const id = await tx.upsert({ key: change.key, description, enabled, rules, now });
        await tx.audit({
          action: existing === null ? 'feature_flag.created' : 'feature_flag.changed',
          flagId: id,
          summary: {
            key: change.key,
            enabled,
            rules: rules === null ? null : JSON.stringify(rules),
          },
          operator: change.operator,
          occurredAt: now,
        });
        return ok(view({ id, key: change.key, description, enabled, rules, updatedAt: now }));
      },
    );
    if (result.ok) await this.#publish(FLAGS_TOPIC, EVERY_KEY);
    return result;
  }

  /** Removes a released flag; whether it existed. */
  async remove(key: string, operator: Operator): Promise<boolean> {
    const now = this.#clock.now();
    const removed = await this.#repository.transaction(async (tx) => {
      const id = await tx.remove(key);
      if (id === null) return false;
      await tx.audit({
        action: 'feature_flag.removed',
        flagId: id,
        summary: { key },
        operator,
        occurredAt: now,
      });
      return true;
    });
    if (removed) await this.#publish(FLAGS_TOPIC, EVERY_KEY);
    return removed;
  }
}
