// Inventory end to end (P2.3.6, P2-WP3 Verify): HTTP into the API with PostgreSQL and Valkey in
// containers, and — for more concurrency than the Admin API's rate limit lets one session send —
// the module's use cases in the API's own units of work, as a request runs them. Tables are read
// as the system role to see what was stored: levels, the ledger and the outbox.
import { randomUUID } from 'node:crypto';

import { decodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import fc from 'fast-check';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import type { InventoryUseCases } from './application/inventory.ts';
import { INVENTORY_USE_CASES } from './inventory.tokens.ts';

const services = inject('testServices');

let harness: Harness;
let system: Pool;
let merchant: Merchant;
let useCases: InventoryUseCases;
let units: UnitOfWork;

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: services.database.system });
  merchant = await harness.merchantWithStore('inventory');
  useCases = harness.api.get<InventoryUseCases>(INVENTORY_USE_CASES, { strict: false });
  units = harness.api.get(UnitOfWork, { strict: false });
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

function path(suffix: string): string {
  return `/admin/v1/stores/${merchant.storeId}${suffix}`;
}

interface CreatedProduct {
  readonly productId: string;
  readonly variantIds: readonly string[];
  readonly variantUuids: readonly Uuid[];
}

function variantUuid(typeId: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.variant, typeId);
  if (!decoded.ok) throw new Error(`Not a variant: ${typeId}`);
  return decoded.value;
}

/** A product with `count` variants, created through the API; `policy` for all of them. */
async function product(
  count: number,
  policy: 'deny' | 'continue' = 'deny',
): Promise<CreatedProduct> {
  const values = Array.from({ length: count }, (_, index) => `Size ${String(index + 1)}`);
  const created = await harness.call('POST', path('/products'), {
    cookie: merchant.cookie,
    body: {
      title: `Lamp ${randomUUID()}`,
      options: [{ name: 'Size', values }],
      variants: values.map((value) => ({ optionValues: [value], inventoryPolicy: policy })),
    },
  });
  expect(created.status, created.text).toBe(201);
  const variantIds = (created.body.variants as { id: string }[]).map(({ id }) => id);
  return {
    productId: String(created.body.id),
    variantIds,
    variantUuids: variantIds.map(variantUuid),
  };
}

async function adjust(body: unknown) {
  return harness.call('POST', path('/inventory/adjustments'), { cookie: merchant.cookie, body });
}

/** On hand at the default location, and what the ledger sums to there. */
async function stock(variant: Uuid): Promise<{ onHand: number; ledger: number }> {
  const level = await system.query<{ on_hand: number }>(
    `select l.on_hand from tenant.inventory_levels l
       join tenant.locations loc on loc.store_id = l.store_id and loc.id = l.location_id
      where l.store_id = $1 and l.variant_id = $2 and loc.is_default`,
    [merchant.storeUuid, variant],
  );
  const ledger = await system.query<{ total: string }>(
    `select coalesce(sum(on_hand_delta), 0) as total from tenant.inventory_movements
      where store_id = $1 and variant_id = $2`,
    [merchant.storeUuid, variant],
  );
  return { onHand: level.rows[0]?.on_hand ?? Number.NaN, ledger: Number(ledger.rows[0]?.total) };
}

/** The item at `index`, which the test has made sure exists. */
function nth<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) throw new Error(`No item ${String(index)}`);
  return item;
}

/** One adjustment in its own unit of work, as a request runs it; a refusal rolls it back. */
async function adjustInUnit(variant: Uuid, delta: number): Promise<string> {
  try {
    await units.run(
      {
        storeId: merchant.storeUuid,
        actor: { kind: 'system', task: 'inventory-concurrency-test' },
      },
      async () => {
        const result = await useCases.adjustInventory.execute({
          locationId: null,
          reason: 'correction',
          changes: [{ variantId: variant, change: { kind: 'delta', delta } }],
          actor: { type: 'system', id: null },
        });
        if (!result.ok) throw new Error(result.error.code);
      },
    );
    return 'ok';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

describe('the default location and levels (P2.3.1)', () => {
  it('gives a new store its default location, listed through the API', async () => {
    const reply = await harness.call('GET', path('/locations'), { cookie: merchant.cookie });

    expect(reply.status, reply.text).toBe(200);
    expect(reply.body.data).toEqual([
      expect.objectContaining({ name: 'Default location', isDefault: true, isActive: true }),
    ]);
  });

  it('gives every variant of a new product a level of zero', async () => {
    const created = await product(2);

    const reply = await harness.call(
      'GET',
      path(`/inventory/levels?productId=${created.productId}`),
      { cookie: merchant.cookie },
    );

    expect(reply.status, reply.text).toBe(200);
    expect(reply.body.data).toEqual(
      [...created.variantIds].sort().map((variantId): unknown =>
        expect.objectContaining({
          variantId,
          onHand: 0,
          available: 0,
          tracked: true,
          inventoryPolicy: 'deny',
          availableForSale: false,
          product: { id: created.productId, title: expect.stringMatching(/^Lamp /u) as unknown },
          variant: { title: expect.stringMatching(/^Size \d$/u) as unknown, sku: null },
        }),
      ),
    );
  });
});

describe('adjustments (P2.3.2, P2.3.4, P2.3.5)', () => {
  it('sets and adjusts, writes the ledger and the event, and lists the history', async () => {
    const created = await product(2);
    const [first, second] = created.variantIds as [string, string];

    const counted = await adjust({
      reason: 'received',
      changes: [
        { variantId: first, onHand: 12 },
        { variantId: second, delta: 5 },
      ],
    });
    const damaged = await adjust({ reason: 'damaged', changes: [{ variantId: first, delta: -2 }] });

    expect(counted.status, counted.text).toBe(200);
    expect(damaged.status, damaged.text).toBe(200);
    expect(damaged.body.levels).toEqual([
      expect.objectContaining({
        variantId: first,
        onHand: 10,
        available: 10,
        availableForSale: true,
      }),
    ]);
    const history = await harness.call(
      'GET',
      path(`/inventory/movements?productId=${created.productId}`),
      { cookie: merchant.cookie },
    );
    expect(history.status, history.text).toBe(200);
    expect(
      (history.body.data as { variantId: string; onHandDelta: number; reason: string }[]).map(
        ({ variantId, onHandDelta, reason }) => [variantId, onHandDelta, reason],
      ),
    ).toEqual(
      expect.arrayContaining([
        [first, -2, 'damaged'],
        [first, 12, 'received'],
        [second, 5, 'received'],
      ]),
    );
    expect(history.body.data).toHaveLength(3);
    expect((history.body.data as { actor: unknown }[])[0]?.actor).toEqual({
      type: 'user',
      id: merchant.userId,
    });
    const events = await system.query<{ payload: { onHand: number } }>(
      `select payload from platform.outbox_events
        where store_id = $1 and type = 'inventory.level_changed' and aggregate_id = $2
        order by id`,
      [merchant.storeUuid, created.variantUuids[0]],
    );
    expect(events.rows.map(({ payload }) => payload.onHand)).toEqual([12, 10]);
    expect(await stock(nth(created.variantUuids, 0))).toEqual({ onHand: 10, ledger: 10 });
  });

  it('refuses taking more than a stop-selling variant has, and changes nothing', async () => {
    const created = await product(2);
    const [first, second] = created.variantIds as [string, string];
    await adjust({ reason: 'received', changes: [{ variantId: first, onHand: 3 }] });

    const refused = await adjust({
      reason: 'theft_or_loss',
      changes: [
        { variantId: second, delta: 1 },
        { variantId: first, delta: -4 },
      ],
    });

    expect(refused.status, refused.text).toBe(409);
    expect(refused.body).toMatchObject({
      code: 'insufficient_stock',
      meta: { variantId: first, available: 3 },
    });
    expect(await stock(nth(created.variantUuids, 0))).toEqual({ onHand: 3, ledger: 3 });
    expect(await stock(nth(created.variantUuids, 1))).toEqual({ onHand: 0, ledger: 0 });
  });

  it('refuses a variant of another store as not found, by field', async () => {
    const other = await harness.merchantWithStore('inventory-other');
    const created = await harness.call('POST', `/admin/v1/stores/${other.storeId}/products`, {
      cookie: other.cookie,
      body: { title: 'Their lamp' },
    });
    const [variant] = created.body.variants as { id: string }[];

    const refused = await adjust({
      reason: 'correction',
      changes: [{ variantId: variant?.id, delta: 1 }],
    });

    expect(refused.status, refused.text).toBe(422);
    expect(refused.body.errors).toEqual([
      expect.objectContaining({ path: 'changes[0].variantId', code: 'not_found' }),
    ]);
  });

  it('answers 409 to the requests that come too late in a burst over HTTP', async () => {
    const created = await product(1);
    const [variant] = created.variantIds as [string];
    await adjust({ reason: 'received', changes: [{ variantId: variant, onHand: 5 }] });

    const replies = await Promise.all(
      Array.from({ length: 12 }, () =>
        adjust({ reason: 'correction', changes: [{ variantId: variant, delta: -1 }] }),
      ),
    );

    const statuses = replies.map(({ status }) => status).sort();
    expect(statuses.filter((status) => status === 200)).toHaveLength(5);
    expect(statuses.filter((status) => status === 409)).toHaveLength(7);
    expect(await stock(nth(created.variantUuids, 0))).toEqual({ onHand: 0, ledger: 0 });
  });
});

describe('the product list’s stock filter (CAT-006, P2-WP6)', () => {
  it('lists products with stock, and products whose tracked variants have none', async () => {
    const owner = await harness.merchantWithStore('inventory-filter');
    const create = async (title: string, variants: readonly Record<string, unknown>[]) => {
      const values = variants.map((_, index) => `V${String(index + 1)}`);
      const created = await harness.call('POST', `/admin/v1/stores/${owner.storeId}/products`, {
        cookie: owner.cookie,
        body: {
          title,
          options: [{ name: 'Size', values }],
          variants: variants.map((variant, index) => ({
            optionValues: [values[index]],
            ...variant,
          })),
        },
      });
      expect(created.status, created.text).toBe(201);
      return (created.body.variants as { id: string }[]).map(({ id }) => id);
    };
    const [stocked] = await create('Stocked', [{}, {}]);
    await create('Empty', [{}]);
    await create('Untracked', [{ inventoryTracked: false }]);
    const adjusted = await harness.call(
      'POST',
      `/admin/v1/stores/${owner.storeId}/inventory/adjustments`,
      {
        cookie: owner.cookie,
        body: { reason: 'received', changes: [{ variantId: stocked, onHand: 2 }] },
      },
    );
    expect(adjusted.status, adjusted.text).toBe(200);

    const titles = async (stock: string) => {
      const listed = await harness.call(
        'GET',
        `/admin/v1/stores/${owner.storeId}/products?stock=${stock}&sort=title`,
        { cookie: owner.cookie },
      );
      expect(listed.status, listed.text).toBe(200);
      return (listed.body.data as { title: string }[]).map(({ title }) => title);
    };
    expect(await titles('in_stock')).toEqual(['Stocked']);
    expect(await titles('out_of_stock')).toEqual(['Empty']);
  });
});

describe('concurrency (P2.3.6, P2-WP3 Verify)', () => {
  it('lets exactly 10 of 100 concurrent decrements take the 10 units of a stop-selling variant', async () => {
    const created = await product(1, 'deny');
    const variant = nth(created.variantUuids, 0);
    expect(await adjustInUnit(variant, 10)).toBe('ok');

    const outcomes = await Promise.all(
      Array.from({ length: 100 }, () => adjustInUnit(variant, -1)),
    );

    expect(outcomes.filter((outcome) => outcome === 'ok')).toHaveLength(10);
    expect(outcomes.filter((outcome) => outcome === 'insufficient_stock')).toHaveLength(90);
    expect(await stock(variant)).toEqual({ onHand: 0, ledger: 0 });
    const movements = await system.query<{ count: string }>(
      'select count(*) from tenant.inventory_movements where store_id = $1 and variant_id = $2',
      [merchant.storeUuid, variant],
    );
    expect(Number(movements.rows[0]?.count)).toBe(11);
  });

  it('keeps the ledger summing to the level under random concurrent changes (property)', async () => {
    const created = await product(3, 'deny');
    const variants = created.variantUuids;

    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            variant: fc.integer({ min: 0, max: variants.length - 1 }),
            delta: fc.integer({ min: -5, max: 5 }).filter((delta) => delta !== 0),
          }),
          { minLength: 1, maxLength: 30 },
        ),
        async (changes) => {
          await Promise.all(
            changes.map(({ variant, delta }) => adjustInUnit(nth(variants, variant), delta)),
          );
          for (const variant of variants) {
            const { onHand, ledger } = await stock(variant);
            expect(onHand).toBe(ledger);
            expect(onHand).toBeGreaterThanOrEqual(0);
          }
        },
      ),
      { numRuns: 15 },
    );
  });

  it('never deadlocks two adjustments that change the same variants in opposite orders', async () => {
    const created = await product(2, 'continue');
    const [first, second] = created.variantUuids as [Uuid, Uuid];
    const both = (order: readonly Uuid[]) =>
      units.run(
        { storeId: merchant.storeUuid, actor: { kind: 'system', task: 'test' } },
        async () => {
          const result = await useCases.adjustInventory.execute({
            locationId: null,
            reason: 'correction',
            changes: order.map((variantId) => ({ variantId, change: { kind: 'delta', delta: 1 } })),
            actor: { type: 'system', id: null },
          });
          if (!result.ok) throw new Error(result.error.code);
        },
      );

    await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        both(index % 2 === 0 ? [first, second] : [second, first]),
      ),
    );

    expect(await stock(first)).toEqual({ onHand: 20, ledger: 20 });
    expect(await stock(second)).toEqual({ onHand: 20, ledger: 20 });
  });
});

describe('the ledger is append-only (NFR-DATA-03)', () => {
  it('cannot be changed or emptied by the runtime role', async () => {
    const runtime = new Pool({ connectionString: services.database.runtime });
    try {
      const client = await runtime.connect();
      try {
        await client.query('begin');
        await client.query("select set_config('app.store_id', $1, true)", [merchant.storeUuid]);
        await expect(
          client.query('update tenant.inventory_movements set on_hand_delta = 0'),
        ).rejects.toThrow(/permission denied/);
        await client.query('rollback');
      } finally {
        client.release();
      }
    } finally {
      await runtime.end();
    }
  });
});
