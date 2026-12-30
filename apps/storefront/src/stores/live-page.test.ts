import { describe, expect, it, vi } from 'vitest';

import type { NamedResource } from '@sb/theme-sdk/runtime';
import { resolveLivePage } from './live-page.ts';

const REWRITE = '/live/store_1/products/lamp?variant=v1';
const MISSING = '/live/store_1/missing/products/lamp';
const LAMP: NamedResource = { type: 'product', handle: 'lamp' };

describe('resolveLivePage', () => {
  it('renders a served page from its own route, without a lookup', async () => {
    const visible = vi.fn(() => Promise.resolve(true));
    expect(await resolveLivePage(REWRITE, { kind: 'served' }, visible)).toEqual({
      rewrite: REWRITE,
      status: 200,
    });
    expect(visible).not.toHaveBeenCalled();
  });

  it('answers a path no route serves with the 404 template, without a lookup', async () => {
    const visible = vi.fn(() => Promise.resolve(true));
    const page = { kind: 'missing', rewrite: MISSING } as const;
    expect(await resolveLivePage(REWRITE, page, visible)).toEqual({
      rewrite: MISSING,
      status: 404,
    });
    expect(visible).not.toHaveBeenCalled();
  });

  it('renders a resource shoppers can see, and answers 404 for one they cannot', async () => {
    const page = { kind: 'resource', resource: LAMP, missing: MISSING } as const;
    const seen: NamedResource[] = [];
    const lookUp = (visible: boolean) => (resource: NamedResource) => {
      seen.push(resource);
      return Promise.resolve(visible);
    };
    expect(await resolveLivePage(REWRITE, page, lookUp(true))).toEqual({
      rewrite: REWRITE,
      status: 200,
    });
    expect(await resolveLivePage(REWRITE, page, lookUp(false))).toEqual({
      rewrite: MISSING,
      status: 404,
    });
    expect(seen).toEqual([LAMP, LAMP]);
  });
});
