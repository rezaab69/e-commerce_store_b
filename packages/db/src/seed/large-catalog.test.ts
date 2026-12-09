import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import {
  LARGE_CATALOG_SIZE,
  largeCatalogLevelsStatement,
  largeCatalogSeed,
  largeCatalogStatements,
} from './large-catalog.ts';
import { SEED_EPOCH } from './seed.ts';

const STORE = '019b76da-a800-7053-9d1a-182bfa3f2eb9';
const dialect = new PgDialect();

describe('the large catalog (testing strategy §7)', () => {
  it('writes products, options and variants of one store, idempotently', () => {
    const queries = largeCatalogStatements(STORE).map((statement) => dialect.sqlToQuery(statement));

    expect(queries.map(({ sql }) => /insert into (tenant\.\w+)/.exec(sql)?.[1])).toEqual([
      'tenant.products',
      'tenant.product_options',
      'tenant.product_variants',
      'tenant.product_variants',
    ]);
    for (const { sql, params } of queries) {
      expect(sql.trimEnd()).toMatch(/on conflict do nothing$/);
      expect(params).toContain(STORE);
      expect(params).toContain(LARGE_CATALOG_SIZE);
      // Identifiers are UUIDv8: the version and variant digits are stamped on the digest.
      expect(sql).toContain("placing '8' from 13) placing 'a' from 17)::uuid");
    }
    expect(queries[0]?.params).toContain(SEED_EPOCH);
  });

  it('gives the store’s live variants a level of zero at its default location, idempotently', () => {
    const { sql, params } = dialect.sqlToQuery(largeCatalogLevelsStatement(STORE));

    expect(sql).toMatch(/^\s*insert into tenant\.inventory_levels/);
    expect(sql).toContain('l.is_default');
    expect(sql).toContain('v.deleted_at is null');
    expect(sql.trimEnd()).toMatch(/on conflict do nothing$/);
    expect(params).toContain(STORE);
  });

  it('takes a smaller size for tests, and is a step of the seed', () => {
    const [products] = largeCatalogStatements(STORE, 25).map((statement) =>
      dialect.sqlToQuery(statement),
    );
    expect(products?.params).toContain(25);
    expect(largeCatalogSeed().name).toBe('large-catalog');
  });
});
