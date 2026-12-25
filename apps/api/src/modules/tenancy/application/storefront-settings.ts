// Online store → Preferences (TEN-007, SFR-008; `GET, PATCH /settings/storefront`): the home page for
// search engines, and the password that keeps visitors out before the store opens. The password is
// shared with many, so it opens pages and nothing else; it is kept as a hash all the same. A
// visitor who gave it holds the access key, which only the current password's hash makes: another
// password locks everybody out, with nothing to keep about who came in.
import {
  type AppError,
  err,
  invariant,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import type {
  StorefrontSettingsRecord,
  StoreSettingsRepository,
  TenancyDependencies,
} from './ports.ts';

/** `conflict`: the settings changed since the version the caller read. */
export type StorefrontSettingsUpdate =
  | { readonly kind: 'updated'; readonly settings: StorefrontSettingsRecord }
  | { readonly kind: 'conflict'; readonly current: StorefrontSettingsRecord };

export interface StorefrontSettingsChanges {
  readonly homeTitle?: string | undefined;
  readonly homeDescription?: string | undefined;
  readonly isPasswordEnabled?: boolean | undefined;
  readonly password?: string | undefined;
}

async function read(
  repository: Pick<StoreSettingsRepository, 'readStorefront'>,
): Promise<StorefrontSettingsRecord> {
  const settings = await repository.readStorefront();
  invariant(settings !== null, 'The store of the unit of work has no settings row');
  return settings;
}

export class GetStorefrontSettings {
  readonly #settings: TenancyDependencies['settings'];

  constructor({ settings }: Pick<TenancyDependencies, 'settings'>) {
    this.#settings = settings;
  }

  execute(): Promise<StorefrontSettingsRecord> {
    return read(this.#settings());
  }
}

export class UpdateStorefrontSettings {
  readonly #deps: Pick<TenancyDependencies, 'clock' | 'settings' | 'store' | 'passwords'>;

  constructor(deps: Pick<TenancyDependencies, 'clock' | 'settings' | 'store' | 'passwords'>) {
    this.#deps = deps;
  }

  /** Behind the `settings:write` permission, which the tenant interceptor checks. */
  execute(
    storeId: Uuid,
    expectedVersion: number,
    changes: StorefrontSettingsChanges,
  ): Promise<Result<StorefrontSettingsUpdate, AppError>> {
    const now = this.#deps.clock.now();
    return this.#deps.store.transaction(async ({ stores, events }) => {
      const store = await stores.find(storeId);
      if (store === null) return err(notFoundError('Store'));
      const repository = this.#deps.settings();
      const current = await read(repository);
      if (current.version !== expectedVersion) return ok({ kind: 'conflict', current });
      const passwordHash =
        changes.password === undefined
          ? current.passwordHash
          : await this.#deps.passwords.hash(changes.password);
      const isPasswordEnabled = changes.isPasswordEnabled ?? current.isPasswordEnabled;
      if (isPasswordEnabled && passwordHash === null) {
        return err(
          validationError([
            { path: 'password', code: 'required', message: 'Set a password to turn it on.' },
          ]),
        );
      }
      const settings = await repository.writeStorefront(
        {
          homeTitle: changes.homeTitle ?? current.homeTitle,
          homeDescription: changes.homeDescription ?? current.homeDescription,
          isPasswordEnabled,
          passwordHash,
        },
        expectedVersion,
        now,
      );
      // Another request changed the row between the read and the write.
      if (settings === null) return ok({ kind: 'conflict', current: await read(repository) });
      // The storefront keeps all of it with the store's profile (P3-WP9).
      await events.record({ type: 'store.updated', store, occurredAt: now });
      return ok({ kind: 'updated', settings });
    });
  }
}

/** What the storefront shows and asks at the door, in the open unit of work. */
export class StorefrontDoor {
  readonly #settings: TenancyDependencies['settings'];
  readonly #passwords: Pick<TenancyDependencies['passwords'], 'verify'>;
  readonly #accessKeyOf: (storeId: Uuid, passwordHash: string) => string;

  constructor({
    settings,
    passwords,
    accessKeyOf,
  }: {
    readonly settings: TenancyDependencies['settings'];
    readonly passwords: Pick<TenancyDependencies['passwords'], 'verify'>;
    /** What proves that the password was given: made with a key of the platform. */
    readonly accessKeyOf: (storeId: Uuid, passwordHash: string) => string;
  }) {
    this.#settings = settings;
    this.#passwords = passwords;
    this.#accessKeyOf = accessKeyOf;
  }

  async current(storeId: Uuid): Promise<{
    readonly home: { readonly title: string | null; readonly description: string | null };
    /** `null` while everybody may come in. */
    readonly accessKey: string | null;
  }> {
    const { homeTitle, homeDescription, isPasswordEnabled, passwordHash } = await read(
      this.#settings(),
    );
    return {
      home: {
        title: homeTitle === '' ? null : homeTitle,
        description: homeDescription === '' ? null : homeDescription,
      },
      accessKey:
        isPasswordEnabled && passwordHash !== null
          ? this.#accessKeyOf(storeId, passwordHash)
          : null,
    };
  }

  /** The access key for the right password; `null` for a wrong one, or while none is asked for. */
  async open(storeId: Uuid, password: string): Promise<string | null> {
    const { isPasswordEnabled, passwordHash } = await read(this.#settings());
    if (!isPasswordEnabled || passwordHash === null) return null;
    return (await this.#passwords.verify(passwordHash, password))
      ? this.#accessKeyOf(storeId, passwordHash)
      : null;
  }
}
