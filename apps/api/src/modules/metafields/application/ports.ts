import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type { MediaView } from '../../media/index.ts';
import type { MetafieldDefinition, MetafieldOwner, MetafieldValue } from '../domain/metafields.ts';

export interface StoredValue {
  readonly definitionId: Uuid;
  readonly ownerId: Uuid;
  readonly value: MetafieldValue;
}

export interface MetafieldRepository {
  /** One change of the store's definitions at a time, until the unit ends: their number is kept. */
  lock(): Promise<void>;
  /** By name. */
  definitions(ownerType?: MetafieldOwner): Promise<readonly MetafieldDefinition[]>;
  find(id: Uuid): Promise<MetafieldDefinition | null>;
  /** `false` when another of the owner type has the key. */
  insert(definition: MetafieldDefinition, now: Date): Promise<boolean>;
  /** `false` when it changed since `expectedVersion`. */
  update(definition: MetafieldDefinition, expectedVersion: number, now: Date): Promise<boolean>;
  /** With its values. */
  delete(id: Uuid): Promise<void>;
  valuesOf(ownerIds: readonly Uuid[]): Promise<readonly StoredValue[]>;
  /** The values shoppers can be shown. */
  visibleValuesOf(ownerIds: readonly Uuid[]): Promise<readonly StoredValue[]>;
  save(value: StoredValue, ownerType: MetafieldOwner, now: Date): Promise<void>;
  clear(definitionId: Uuid, ownerId: Uuid): Promise<void>;
  /** The owners whose field of type image names it. */
  ownersShowing(imageId: string): Promise<readonly { type: MetafieldOwner; id: Uuid }[]>;
  clearImage(imageId: string): Promise<void>;
}

export interface MetafieldEvents {
  /** What shoppers see of these changed. */
  valuesChanged(owners: readonly { type: MetafieldOwner; id: Uuid }[], now: Date): Promise<void>;
  /** A field was renamed, shown, hidden or deleted: it may be on any page. */
  definitionChanged(id: Uuid, now: Date): Promise<void>;
}

export interface MetafieldDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly metafields: () => MetafieldRepository;
  /** Whether the store has such a record, alive. */
  readonly exists: (type: MetafieldOwner, id: Uuid) => Promise<boolean>;
  readonly images: {
    usable(ids: readonly Uuid[]): Promise<ReadonlySet<Uuid>>;
    views(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, MediaView>>;
  };
  readonly events: MetafieldEvents;
  readonly sanitize: (html: string) => string;
}
