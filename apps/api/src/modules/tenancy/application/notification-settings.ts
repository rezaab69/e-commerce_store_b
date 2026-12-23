// Settings → Notifications (NTF-001; `GET, PATCH /settings/notifications`): who a store's emails
// come from. The settings groups share the version of the settings row. The tenant interceptor has
// admitted the caller and opened the store's unit of work.
import { invariant } from '@sb/core';

import type {
  NotificationSettingsRecord,
  StoreSettingsRepository,
  TenancyDependencies,
} from './ports.ts';

/** `conflict`: the settings changed since the version the caller read. */
export type NotificationSettingsUpdate =
  | { readonly kind: 'updated'; readonly settings: NotificationSettingsRecord }
  | { readonly kind: 'conflict'; readonly current: NotificationSettingsRecord };

async function read(
  repository: Pick<StoreSettingsRepository, 'readNotifications'>,
): Promise<NotificationSettingsRecord> {
  const settings = await repository.readNotifications();
  invariant(settings !== null, 'The store of the unit of work has no settings row');
  return settings;
}

export class GetNotificationSettings {
  readonly #settings: TenancyDependencies['settings'];

  constructor({ settings }: Pick<TenancyDependencies, 'settings'>) {
    this.#settings = settings;
  }

  execute(): Promise<NotificationSettingsRecord> {
    return read(this.#settings());
  }
}

/** Who a store's emails come from, and where their answers go, for the notifications module. */
export class StoreSender {
  readonly #settings: TenancyDependencies['settings'];

  constructor({ settings }: Pick<TenancyDependencies, 'settings'>) {
    this.#settings = settings;
  }

  /** In the open unit of work; both empty while the merchant has not set them. */
  async current(): Promise<{ readonly senderName: string; readonly contactEmail: string }> {
    const repository = this.#settings();
    const { senderName } = await read(repository);
    const general = await repository.readGeneral();
    return { senderName, contactEmail: general?.contactEmail ?? '' };
  }
}

export class UpdateNotificationSettings {
  readonly #deps: Pick<TenancyDependencies, 'clock' | 'settings'>;

  constructor(deps: Pick<TenancyDependencies, 'clock' | 'settings'>) {
    this.#deps = deps;
  }

  /** Behind the `settings:write` permission, which the tenant interceptor checks. */
  async execute(
    expectedVersion: number,
    changes: { readonly senderName?: string | undefined },
  ): Promise<NotificationSettingsUpdate> {
    const repository = this.#deps.settings();
    const current = await read(repository);
    if (current.version !== expectedVersion) return { kind: 'conflict', current };
    const settings = await repository.writeNotifications(
      { senderName: changes.senderName ?? current.senderName },
      expectedVersion,
      this.#deps.clock.now(),
    );
    // Another request changed the row between the read and the write.
    if (settings === null) return { kind: 'conflict', current: await read(repository) };
    return { kind: 'updated', settings };
  }
}
