import { readFileSync } from 'node:fs';

import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  type BulkTestbed,
  bulkTestbed,
  PNG,
  TEST_STORE,
  TEST_USER,
} from '../test-support/testbed.ts';
import type { BulkActor, CreateRequest } from './jobs.ts';
import type { BulkJobRecord } from './ports.ts';
import { createBulkUseCases } from './use-cases.ts';

const ACTOR: BulkActor = { userId: TEST_USER, may: () => true };
const LOCATION = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e20' as Uuid;

const exported = (name: string): string =>
  readFileSync(new URL(`../test-support/exports/${name}.csv`, import.meta.url), 'utf8');

function world() {
  const bed = bulkTestbed();
  bed.locations.push({ id: LOCATION, name: 'Main', isDefault: true, isActive: true });
  return { bed, useCases: createBulkUseCases(bed.deps) };
}

type Asked = Partial<Omit<Extract<CreateRequest, { file: unknown }>, 'file'>>;

async function imported(
  { bed, useCases }: ReturnType<typeof world>,
  text: string,
  asked: Asked,
): Promise<BulkJobRecord & { readonly issues: { line: number; column: string | null }[] }> {
  const created = await useCases.createBulkJob.execute(TEST_STORE, ACTOR, {
    kind: 'product_import',
    file: { filename: 'export.csv', byteSize: text.length },
    dryRun: false,
    ...asked,
  });
  if (!created.ok) throw new Error(created.error.message);
  const { id } = created.value.job;
  bed.files.put(`stores/${TEST_STORE}/bulk/${id}/input.csv`, text);
  await useCases.startBulkJob.execute(ACTOR, id);
  await useCases.runBulkJob.execute(TEST_STORE, id, bed.inStore);
  const job = bed.jobs.rows.get(id);
  if (job === undefined) throw new Error('no job');
  return { ...job, issues: [...job.issues] };
}

/** Every image of the file is there. */
function serveImages(bed: BulkTestbed, text: string): void {
  const addresses = [...new Set(text.match(/https:\/\/[^\s",]+/gu) ?? [])];
  for (const [index, address] of addresses.entries()) {
    bed.web.set(address, new Uint8Array([...PNG, index]));
  }
}

const levelsOf = (bed: BulkTestbed): Record<string, number> =>
  Object.fromEntries(
    [...bed.state.levels].map(([key, onHand]) => [
      bed.variants.find(({ id }) => key === `${LOCATION}|${id}`)?.sku ?? key,
      onHand,
    ]),
  );

const text = (bed: BulkTestbed, key: string | null): string =>
  new TextDecoder().decode(bed.files.objects.get(key ?? ''));

describe('importing the products of another platform (P6-WP10)', () => {
  it('imports those of Shopify with their stock and the texts of their images', async () => {
    const run = world();
    const file = exported('shopify-products');
    serveImages(run.bed, file);
    const job = await imported(run, file, { source: 'shopify' });
    expect(job).toMatchObject({
      status: 'succeeded',
      progressCurrent: 7,
      progressTotal: 7,
      summary: { created: 3, failed: 1 },
      // Shopify's product addresses are the same here.
      resultKey: null,
    });
    expect(job.issues).toEqual([
      expect.objectContaining({ line: 8, item: 'gift-card', column: 'Gift Card' }),
    ]);
    expect(levelsOf(run.bed)).toEqual({ 'LS-S-SA': 14, 'LS-L-NA': 3 });
    expect([...run.bed.altTexts.values()]).toEqual([
      'The shirt from the front',
      'The shirt from the back',
      'Sand',
      'A button',
    ]);
  });

  it('imports those of WooCommerce, and leaves the redirects from their old addresses', async () => {
    const run = world();
    const file = exported('woocommerce-products');
    serveImages(run.bed, file);
    const job = await imported(run, file, { source: 'woocommerce' });
    expect(job.summary).toEqual({ created: 4, updated: 0, unchanged: 0, failed: 2 });
    expect(job.progressCurrent).toBe(9);
    expect(text(run.bed, job.resultKey)).toBe(
      'from,to\r\n' +
        '/product/cafe-t-shirt,/products/café-t-shirt\r\n' +
        '/product/enamel-mug,/products/enamel-mug\r\n' +
        '/product/workshop,/products/workshop\r\n' +
        '/product/enamel-mug-2,/products/enamel-mug-2\r\n',
    );
    const view = await run.useCases.getBulkJob.execute(ACTOR, job.id);
    expect(view.ok && view.value.result?.filename).toBe('redirects-2026-12-10.csv');
    // Remarks are told by the file's own columns, and are no failures.
    expect(job.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ line: 1, column: 'Grouped products' }),
        expect.objectContaining({ line: 8, column: 'Published' }),
        expect.objectContaining({ line: 10, column: 'Parent' }),
      ]),
    );
  });

  it('changes nothing in a dry run, and says the same', async () => {
    const run = world();
    const file = exported('woocommerce-products');
    serveImages(run.bed, file);
    const job = await imported(run, file, { source: 'woocommerce', dryRun: true });
    expect(job.summary).toEqual({ created: 4, updated: 0, unchanged: 0, failed: 2 });
    expect(job.resultKey).toBeNull();
    expect(run.bed.state.products.size).toBe(0);
    expect(run.bed.state.levels.size).toBe(0);
  });

  it('leaves the stock of products the store has as it is', async () => {
    const run = world();
    const file = exported('shopify-products');
    serveImages(run.bed, file);
    await imported(run, file, { source: 'shopify' });
    run.bed.state.levels.clear();
    const again = await imported(run, file.replace('Linen Shirt', 'Linen shirt'), {
      source: 'shopify',
    });
    expect(again.summary).toMatchObject({ created: 0, updated: 1, unchanged: 2 });
    expect(run.bed.state.levels.size).toBe(0);
  });

  it('goes on where it was when its worker stopped', async () => {
    const run = world();
    const file = exported('woocommerce-products');
    serveImages(run.bed, file);
    const { catalog } = run.bed.deps;
    const importProduct = catalog.importProduct.bind(catalog);
    let calls = 0;
    catalog.importProduct = (...args) => {
      calls += 1;
      if (calls === 3) throw new Error('The worker stopped');
      return importProduct(...args);
    };
    await expect(imported(run, file, { source: 'woocommerce' })).rejects.toThrow('stopped');
    const [id] = [...run.bed.jobs.rows.keys()];
    if (id === undefined) throw new Error('no job');
    await run.useCases.runBulkJob.execute(TEST_STORE, id, run.bed.inStore);
    const job = run.bed.jobs.rows.get(id);
    expect(job).toMatchObject({ status: 'succeeded', summary: { created: 4, failed: 2 } });
    expect(calls).toBe(5);
    expect(text(run.bed, job?.resultKey ?? null).split('\r\n')).toHaveLength(6);
  });

  it('refuses a file whose columns do not say what is needed', async () => {
    const run = world();
    const none = await imported(run, 'Artikel,Preis\nTasse,5', { source: 'shopify' });
    expect(none).toMatchObject({ status: 'failed', failureReason: 'invalid_header' });
    const mapped = await imported(run, 'Artikel,Preis\nTasse,5', {
      source: 'shopify',
      columns: { Artikel: 'title', Preis: 'title' },
    });
    expect(mapped.failureReason).toBe('invalid_header');
  });

  it('reads a file of any shop by the columns the merchant maps', async () => {
    const run = world();
    const job = await imported(run, 'Artikel,Preis,Intern\nTasse,5,x\nKanne,zehn,y', {
      columns: { Artikel: 'handle', Preis: 'price', Intern: null },
    });
    // It has no title, and the second price is told by the name of its column.
    expect(job.issues).toEqual([
      expect.objectContaining({ line: 2, item: 'tasse' }),
      expect.objectContaining({ line: 3, column: 'Preis' }),
    ]);
    const priced = await imported(run, 'Handle,Title,Variant Price\nmug,Mug,150', {
      amountsIn: 'toman',
    });
    expect(priced.summary.created).toBe(1);
    expect(run.bed.productOf('mug')?.variants?.[0]?.priceAmount).toBe(150_000);
  });
});

describe('importing the customers of another platform (P6-WP10)', () => {
  const customers = { kind: 'customer_import' } as const;

  it('imports those of Shopify with their consent and address', async () => {
    const run = world();
    const job = await imported(run, exported('shopify-customers'), {
      ...customers,
      source: 'shopify',
    });
    expect(job.summary).toEqual({ created: 2, updated: 0, unchanged: 0, failed: 1 });
    expect(run.bed.state.customers.get('mina@example.com')?.customer.consent.accepted).toBe(true);
    expect(job.issues).toEqual([
      expect.objectContaining({ line: 3, item: 'jo@example.com' }),
      expect.objectContaining({ line: 4, column: 'Email' }),
    ]);
  });

  it('tells what the customers module refuses by the file’s columns', async () => {
    const run = world();
    const job = await imported(run, 'E-Mail,Vorname\nx@example.com,Broken', {
      ...customers,
      columns: { 'E-Mail': 'email', Vorname: 'firstName' },
    });
    expect(job.issues).toEqual([
      expect.objectContaining({ line: 2, item: 'x@example.com', column: null }),
    ]);
  });
});
