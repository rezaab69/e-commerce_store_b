// A sample integration (P8-WP1 Verify): a warehouse whose products and stock are kept the same in a
// store. It was written from the public documentation alone and uses nothing but the SDK.
//
//   API_URL=https://api.example.com STORE_ID=store_… STORE_TOKEN=sbt_… node examples/warehouse.ts
//
// The token needs products:read, products:write, inventory:read and inventory:write.
import { type AdminClient, createAdminClient, paginate, type Variant } from '@sb/sdk/admin';

interface Item {
  readonly sku: string;
  readonly title: string;
  /** In the smallest unit of the store's currency. */
  readonly price: number;
  readonly quantity: number;
}

const WAREHOUSE: readonly Item[] = [
  { sku: 'LAMP-1', title: 'Desk lamp', price: 4900, quantity: 12 },
  { sku: 'LAMP-2', title: 'Floor lamp', price: 8900, quantity: 3 },
  { sku: 'BULB-1', title: 'Light bulb', price: 700, quantity: 250 },
];

/** Every variant of the store that has a SKU. */
async function variantsBySku(admin: AdminClient): Promise<Map<string, Variant>> {
  const variants = new Map<string, Variant>();
  const query = { limit: 100, expand: 'variants' };
  for await (const product of paginate(admin.listProducts, { query })) {
    for (const variant of product.variants ?? []) {
      if (variant.sku !== null) variants.set(variant.sku, variant);
    }
  }
  return variants;
}

async function addProduct(admin: AdminClient, { price, sku, title }: Item): Promise<string> {
  const product = await admin.createProduct({
    body: { title, variants: [{ sku, price: { amount: price }, inventoryTracked: true }] },
    // Two runs at once make one product.
    idempotencyKey: `warehouse-${sku}`,
  });
  await admin.updateProduct({
    params: { productId: product.id },
    expectedVersion: product.version,
    body: { status: 'active' },
  });
  const [variant] = product.variants;
  if (variant === undefined) throw new Error(`${title} has no variant`);
  return variant.id;
}

async function sync(admin: AdminClient): Promise<{ added: number; corrected: number }> {
  const known = await variantsBySku(admin);
  let added = 0;
  let corrected = 0;
  for (const item of WAREHOUSE) {
    let variantId = known.get(item.sku)?.id;
    if (variantId === undefined) {
      variantId = await addProduct(admin, item);
      added += 1;
    }
    const { data } = await admin.listInventoryLevels({ query: { variantId } });
    const delta = item.quantity - (data[0]?.onHand ?? 0);
    if (delta === 0) continue;
    await admin.adjustInventory({
      body: { reason: 'correction', changes: [{ variantId, delta }] },
    });
    corrected += 1;
  }
  return { added, corrected };
}

// eslint-disable-next-line no-restricted-properties -- an example of somebody else's program, which has no env.ts
const { API_URL, STORE_ID, STORE_TOKEN } = process.env;
if (API_URL === undefined || STORE_ID === undefined || STORE_TOKEN === undefined) {
  throw new Error('Set API_URL, STORE_ID and STORE_TOKEN.');
}
const admin = createAdminClient({ baseUrl: API_URL, storeId: STORE_ID, token: STORE_TOKEN });
// eslint-disable-next-line no-console -- its result
console.log(JSON.stringify(await sync(admin)));
