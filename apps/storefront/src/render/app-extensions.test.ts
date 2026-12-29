// The addresses of what apps add to a page (ADR-030): the store and the page, never who looks.
import { describe, expect, it } from 'vitest';

import { appBlocks, appFrames, pageOf } from './app-extensions.ts';
import { STORE } from './seo-fixtures.ts';

const APP = 'app_01h455vb4pex5vsknk084sn02q';
const extension = (kind: 'block' | 'embed' | 'pixel', consent: 'none' | 'analytics') => ({
  id: `${APP}/${kind}`,
  kind,
  name: kind,
  url: `https://app.example.com/${kind}?plan=free`,
  consent,
});
const withApps = (...appExtensions: ReturnType<typeof extension>[]) => ({
  store: { ...STORE, appExtensions },
});
const PRODUCT = pageOf('product.wide', 'prod_1');

describe('what the apps of a store add to a page', () => {
  it('is told the store, the language, the kind of page and what it is about', () => {
    const snapshot = withApps(extension('block', 'none'), extension('embed', 'none'));
    const [block, ...others] = appBlocks(snapshot, PRODUCT);
    expect(others).toEqual([]);
    expect(block?.id).toBe(`${APP}/block`);
    const url = new URL(block?.url ?? '');
    expect(`${url.origin}${url.pathname}`).toBe('https://app.example.com/block');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      plan: 'free',
      store_id: snapshot.store.id,
      locale: snapshot.store.defaultLocale,
      page: 'product',
      resource_id: 'prod_1',
    });
  });

  it('is the windows and pixels of every page, with the consent each needs', () => {
    const snapshot = withApps(extension('pixel', 'analytics'), extension('block', 'none'));
    expect(appFrames(snapshot, pageOf('index', null))).toMatchObject({
      page: { kind: 'index', resourceId: null },
      frames: [{ id: `${APP}/pixel`, kind: 'pixel', consent: 'analytics' }],
    });
  });

  it('is nothing in a store without apps, also from an answer of an older API', () => {
    for (const snapshot of [withApps(), { store: STORE }]) {
      expect(appFrames(snapshot, PRODUCT)).toBeUndefined();
      expect(appBlocks(snapshot, PRODUCT)).toEqual([]);
    }
  });
});
