// The search queue's rules (data model §4): a tenant table indexed by store first, one row per
// changed target, and the declared checks. The migration lint and the integration tests prove the
// SQL; this proves the schema the queries are built from.
import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { SEARCH_TARGET_KINDS, searchIndexQueue } from './index.ts';

describe('the search queue', () => {
  it('keeps one row per changed product or collection of a store, oldest first by store', () => {
    const config = getTableConfig(searchIndexQueue);

    expect(config.schema).toBe('tenant');
    expect(config.foreignKeys).toEqual([]);
    expect(
      config.uniqueConstraints.map(({ columns }) => columns.map(({ name }) => name)),
    ).toContainEqual(['storeId', 'targetKind', 'targetId']);
    expect(
      config.indexes.map(({ config: index }) =>
        index.columns.map((c) => ('name' in c ? c.name : null)),
      ),
    ).toEqual([['storeId', 'enqueuedAt', 'id']]);
    expect(config.checks.map(({ name }) => name).sort()).toEqual([
      'search_index_queue_revision_check',
      'search_index_queue_target_kind_check',
    ]);
    expect(SEARCH_TARGET_KINDS).toEqual(['product', 'collection']);
  });
});
