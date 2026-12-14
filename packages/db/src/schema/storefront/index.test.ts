import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { publishableKeys } from './index.ts';

describe('publishable keys', () => {
  it('belong to the control plane, go with their store, and are unique', () => {
    const table = getTableConfig(publishableKeys);

    expect(table.schema).toBe('platform');
    expect(table.columns.find(({ name }) => name === 'key')?.isUnique).toBe(true);
    expect(table.foreignKeys.map(({ onDelete }) => onDelete)).toEqual(['cascade']);
    expect(table.checks.map(({ name }) => name)).toEqual(['publishable_keys_key_check']);
  });
});
