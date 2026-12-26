// A merchant's own fields and their values (CAT-010; API design §10.2), in the store's open unit of
// work, and what of them shoppers are shown.
import {
  type AppError,
  appError,
  decodeTypeId,
  encodeTypeId,
  err,
  ID_PREFIXES,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import type { MediaReferenceCounter, MediaView } from '../../media/index.ts';
import {
  checkMetafield,
  definitionIssues,
  type MetafieldDefinition,
  type MetafieldOwner,
  type MetafieldValue,
} from '../domain/metafields.ts';
import type { MetafieldDependencies } from './ports.ts';

/** Of one kind of owner; the same number as the contract's. */
const DEFINITIONS_MAX = 50;

const DEFINITION_NOT_FOUND = notFoundError('Field');

export interface Metafield {
  readonly definition: MetafieldDefinition;
  readonly value: MetafieldValue | null;
}

/** A value as shoppers are shown it. */
export interface ShownMetafield {
  readonly key: string;
  readonly name: string;
  readonly type: MetafieldDefinition['type'];
  readonly value: MetafieldValue;
  /** Of a field of type image, once the image is ready. */
  readonly image: MediaView | null;
}

type DefinitionUpdate =
  | { readonly kind: 'updated'; readonly definition: MetafieldDefinition }
  | { readonly kind: 'conflict'; readonly current: MetafieldDefinition };

type NewDefinition = Omit<MetafieldDefinition, 'id' | 'version'>;
type DefinitionChanges = {
  readonly [K in 'name' | 'description' | 'rules' | 'isVisible']?:
    MetafieldDefinition[K] | undefined;
};

/** The library image a stored value names; `null` for no identifier of one. */
function imageOf(value: MetafieldValue): Uuid | null {
  const decoded = decodeTypeId(ID_PREFIXES.media, String(value));
  return decoded.ok ? decoded.value : null;
}

export class Metafields implements MediaReferenceCounter {
  readonly #deps: MetafieldDependencies;

  constructor(deps: MetafieldDependencies) {
    this.#deps = deps;
  }

  definitions(ownerType?: MetafieldOwner): Promise<readonly MetafieldDefinition[]> {
    return this.#deps.metafields().definitions(ownerType);
  }

  async define(fields: NewDefinition): Promise<Result<MetafieldDefinition, AppError>> {
    const repository = this.#deps.metafields();
    const definition = { ...fields, id: this.#deps.ids.next(), version: 1 };
    const issues = definitionIssues(definition);
    if (issues.length > 0) return err(validationError(issues));
    await repository.lock();
    if ((await repository.definitions(fields.ownerType)).length >= DEFINITIONS_MAX) {
      return err(
        appError('conflict', `At most ${String(DEFINITIONS_MAX)} fields of one kind.`, {
          meta: { reason: 'too_many' },
        }),
      );
    }
    if (!(await repository.insert(definition, this.#deps.clock.now()))) {
      return err(
        appError('conflict', 'Another field has this key.', {
          meta: { reason: 'taken' },
          issues: [{ path: 'key', code: 'taken', message: 'Another field has this key.' }],
        }),
      );
    }
    return ok(definition);
  }

  async change(
    id: Uuid,
    expectedVersion: number,
    changes: DefinitionChanges,
  ): Promise<Result<DefinitionUpdate, AppError>> {
    const repository = this.#deps.metafields();
    const current = await repository.find(id);
    if (current === null) return err(DEFINITION_NOT_FOUND);
    if (current.version !== expectedVersion) return ok({ kind: 'conflict', current });
    const definition = {
      ...current,
      name: changes.name ?? current.name,
      description: changes.description ?? current.description,
      rules: changes.rules ?? current.rules,
      isVisible: changes.isVisible ?? current.isVisible,
      version: current.version + 1,
    };
    const issues = definitionIssues(definition);
    if (issues.length > 0) return err(validationError(issues));
    const now = this.#deps.clock.now();
    if (!(await repository.update(definition, expectedVersion, now))) {
      const latest = await repository.find(id);
      return latest === null
        ? err(DEFINITION_NOT_FOUND)
        : ok({ kind: 'conflict', current: latest });
    }
    // What shoppers see of it is on any number of pages.
    if (current.isVisible || definition.isVisible) {
      await this.#deps.events.definitionChanged(id, now);
    }
    return ok({ kind: 'updated', definition });
  }

  async delete(id: Uuid): Promise<Result<MetafieldDefinition, AppError>> {
    const repository = this.#deps.metafields();
    const current = await repository.find(id);
    if (current === null) return err(DEFINITION_NOT_FOUND);
    await repository.delete(id);
    if (current.isVisible) {
      await this.#deps.events.definitionChanged(id, this.#deps.clock.now());
    }
    return ok(current);
  }

  /** Every field of the kind of owner, with this one's values. */
  async of(type: MetafieldOwner, ownerId: Uuid): Promise<Result<readonly Metafield[], AppError>> {
    if (!(await this.#deps.exists(type, ownerId))) return err(notFoundError(type));
    const repository = this.#deps.metafields();
    const definitions = await repository.definitions(type);
    const values = new Map(
      (await repository.valuesOf([ownerId])).map(({ definitionId, value }) => [
        definitionId,
        value,
      ]),
    );
    return ok(
      definitions.map((definition) => ({ definition, value: values.get(definition.id) ?? null })),
    );
  }

  /** All of the changes or none; what is not named stays. */
  async set(
    type: MetafieldOwner,
    ownerId: Uuid,
    changes: Readonly<Record<string, MetafieldValue | null>>,
  ): Promise<Result<readonly Metafield[], AppError>> {
    if (!(await this.#deps.exists(type, ownerId))) return err(notFoundError(type));
    const repository = this.#deps.metafields();
    const byKey = new Map(
      (await repository.definitions(type)).map((definition) => [definition.key, definition]),
    );
    const issues: { path: string; code: string; message: string }[] = [];
    const checked: { definition: MetafieldDefinition; value: MetafieldValue | null }[] = [];
    for (const [key, given] of Object.entries(changes)) {
      const path = `values.${key}`;
      const definition = byKey.get(key);
      if (definition === undefined) {
        issues.push({ path, code: 'unknown_key', message: 'There is no such field.' });
        continue;
      }
      const result =
        given === null
          ? ({ ok: true, value: null } as const)
          : checkMetafield(definition, given, this.#deps.sanitize);
      if (result.ok) checked.push({ definition, value: result.value });
      else issues.push({ path, code: result.code, message: result.message });
    }
    issues.push(...(await this.#imageIssues(checked)));
    if (issues.length > 0) return err(validationError(issues));
    const now = this.#deps.clock.now();
    for (const { definition, value } of checked) {
      if (value === null) await repository.clear(definition.id, ownerId);
      else await repository.save({ definitionId: definition.id, ownerId, value }, type, now);
    }
    if (checked.some(({ definition }) => definition.isVisible)) {
      await this.#deps.events.valuesChanged([{ type, id: ownerId }], now);
    }
    return this.of(type, ownerId);
  }

  async #imageIssues(
    checked: readonly { definition: MetafieldDefinition; value: MetafieldValue | null }[],
  ) {
    const images = checked.flatMap(({ definition, value }) =>
      definition.type === 'image' && value !== null
        ? [{ key: definition.key, id: imageOf(value) }]
        : [],
    );
    const usable = await this.#deps.images.usable(images.flatMap(({ id }) => id ?? []));
    return images
      .filter(({ id }) => id === null || !usable.has(id))
      .map(({ key }) => ({
        path: `values.${key}`,
        code: 'unavailable',
        message: 'Not an image of the media library that is ready.',
      }));
  }

  /** What shoppers are shown of each owner, by the fields' names. */
  async shown(ownerIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, readonly ShownMetafield[]>> {
    if (ownerIds.length === 0) return new Map();
    const repository = this.#deps.metafields();
    const values = await repository.visibleValuesOf(ownerIds);
    if (values.length === 0) return new Map();
    const definitions = new Map((await repository.definitions()).map((one) => [one.id, one]));
    const images = await this.#deps.images.views(
      values.flatMap(({ definitionId, value }) =>
        definitions.get(definitionId)?.type === 'image' ? (imageOf(value) ?? []) : [],
      ),
    );
    const shown = new Map<Uuid, ShownMetafield[]>();
    // The definitions are by name; the values follow them.
    for (const { id, key, name, type } of definitions.values()) {
      for (const { ownerId, value } of values.filter((one) => one.definitionId === id)) {
        const imageId = type === 'image' ? imageOf(value) : null;
        const image = imageId === null ? null : (images.get(imageId) ?? null);
        if (type === 'image' && image === null) continue;
        shown.set(ownerId, [...(shown.get(ownerId) ?? []), { key, name, type, value, image }]);
      }
    }
    return shown;
  }

  /** An image a field shows is in use (MED-003). */
  async usesOf(mediaId: Uuid): Promise<number> {
    return (await this.#deps.metafields().ownersShowing(encodeTypeId(ID_PREFIXES.media, mediaId)))
      .length;
  }

  async release(mediaId: Uuid): Promise<void> {
    const repository = this.#deps.metafields();
    const imageId = encodeTypeId(ID_PREFIXES.media, mediaId);
    const owners = await repository.ownersShowing(imageId);
    if (owners.length === 0) return;
    await repository.clearImage(imageId);
    await this.#deps.events.valuesChanged(owners, this.#deps.clock.now());
  }
}
