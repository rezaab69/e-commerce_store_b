import {
  BLOGS_MAX as CONTRACT_BLOGS_MAX,
  REDIRECT_IMPORT_ROWS_MAX,
  REDIRECTS_MAX,
} from '@sb/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { pagesTestbed } from '../test-support/pages-testbed.ts';
import { BLOGS_MAX } from './pages.ts';
import { REDIRECT_LIMITS } from './redirects.ts';

let bed: ReturnType<typeof pagesTestbed>;
beforeEach(() => {
  bed = pagesTestbed();
});

describe('redirects by hand (CNT-004)', () => {
  it('are found whatever way the old address is written', async () => {
    const { redirects, events } = bed;
    expect(await redirects.create('/Old-Page/', '/pages/new')).toMatchObject({
      ok: true,
      value: { from: '/old-page', to: '/pages/new', kind: 'manual' },
    });
    expect(await redirects.target('/OLD-page?utm=1')).toBe('/pages/new');
    expect(await redirects.target('/other')).toBeNull();
    expect(await redirects.target('nonsense')).toBeNull();
    expect(events).toEqual(['redirects.changed']);
  });

  it('refuse an address that has one, and what cannot be used', async () => {
    const { redirects } = bed;
    await redirects.create('/a', '/b');
    expect(await redirects.create('/A', '/c')).toMatchObject({
      error: { code: 'conflict', issues: [{ path: 'from', code: 'taken' }] },
    });
    expect(await redirects.create('a', '/c')).toMatchObject({
      error: { issues: [{ path: 'from', code: 'invalid_from' }] },
    });
    expect(await redirects.create('/c', 'javascript:alert(1)')).toMatchObject({
      error: { issues: [{ path: 'to', code: 'invalid_to' }] },
    });
  });

  it('are deleted once', async () => {
    const { redirects } = bed;
    const created = await redirects.create('/a', '/b');
    if (!created.ok) throw new Error('Created');
    expect(await redirects.delete(created.value.id)).toMatchObject({ ok: true });
    expect(await redirects.delete(created.value.id)).toMatchObject({
      error: { code: 'not_found' },
    });
    expect(await redirects.list({ limit: 10, after: null, search: null })).toEqual([]);
  });

  it('are imported from a file, and the rows that cannot be used are named', async () => {
    const { redirects } = bed;
    await redirects.create('/a', '/old');
    const csv = 'from,to\n/a,/new\n/b,/pages/b\nnope,/c\n/d,/d\n/b,/pages/b2\n';
    expect(await redirects.import(csv)).toMatchObject({
      ok: true,
      value: {
        created: 1,
        updated: 1,
        problems: [
          { line: 4, code: 'invalid_from' },
          { line: 5, code: 'leads_to_itself' },
        ],
      },
    });
    expect(await redirects.target('/a')).toBe('/new');
    expect(await redirects.target('/b')).toBe('/pages/b2');
    expect(await redirects.import('x\ny')).toMatchObject({ value: { created: 0, updated: 0 } });
    const tooMany = '/a,/b\n'.repeat(REDIRECT_LIMITS.import + 1);
    expect(await redirects.import(tooMany)).toMatchObject({
      error: { issues: [{ path: 'csv', code: 'too_many' }] },
    });
  });

  it('have the limits the contracts name', () => {
    expect(REDIRECT_LIMITS).toEqual({ store: REDIRECTS_MAX, import: REDIRECT_IMPORT_ROWS_MAX });
    expect(BLOGS_MAX).toBe(CONTRACT_BLOGS_MAX);
  });
});
