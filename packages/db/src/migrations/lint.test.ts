import { describe, expect, it } from 'vitest';

import { parseMigration } from './files.ts';
import { lintMigration, lintMigrations } from './lint.ts';

const LOCK = "SET LOCAL lock_timeout = '5s';\n--> statement-breakpoint\n";

/** A tenant table as drizzle-kit writes it, completed by hand as the review requires. */
const TENANT_TABLE = [
  'CREATE TABLE "tenant"."products" (',
  '\t"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,',
  '\t"store_id" uuid NOT NULL,',
  '\t"title" text NOT NULL,',
  '\tCONSTRAINT "products_store_id_id_key" UNIQUE("store_id","id")',
  ');',
  '--> statement-breakpoint',
  'ALTER TABLE "tenant"."products" ENABLE ROW LEVEL SECURITY;',
  '--> statement-breakpoint',
  'ALTER TABLE "tenant"."products" FORCE ROW LEVEL SECURITY;',
  '--> statement-breakpoint',
  'CREATE INDEX "products_store_id_title_idx" ON "tenant"."products" USING btree ("store_id","title");',
  '--> statement-breakpoint',
  'CREATE POLICY "store_isolation" ON "tenant"."products" AS PERMISSIVE FOR ALL TO public',
  '  USING (store_id = (select tenant.current_store_id()))',
  '  WITH CHECK (store_id = (select tenant.current_store_id()));',
].join('\n');

function rules(sql: string, tag = '0005_test'): string[] {
  return lintMigration(parseMigration(tag, sql)).map(({ rule }) => rule);
}

function without(sql: string, line: string): string {
  return sql.replace(line, '');
}

describe('lintMigration', () => {
  it('accepts a complete tenant table', () => {
    expect(rules(LOCK + TENANT_TABLE)).toEqual([]);
  });

  describe('lock timeout', () => {
    it('requires a lock timeout as the first statement', () => {
      expect(rules(TENANT_TABLE)).toEqual(['lock-timeout']);
      expect(rules(`${TENANT_TABLE};\n${LOCK}`)).toEqual(['lock-timeout']);
    });

    it('requires SET LOCAL inside a transaction and SET outside one', () => {
      expect(rules("SET lock_timeout = '5s';\nselect 1;")).toEqual(['lock-timeout']);
      expect(rules("-- sb:no-transaction\nSET lock_timeout = '5s';\nselect 1;")).toEqual([]);
      expect(rules("-- sb:no-transaction\nSET LOCAL lock_timeout = '5s';\nselect 1;")).toEqual([
        'lock-timeout',
      ]);
      expect(rules('SET LOCAL lock_timeout TO 3000;\nselect 1;')).toEqual([]);
    });
  });

  describe('tenant tables', () => {
    it.each([
      ['tenant-store-id', '\t"store_id" uuid NOT NULL,'],
      [
        'tenant-unique-store-id-id',
        ',\n\tCONSTRAINT "products_store_id_id_key" UNIQUE("store_id","id")',
      ],
      ['tenant-rls-enabled', 'ALTER TABLE "tenant"."products" ENABLE ROW LEVEL SECURITY;'],
      ['tenant-rls-forced', 'ALTER TABLE "tenant"."products" FORCE ROW LEVEL SECURITY;'],
    ])('reports %s', (rule, line) => {
      expect(rules(LOCK + without(TENANT_TABLE, line))).toEqual([rule]);
    });

    it('requires the store isolation policy, on reads and on writes', () => {
      const noPolicy = TENANT_TABLE.slice(0, TENANT_TABLE.indexOf('CREATE POLICY'));
      const readOnly = TENANT_TABLE.replace(
        '\n  WITH CHECK (store_id = (select tenant.current_store_id()))',
        '',
      );

      expect(rules(LOCK + noPolicy)).toEqual(['tenant-policy']);
      expect(rules(LOCK + readOnly)).toEqual(['tenant-policy']);
    });

    it('accepts the unique constraint added by a separate statement', () => {
      const separate = `${without(
        TENANT_TABLE,
        ',\n\tCONSTRAINT "products_store_id_id_key" UNIQUE("store_id","id")',
      )};\nALTER TABLE tenant.products ADD CONSTRAINT products_store_id_id_key UNIQUE (store_id, id);`;

      expect(rules(LOCK + separate)).toEqual([]);
    });

    it('accepts a partitioned table keyed by store_id, id and its partition key', () => {
      const partitioned = TENANT_TABLE.replace(
        '\t"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,',
        '\t"id" uuid DEFAULT uuidv7() NOT NULL,\n\t"occurred_at" timestamp with time zone NOT NULL,',
      )
        .replace(
          'CONSTRAINT "products_store_id_id_key" UNIQUE("store_id","id")\n);',
          'CONSTRAINT "products_pk" PRIMARY KEY("store_id","id","occurred_at")\n) PARTITION BY RANGE ("occurred_at");',
        )
        .replace('("store_id","title")', '("store_id","occurred_at")');
      const otherKey = partitioned.replace(
        'PARTITION BY RANGE ("occurred_at")',
        'PARTITION BY RANGE ("title")',
      );

      expect(rules(LOCK + partitioned)).toEqual([]);
      expect(rules(LOCK + otherKey)).toEqual(['tenant-unique-store-id-id']);
    });

    it('refuses to weaken the isolation of an existing table', () => {
      expect(
        rules(
          `${LOCK}ALTER TABLE "tenant"."orders" DISABLE ROW LEVEL SECURITY;\n` +
            'ALTER TABLE tenant.orders NO FORCE ROW LEVEL SECURITY;\n' +
            'DROP POLICY "store_isolation" ON "tenant"."orders";\n' +
            'ALTER TABLE "tenant"."orders" DROP COLUMN "store_id";',
        ),
      ).toEqual([
        'tenant-isolation-weakened',
        'tenant-isolation-weakened',
        'tenant-isolation-weakened',
        'tenant-isolation-weakened',
      ]);
    });
  });

  describe('foreign keys', () => {
    const VARIANTS =
      'CREATE TABLE "tenant"."variants" ("id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL, "store_id" uuid NOT NULL, "product_id" uuid NOT NULL, ' +
      'CONSTRAINT "variants_store_id_id_key" UNIQUE("store_id","id"));\n' +
      'ALTER TABLE "tenant"."variants" ENABLE ROW LEVEL SECURITY;\n' +
      'ALTER TABLE "tenant"."variants" FORCE ROW LEVEL SECURITY;\n' +
      'CREATE POLICY "store_isolation" ON "tenant"."variants" USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));\n';

    it('accepts a composite foreign key that starts with store_id', () => {
      expect(
        rules(
          `${LOCK}${VARIANTS}ALTER TABLE "tenant"."variants" ADD CONSTRAINT "variants_product_fk" FOREIGN KEY ("store_id","product_id") REFERENCES "tenant"."products"("store_id","id") ON DELETE no action ON UPDATE no action;`,
        ),
      ).toEqual([]);
    });

    it('refuses a single-column foreign key between tenant tables', () => {
      expect(
        rules(
          `${LOCK}${VARIANTS}ALTER TABLE "tenant"."variants" ADD CONSTRAINT "variants_product_fk" FOREIGN KEY ("product_id") REFERENCES "tenant"."products"("id");`,
        ),
      ).toEqual(['tenant-composite-foreign-key']);
    });

    it('refuses a reference from the control plane into the data plane', () => {
      expect(
        rules(
          `${LOCK}CREATE TABLE "platform"."notes" ("id" uuid PRIMARY KEY, "product_id" uuid, CONSTRAINT "notes_fk" FOREIGN KEY ("product_id") REFERENCES "tenant"."products"("id"));`,
        ),
      ).toEqual(['no-platform-to-tenant-reference']);
    });

    it('requires a constraint on an existing table to be added NOT VALID', () => {
      expect(
        rules(
          `${LOCK}ALTER TABLE "platform"."stores" ADD CONSTRAINT "stores_org_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id");`,
        ),
      ).toEqual(['validate-constraints-separately']);
      expect(
        rules(
          `${LOCK}ALTER TABLE "platform"."stores" ADD CONSTRAINT "stores_org_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") NOT VALID;\n` +
            'ALTER TABLE "platform"."stores" VALIDATE CONSTRAINT "stores_org_fk";',
        ),
      ).toEqual([]);
    });
  });

  describe('indexes', () => {
    it('requires every index of a tenant table to start with store_id', () => {
      expect(
        rules(
          LOCK +
            TENANT_TABLE.replace(
              'USING btree ("store_id","title")',
              'USING btree ("title","store_id")',
            ),
        ),
      ).toEqual(['tenant-index-store-id-first']);
    });

    it('requires an index on an existing table to be built concurrently, outside a transaction', () => {
      const plain =
        'CREATE INDEX "orders_store_id_placed_at_idx" ON "tenant"."orders" ("store_id", "placed_at");';
      const concurrent = plain.replace('INDEX', 'INDEX CONCURRENTLY');

      expect(rules(LOCK + plain)).toEqual(['concurrent-index']);
      expect(rules(LOCK + concurrent)).toEqual(['concurrent-index-outside-transaction']);
      expect(rules(`-- sb:no-transaction\nSET lock_timeout = '5s';\n${concurrent}`)).toEqual([]);
    });
  });

  it('refuses to create a schema, which the bootstrap owns', () => {
    expect(rules(`${LOCK}CREATE SCHEMA "tenant";`)).toEqual(['no-create-schema']);
  });

  it('names the migration and explains each issue', () => {
    const [issue] = lintMigration(parseMigration('0007_orders', 'select 1;'));

    expect(issue).toMatchObject({ tag: '0007_orders', rule: 'lock-timeout' });
    expect(issue?.message.length).toBeGreaterThan(20);
  });
});

describe('lintMigrations', () => {
  it('lints every migration', () => {
    expect(
      lintMigrations([
        parseMigration('0001_a', 'select 1;'),
        parseMigration('0002_b', 'select 2;'),
      ]).map(({ tag }) => tag),
    ).toEqual(['0001_a', '0002_b']);
  });
});
