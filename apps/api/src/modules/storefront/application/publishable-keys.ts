// A store's publishable keys (API design §4): created and deleted by staff who may change the
// store's settings, never changed. A deleted key stops working in every process at once.
import { PUBLISHABLE_KEYS_MAX } from '@sb/contracts';
import { appError, err, notFoundError, ok, type Uuid } from '@sb/core';

import type { Outcome, PublishableKeyDependencies, PublishableKeyRecord } from './ports.ts';

const TOO_MANY = appError(
  'conflict',
  `A store has at most ${String(PUBLISHABLE_KEYS_MAX)} publishable keys. Delete one first.`,
);

export class PublishableKeys {
  readonly #deps: PublishableKeyDependencies;

  constructor(deps: PublishableKeyDependencies) {
    this.#deps = deps;
  }

  list(storeId: Uuid): Promise<readonly PublishableKeyRecord[]> {
    return this.#deps.keys.list(storeId);
  }

  async create(
    storeId: Uuid,
    request: { readonly name: string; readonly allowedOrigins: readonly string[] },
  ): Outcome<PublishableKeyRecord> {
    const { keys, ids, clock, createKey } = this.#deps;
    await keys.lock(storeId);
    if ((await keys.list(storeId)).length >= PUBLISHABLE_KEYS_MAX) return err(TOO_MANY);
    const key: PublishableKeyRecord = {
      id: ids.next(),
      storeId,
      name: request.name,
      key: createKey(),
      allowedOrigins: [...new Set(request.allowedOrigins)],
      createdAt: clock.now(),
    };
    await keys.insert(key);
    return ok(key);
  }

  async delete(storeId: Uuid, id: Uuid): Outcome<PublishableKeyRecord> {
    const deleted = await this.#deps.keys.delete(storeId, id);
    if (deleted === null) return err(notFoundError('Publishable key'));
    await this.#deps.forget(deleted.key);
    return ok(deleted);
  }
}
