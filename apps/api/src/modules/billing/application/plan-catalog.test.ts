import type { Entitlements } from '@sb/contracts';
import { createUuidV7Generator, manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { PlanCatalog, type PlanCatalogRepository, type PlanRecord } from './plan-catalog.ts';

const entitlements: Entitlements = {
  'stores.max': 3,
  'staff.max': 5,
  'products.max': 10_000,
  'storage.max_bytes': 10_737_418_240,
  'themes.max_instances': 10,
  'domains.custom': true,
  'discounts.automatic': true,
  'checkout.abandoned_recovery': true,
  'analytics.reports': true,
  'api.access': false,
  'branding.remove_badge': false,
  transaction_fee_bps: 0,
  'support.level': 'standard',
};

const input = {
  code: 'growth',
  name: ' Growth ',
  priceMonthlyAmount: 100,
  priceAnnualAmount: 1_000,
  currencyCode: 'IRR',
  entitlements,
  visibility: 'public',
} as const;

const operator = { staffId: null, operator: 'ada' };

function setup() {
  const ids = createUuidV7Generator();
  let rows: PlanRecord[] = [];
  const invalidated: (Uuid | undefined)[] = [];
  const repository: PlanCatalogRepository = {
    list: () => Promise.resolve(rows),
    publish: (plan) => {
      const versions = rows.filter(({ code }) => code === plan.code).map(({ version }) => version);
      const added = { id: ids.next(), ...plan, version: Math.max(0, ...versions) + 1 };
      rows = [
        ...rows.map((row) =>
          row.code === plan.code ? { ...row, visibility: 'legacy' as const } : row,
        ),
        added,
      ];
      return Promise.resolve(added);
    },
    setVisibility: (id, visibility) => {
      rows = rows.map((row) => (row.id === id ? { ...row, visibility } : row));
      return Promise.resolve(rows.find((row) => row.id === id) ?? null);
    },
  };
  const catalog = new PlanCatalog(repository, manualClock('2026-12-26T10:00:00Z'), {
    invalidate: (storeId) => {
      invalidated.push(storeId);
      return Promise.resolve();
    },
  });
  return { catalog, invalidated };
}

describe('PlanCatalog (P7.1.1)', () => {
  it('publishes a change as a new version, and tells every process', async () => {
    const { catalog, invalidated } = setup();
    await catalog.publish(input, operator);
    const [first] = await catalog.list();
    // As an operator changes a price: the version there is, edited.
    const second = await catalog.publish({ ...input, ...first, priceMonthlyAmount: 200 }, operator);

    expect(second).toMatchObject({ ok: true, value: { version: 2, name: 'Growth' } });
    expect((await catalog.list()).map(({ version, visibility }) => [version, visibility])).toEqual([
      [1, 'legacy'],
      [2, 'public'],
    ]);
    expect(second.ok && second.value.id).not.toBe(first?.id);
    expect(invalidated).toEqual([undefined, undefined]);
  });

  it('refuses what does not fit the vocabulary, field by field', async () => {
    const { catalog } = setup();
    const refused = await catalog.publish(
      {
        ...input,
        code: 'Bad Code',
        name: '',
        priceMonthlyAmount: 1.5,
        currencyCode: 'XXZ',
        entitlements: { ...entitlements, 'staff.max': -1 },
      },
      operator,
    );
    expect(refused.ok ? [] : refused.error.issues.map(({ path }) => path)).toEqual([
      'code',
      'name',
      'priceMonthlyAmount',
      'currencyCode',
      'entitlements.staff.max',
    ]);
    expect(await catalog.list()).toEqual([]);
  });

  it('hides and retires a version, but never the last one trials start on', async () => {
    const { catalog } = setup();
    const growth = await catalog.publish(input, operator);
    const pro = await catalog.publish({ ...input, code: 'pro' }, operator);
    if (!growth.ok || !pro.ok) throw new Error('not published');

    expect(await catalog.setVisibility(pro.value.id, 'legacy', operator)).toMatchObject({
      ok: true,
      value: { visibility: 'legacy' },
    });
    expect(await catalog.setVisibility(growth.value.id, 'legacy', operator)).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    expect(await catalog.setVisibility(growth.value.id, 'hidden', operator)).toMatchObject({
      ok: true,
    });
    expect(
      await catalog.setVisibility(createUuidV7Generator().next(), 'hidden', operator),
    ).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });
});
