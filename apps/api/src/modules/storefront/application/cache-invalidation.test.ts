import {
  appExtensionsChanged,
  appInstalled,
  appUninstalled,
  articleChanged,
  blogChanged,
  collectionCreated,
  collectionDeleted,
  collectionUpdated,
  domainPrimaryChanged,
  domainRemoved,
  domainVerified,
  type EventDefinition,
  type EventEnvelope,
  inventoryLevelChanged,
  menuCreated,
  menuDeleted,
  menuUpdated,
  metafieldDefinitionChanged,
  metafieldsChanged,
  pageCreated,
  pageDeleted,
  pageUpdated,
  policyUpdated,
  productCreated,
  productDeleted,
  productUpdated,
  redirectsChanged,
  reviewChanged,
  storeCreated,
  storeStatusChanged,
  storeUpdated,
  subscriptionChanged,
  themePublished,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { INVALIDATING_EVENTS, invalidationOf } from './cache-invalidation.ts';

const storeUuid = '0190f8a4-3b2c-7d6e-8f00-000000000001' as Uuid;
const productUuid = '0190f8a4-3b2c-7d6e-8f00-000000000002' as Uuid;
const variantUuid = '0190f8a4-3b2c-7d6e-8f00-000000000003' as Uuid;
const goneVariantUuid = '0190f8a4-3b2c-7d6e-8f00-000000000004' as Uuid;
const store = encodeTypeId(ID_PREFIXES.store, storeUuid);
const product = encodeTypeId(ID_PREFIXES.product, productUuid);
const collection = encodeTypeId(
  ID_PREFIXES.collection,
  '0190f8a4-3b2c-7d6e-8f00-000000000005' as Uuid,
);
const menu = encodeTypeId(ID_PREFIXES.menu, '0190f8a4-3b2c-7d6e-8f00-000000000006' as Uuid);
const theme = encodeTypeId(
  ID_PREFIXES.themeInstance,
  '0190f8a4-3b2c-7d6e-8f00-000000000007' as Uuid,
);
const before = encodeTypeId(
  ID_PREFIXES.themeInstance,
  '0190f8a4-3b2c-7d6e-8f00-000000000008' as Uuid,
);

function event(definition: EventDefinition, data: Record<string, unknown>): EventEnvelope {
  return {
    id: encodeTypeId(ID_PREFIXES.event, '0190f8a4-3b2c-7d6e-8f00-0000000000ee' as Uuid),
    type: definition.type,
    version: definition.version,
    occurredAt: '2026-12-18T10:00:00.000Z',
    storeId: store,
    actor: { type: 'system', id: null },
    data,
  };
}

/** The product of each live variant, as the catalog answers it. */
const productsOf = (ids: readonly Uuid[]) =>
  Promise.resolve(
    new Map(ids.filter((id) => id === variantUuid).map((id) => [id, productUuid] as const)),
  );

const tagsOf = async (envelope: EventEnvelope) =>
  (await invalidationOf(envelope, { productsOfVariants: productsOf }))?.tags;

describe('what an event invalidates (storefront §8)', () => {
  it('drops everything of a store whose profile or status changed', async () => {
    await expect(tagsOf(event(storeUpdated, { storeId: store }))).resolves.toEqual([
      `store:${store}`,
    ]);
    await expect(
      tagsOf(event(storeStatusChanged, { storeId: store, from: 'active', to: 'suspended' })),
    ).resolves.toEqual([`store:${store}`]);
  });

  it('drops everything of a store whose plan changed: it decides about the badge (P7-WP2)', async () => {
    await expect(
      tagsOf(event(subscriptionChanged, { storeId: store, plan: 'pro', status: 'active' })),
    ).resolves.toEqual([`store:${store}`]);
  });

  it('drops everything of a store whose policy changed: every page links to it', async () => {
    const policyId = encodeTypeId(ID_PREFIXES.policy, storeUuid);
    await expect(tagsOf(event(policyUpdated, { policyId, policyType: 'refund' }))).resolves.toEqual(
      [`store:${store}`],
    );
  });

  it('drops a product on its own events and on its stock', async () => {
    const data = { productId: product, handle: 'lamp', status: 'active' };
    for (const definition of [productCreated, productUpdated, productDeleted]) {
      await expect(tagsOf(event(definition, data))).resolves.toEqual([`product:${product}`]);
    }
    const stock = {
      variantId: encodeTypeId(ID_PREFIXES.variant, variantUuid),
      locationId: encodeTypeId(
        ID_PREFIXES.location,
        '0190f8a4-3b2c-7d6e-8f00-000000000009' as Uuid,
      ),
      onHand: 0,
      available: 0,
    };
    await expect(tagsOf(event(inventoryLevelChanged, stock))).resolves.toEqual([
      `product:${product}`,
    ]);
  });

  it('drops nothing for the stock of a variant that is gone: its product announced that', async () => {
    const stock = {
      variantId: encodeTypeId(ID_PREFIXES.variant, goneVariantUuid),
      locationId: encodeTypeId(
        ID_PREFIXES.location,
        '0190f8a4-3b2c-7d6e-8f00-000000000009' as Uuid,
      ),
      onHand: 0,
      available: 0,
    };
    await expect(
      invalidationOf(event(inventoryLevelChanged, stock), { productsOfVariants: productsOf }),
    ).resolves.toBeNull();
  });

  it('drops a collection, a menu, and both themes of a publication', async () => {
    const collectionData = { collectionId: collection, handle: 'lamps', kind: 'manual' };
    for (const definition of [collectionCreated, collectionUpdated, collectionDeleted]) {
      await expect(tagsOf(event(definition, collectionData))).resolves.toEqual([
        `collection:${collection}`,
      ]);
    }
    for (const definition of [menuCreated, menuUpdated, menuDeleted]) {
      await expect(tagsOf(event(definition, { menuId: menu, handle: 'main' }))).resolves.toEqual([
        `menu:${menu}`,
      ]);
    }
    const published = {
      themeInstanceId: theme,
      themeId: encodeTypeId(ID_PREFIXES.theme, '0190f8a4-3b2c-7d6e-8f00-00000000000a' as Uuid),
      major: 1,
    };
    await expect(
      tagsOf(event(themePublished, { ...published, previousThemeInstanceId: before })),
    ).resolves.toEqual([`theme:${theme}`, `theme:${before}`]);
    await expect(
      tagsOf(event(themePublished, { ...published, previousThemeInstanceId: null })),
    ).resolves.toEqual([`theme:${theme}`]);
  });

  it('drops a page, a blog with its lists, and what was said about redirects (P5-WP6)', async () => {
    const id = '0190f8a4-3b2c-7d6e-8f00-00000000000b' as Uuid;
    const page = encodeTypeId(ID_PREFIXES.page, id);
    const blog = encodeTypeId(ID_PREFIXES.blog, id);
    const article = encodeTypeId(ID_PREFIXES.article, id);
    for (const definition of [pageCreated, pageUpdated, pageDeleted]) {
      await expect(tagsOf(event(definition, { pageId: page, handle: 'about' }))).resolves.toEqual([
        `page:${page}`,
      ]);
    }
    await expect(tagsOf(event(blogChanged, { blogId: blog, handle: 'news' }))).resolves.toEqual([
      `blog:${blog}`,
    ]);
    await expect(
      tagsOf(event(articleChanged, { articleId: article, blogId: blog, handle: 'first' })),
    ).resolves.toEqual([`article:${article}`, `blog:${blog}`]);
    await expect(tagsOf(event(redirectsChanged, { storeId: store }))).resolves.toEqual([
      `redirects:${store}`,
    ]);
    const domain = {
      domainId: encodeTypeId(ID_PREFIXES.domain, '0190f8a4-3b2c-7d6e-8f00-00000000000b' as Uuid),
      hostname: 'www.brand.com',
    };
    for (const definition of [domainVerified, domainRemoved, domainPrimaryChanged]) {
      await expect(tagsOf(event(definition, domain))).resolves.toEqual([
        `store:${store}`,
        'host:www.brand.com',
      ]);
    }
  });

  it('names the store, whose pages the CDN keeps under its tag', async () => {
    await expect(
      invalidationOf(event(menuUpdated, { menuId: menu, handle: 'main' }), {
        productsOfVariants: productsOf,
      }),
    ).resolves.toMatchObject({ storeTag: `store:${store}` });
  });

  it('subscribes to every event of the catalog that changes what shoppers see', () => {
    expect(INVALIDATING_EVENTS.map(({ type }) => type)).not.toContain(storeCreated.type);
    expect(INVALIDATING_EVENTS.map(({ type }) => type)).toEqual([
      'store.updated',
      'subscription.changed',
      'store.status_changed',
      'product.created',
      'product.updated',
      'product.deleted',
      'inventory.level_changed',
      'collection.created',
      'collection.updated',
      'collection.deleted',
      'theme.published',
      'menu.created',
      'menu.updated',
      'menu.deleted',
      'policy.updated',
      'page.created',
      'page.updated',
      'page.deleted',
      'blog.changed',
      'article.changed',
      'redirects.changed',
      'domain.verified',
      'domain.removed',
      'domain.primary_changed',
      'metafields.changed',
      'metafield_definition.changed',
      'review.changed',
      'app.installed',
      'app.uninstalled',
      'app.extensions_changed',
    ]);
  });

  it('drops every page of a store whose apps, or what they add, changed', async () => {
    const appId = encodeTypeId(ID_PREFIXES.app, storeUuid);
    const installationId = encodeTypeId(ID_PREFIXES.appInstallation, storeUuid);
    const all = [
      event(appInstalled, { appId, installationId, permissions: [] }),
      event(appUninstalled, { appId, installationId }),
      event(appExtensionsChanged, { appId, installationId, active: ['chat'] }),
    ];
    for (const one of all) await expect(tagsOf(one)).resolves.toEqual([`store:${store}`]);
  });

  it('drops what shows a merchant’s own field, or the reviews of a product', async () => {
    const changed = (ownerType: string, ownerId: string) =>
      tagsOf(event(metafieldsChanged, { ownerType, ownerId }));
    const variant = encodeTypeId(ID_PREFIXES.variant, variantUuid);
    await expect(changed('product', product)).resolves.toEqual([`product:${product}`]);
    await expect(changed('variant', variant)).resolves.toEqual([`product:${product}`]);
    await expect(changed('collection', collection)).resolves.toEqual([`collection:${collection}`]);
    const definition = encodeTypeId(ID_PREFIXES.metafieldDefinition, storeUuid);
    await expect(
      tagsOf(event(metafieldDefinitionChanged, { metafieldDefinitionId: definition })),
    ).resolves.toEqual([`store:${store}`]);
    const reviewId = encodeTypeId(ID_PREFIXES.review, storeUuid);
    await expect(tagsOf(event(reviewChanged, { reviewId, productId: product }))).resolves.toEqual([
      `product:${product}`,
    ]);
  });

  it('refuses an event of no store, and one it does not handle', async () => {
    const deps = { productsOfVariants: productsOf };
    await expect(
      invalidationOf({ ...event(storeUpdated, { storeId: store }), storeId: null }, deps),
    ).rejects.toThrow(/no store/);
    await expect(
      invalidationOf(
        event(storeCreated, { storeId: store, organizationId: 'org_x', handle: 'h' }),
        deps,
      ),
    ).rejects.toThrow(/does not invalidate/);
  });
});
