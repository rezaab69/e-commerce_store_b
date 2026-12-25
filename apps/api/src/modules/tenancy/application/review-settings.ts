// What a store does with reviews (`GET, PATCH /settings/reviews`; CAT-011). The settings groups share
// the version of the settings row. The tenant interceptor has admitted the caller and opened the
// store's unit of work.
import { type AppError, invariant, ok, type Result } from '@sb/core';

import type { ReviewDocument } from '../domain/review-settings.ts';
import type {
  StoreSettingsRepository,
  TenancyDependencies,
  ReviewSettingsRecord,
} from './ports.ts';

/** `conflict`: the settings changed since the version the caller read. */
type ReviewSettingsUpdate =
  | { readonly kind: 'updated'; readonly settings: ReviewSettingsRecord }
  | { readonly kind: 'conflict'; readonly current: ReviewSettingsRecord };

async function read(
  repository: Pick<StoreSettingsRepository, 'readReviews'>,
): Promise<ReviewSettingsRecord> {
  const settings = await repository.readReviews();
  invariant(settings !== null, 'The store of the unit of work has no settings row');
  return settings;
}

export class GetReviewSettings {
  readonly #settings: TenancyDependencies['settings'];

  constructor({ settings }: Pick<TenancyDependencies, 'settings'>) {
    this.#settings = settings;
  }

  execute(): Promise<ReviewSettingsRecord> {
    return read(this.#settings());
  }
}

export class UpdateReviewSettings {
  readonly #deps: Pick<TenancyDependencies, 'clock' | 'settings'>;

  constructor(deps: Pick<TenancyDependencies, 'clock' | 'settings'>) {
    this.#deps = deps;
  }

  /** Behind the `settings:write` permission, which the tenant interceptor checks. */
  async execute(
    expectedVersion: number,
    changes: { readonly [K in keyof ReviewDocument]?: ReviewDocument[K] | undefined },
  ): Promise<Result<ReviewSettingsUpdate, AppError>> {
    const repository = this.#deps.settings();
    const current = await read(repository);
    if (current.version !== expectedVersion) return ok({ kind: 'conflict', current });
    const document: ReviewDocument = {
      requestEmails: changes.requestEmails ?? current.requestEmails,
      requestAfterDays: changes.requestAfterDays ?? current.requestAfterDays,
      moderation: changes.moderation ?? current.moderation,
    };
    const now = this.#deps.clock.now();
    const settings = await repository.writeReviews(document, expectedVersion, now);
    // Another request changed the row between the read and the write.
    return settings === null
      ? ok({ kind: 'conflict', current: await read(repository) })
      : ok({ kind: 'updated', settings });
  }
}
