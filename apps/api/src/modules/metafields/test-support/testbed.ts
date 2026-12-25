// The metafields use cases over memory: one product and one image that exist.
import { createUuidV7Generator, manualClock, type Uuid } from '@sb/core';

import type { MediaView } from '../../media/index.ts';
import { Metafields } from '../application/metafields.ts';
import type { StoredValue } from '../application/ports.ts';
import type { MetafieldDefinition } from '../domain/metafields.ts';

export const NO_RULES = { min: null, max: null, choices: [] };

// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types -- the bed's own shape
export function metafieldsTestbed() {
  const clock = manualClock(new Date('2026-12-20T09:00:00.000Z'));
  const ids = createUuidV7Generator({ clock });
  const [product, image] = [ids.next(), ids.next()];
  const definitions = new Map<Uuid, MetafieldDefinition>();
  let values: StoredValue[] = [];
  const events: string[] = [];
  const isImage = ({ definitionId }: StoredValue) =>
    definitions.get(definitionId)?.type === 'image';
  const metafields = new Metafields({
    clock,
    ids,
    metafields: () => ({
      lock: () => Promise.resolve(),
      definitions: (ownerType) =>
        Promise.resolve(
          [...definitions.values()]
            .filter((one) => ownerType === undefined || one.ownerType === ownerType)
            .sort((a, b) => a.name.localeCompare(b.name)),
        ),
      find: (id) => Promise.resolve(definitions.get(id) ?? null),
      insert: (definition) => {
        const { ownerType, key } = definition;
        for (const one of definitions.values()) {
          if (one.ownerType === ownerType && one.key === key) return Promise.resolve(false);
        }
        definitions.set(definition.id, definition);
        return Promise.resolve(true);
      },
      update: (definition) => {
        definitions.set(definition.id, definition);
        return Promise.resolve(true);
      },
      delete: (id) => {
        definitions.delete(id);
        values = values.filter(({ definitionId }) => definitionId !== id);
        return Promise.resolve();
      },
      valuesOf: (owners) =>
        Promise.resolve(values.filter(({ ownerId }) => owners.includes(ownerId))),
      visibleValuesOf: (owners) =>
        Promise.resolve(
          values.filter(
            ({ ownerId, definitionId }) =>
              owners.includes(ownerId) && definitions.get(definitionId)?.isVisible === true,
          ),
        ),
      save: (value) => {
        values = [
          ...values.filter(
            ({ definitionId, ownerId }) =>
              definitionId !== value.definitionId || ownerId !== value.ownerId,
          ),
          value,
        ];
        return Promise.resolve();
      },
      clear: (id, owner) => {
        values = values.filter(
          ({ definitionId, ownerId }) => definitionId !== id || ownerId !== owner,
        );
        return Promise.resolve();
      },
      ownersShowing: (imageId) =>
        Promise.resolve(
          values
            .filter((one) => isImage(one) && one.value === imageId)
            .map(({ ownerId }) => ({ type: 'product' as const, id: ownerId })),
        ),
      clearImage: (imageId) => {
        values = values.filter((one) => !isImage(one) || one.value !== imageId);
        return Promise.resolve();
      },
    }),
    exists: (_type, id) => Promise.resolve(id === product),
    images: {
      usable: (wanted) => Promise.resolve(new Set(wanted.filter((id) => id === image))),
      // Verified boundary of the test: nothing here reads the image.
      views: (wanted) =>
        Promise.resolve(new Map(wanted.map((id) => [id, { id } as unknown as MediaView]))),
    },
    events: {
      valuesChanged: (owners) => {
        events.push(...owners.map(({ type }) => `values of a ${type}`));
        return Promise.resolve();
      },
      definitionChanged: () => {
        events.push('definition');
        return Promise.resolve();
      },
    },
    sanitize: (html) => html.replaceAll(/<script.*?<\/script>/g, ''),
  });
  const define = async (changes: Partial<MetafieldDefinition> = {}) => {
    const outcome = await metafields.define({
      ownerType: 'product',
      key: 'care',
      type: 'text',
      name: 'Care',
      description: '',
      rules: NO_RULES,
      isVisible: true,
      ...changes,
    });
    if (!outcome.ok) throw new Error(outcome.error.message);
    return outcome.value;
  };
  return { metafields, define, product, image, events, clock };
}
