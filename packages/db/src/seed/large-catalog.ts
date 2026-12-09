// The large store of testing strategy §7 (P2.2.6): 10,000 products, for query plans and the list
// performance check of NFR-PERF-04. The rows are generated in the database (`generate_series`),
// with identifiers derived from the store and the product's number, so a re-run inserts nothing
// new. A quarter of the products have two options and six variants; the rest a default variant.
import { type SQL, sql } from 'drizzle-orm';

import { defineSeed, SEED_EPOCH, type SeedStep } from './seed.ts';

/** The products of the large store: the growth plan's `products.max`. */
export const LARGE_CATALOG_SIZE = 10_000;

/** The demo store that holds the large catalog. */
export const LARGE_STORE_HANDLE = 'demo-large';

const MATERIALS = ['Linen', 'Wool', 'Cotton', 'Ceramic', 'Oak', 'Steel', 'Glass'];
const TYPES = ['Shirt', 'Scarf', 'Lamp', 'Mug', 'Poster', 'Chair', 'Desk', 'Bag', 'Hat', 'Candle'];
const VENDORS = ['Acme', 'Northwind', 'Globex', 'Initech', 'Umbrella', 'Hooli', 'Stark', 'Tyrell'];
const SEASONS = ['summer', 'winter', 'spring', 'autumn'];

function textArray(values: readonly string[]): SQL {
  return sql`array[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::text[]`;
}

/**
 * `md5(<store>:<kind>:<n>…)` as a UUIDv8 (RFC 9562's version for identifiers made another way):
 * the same on every run, with the version and variant bits that UUID parsers check.
 */
function idOf(storeId: string, kind: string, ...parts: SQL[]): SQL {
  const digest = sql`md5(${storeId}::text || ${`:${kind}`} ${sql.join(
    parts.map((part) => sql`|| ':' || ${part}`),
    sql` `,
  )})`;
  return sql`overlay(overlay(${digest} placing '8' from 13) placing 'a' from 17)::uuid`;
}

/**
 * The statements that give `storeId` products 1 to `count` (with their options and variants),
 * each `on conflict do nothing`. Run them in order as a role that may write every store.
 */
export function largeCatalogStatements(storeId: string, count = LARGE_CATALOG_SIZE): SQL[] {
  const epoch = sql`${SEED_EPOCH}::timestamptz`;
  const product = idOf(storeId, 'product', sql`n`);
  return [
    sql`
      insert into tenant.products (id, store_id, title, handle, description_html, status, vendor,
        product_type, tags, published_at, version, created_at, updated_at)
      select ${product}, ${storeId}::uuid, t.title, lower(replace(t.title, ' ', '-')),
        '<p>' || t.title || '</p>',
        case n % 10 when 0 then 'draft' when 1 then 'archived' else 'active' end,
        (${textArray(VENDORS)})[1 + n % ${VENDORS.length}],
        t.type,
        array[(${textArray(SEASONS)})[1 + n % ${SEASONS.length}], lower(t.material)],
        case when n % 10 = 0 then null else ${epoch} + n * interval '1 minute' end,
        1,
        ${epoch} + n * interval '1 minute',
        ${epoch} + n * interval '1 minute' + ((n * 7919) % 1000003) * interval '1 second'
      from generate_series(1, ${count}::int) as n
      cross join lateral (
        select (${textArray(MATERIALS)})[1 + n % ${MATERIALS.length}] as material,
               (${textArray(TYPES)})[1 + (n / ${MATERIALS.length}) % ${TYPES.length}] as type
      ) as m
      cross join lateral (select m.material || ' ' || m.type || ' ' || n as title, m.material, m.type) as t
      on conflict do nothing`,
    sql`
      insert into tenant.product_options (id, store_id, product_id, name, position, values)
      select ${idOf(storeId, 'option', sql`n`, sql`o.position`)}, ${storeId}::uuid, ${product},
        o.name, o.position, o.values
      from generate_series(4, ${count}::int, 4) as n
      cross join (values ('Size', 1, array['S', 'M', 'L']), ('Color', 2, array['Black', 'White']))
        as o(name, position, values)
      on conflict do nothing`,
    sql`
      insert into tenant.product_variants (id, store_id, product_id, title, option_values, position,
        sku, price_amount, created_at, updated_at)
      select ${idOf(storeId, 'variant', sql`n`, sql`1`)}, ${storeId}::uuid, ${product}, 'Default',
        '{}', 1, 'LG-' || n, 500 + (n * 37) % 9500,
        ${epoch} + n * interval '1 minute', ${epoch} + n * interval '1 minute'
      from generate_series(1, ${count}::int) as n
      where n % 4 <> 0
      on conflict do nothing`,
    sql`
      insert into tenant.product_variants (id, store_id, product_id, title, option_values, position,
        sku, price_amount, created_at, updated_at)
      select ${idOf(storeId, 'variant', sql`n`, sql`v.position`)}, ${storeId}::uuid, ${product},
        v.size || ' / ' || v.color, array[v.size, v.color], v.position,
        'LG-' || n || '-' || v.position, 1000 + (n % 50) * 100 + v.position * 100,
        ${epoch} + n * interval '1 minute', ${epoch} + n * interval '1 minute'
      from generate_series(4, ${count}::int, 4) as n
      cross join (values ('S', 'Black', 1), ('S', 'White', 2), ('M', 'Black', 3),
        ('M', 'White', 4), ('L', 'Black', 5), ('L', 'White', 6)) as v(size, color, position)
      on conflict do nothing`,
  ];
}

/**
 * A level of zero at the store's default location for each variant without one, as the catalog's
 * saves give them through inventory (P2-WP3); zero, so that the empty ledger sums to it.
 */
export function largeCatalogLevelsStatement(storeId: string): SQL {
  return sql`
      insert into tenant.inventory_levels (store_id, variant_id, location_id, on_hand, committed,
        reserved, created_at, updated_at)
      select v.store_id, v.id, l.id, 0, 0, 0, ${SEED_EPOCH}::timestamptz, ${SEED_EPOCH}::timestamptz
      from tenant.product_variants v
      join tenant.locations l on l.store_id = v.store_id and l.is_default
      where v.store_id = ${storeId}::uuid and v.deleted_at is null
      on conflict do nothing`;
}

/** Fills the demo's large store (created by the demo step) with its catalog and its levels. */
export function largeCatalogSeed(): SeedStep {
  return defineSeed({
    name: 'large-catalog',
    async run({ db }) {
      const found = await db.execute<{ id: string }>(
        sql`select id from platform.stores where handle = ${LARGE_STORE_HANDLE}`,
      );
      const [store] = found.rows;
      if (store === undefined) throw new Error(`The ${LARGE_STORE_HANDLE} store is not seeded`);
      await db.transaction(async (tx) => {
        for (const statement of largeCatalogStatements(store.id)) await tx.execute(statement);
        await tx.execute(largeCatalogLevelsStatement(store.id));
      });
    },
  });
}
