// What the store's apps add to its pages (API-008; P8-WP6; ADR-030): the blocks that sections show,
// and the windows and pixels of every page, each with the address of the app's page for this one.
// The address says which store and page it is, never who looks.
import type { StoreInfo } from '@sb/theme-sdk';
import { templateTypeOf } from '@sb/theme-sdk/document';

import type { AppFrames, AppPage } from '../tracking/consent.ts';
import type { StoreSnapshot } from './page-data.ts';

type Extension = NonNullable<StoreSnapshot['store']['appExtensions']>[number];

type Store = Pick<StoreSnapshot, 'store'>;

interface Place {
  readonly storeId: string;
  readonly locale: string;
  readonly page: AppPage;
}

function appAddress(address: string, { locale, page, storeId }: Place): string {
  const url = new URL(address);
  url.searchParams.set('store_id', storeId);
  url.searchParams.set('locale', locale);
  url.searchParams.set('page', page.kind);
  if (page.resourceId !== null) url.searchParams.set('resource_id', page.resourceId);
  return url.href;
}

/** The kind of page, as its template is called, and what it is about. */
export const pageOf = (templateKey: string, resourceId: string | null): AppPage => ({
  kind: templateTypeOf(templateKey) ?? 'page',
  resourceId,
});

const placed = ({ store }: Store, page: AppPage) => {
  const place: Place = { storeId: store.id, locale: store.defaultLocale, page };
  return ({ id, name, url }: Extension) => ({ id, name, url: appAddress(url, place) });
};

export function appBlocks(snapshot: Store, page: AppPage): NonNullable<StoreInfo['appBlocks']> {
  const on = placed(snapshot, page);
  return (snapshot.store.appExtensions ?? []).filter(({ kind }) => kind === 'block').map(on);
}

/** `undefined` without any, as in most stores. */
export function appFrames(snapshot: Store, page: AppPage): AppFrames | undefined {
  const on = placed(snapshot, page);
  const frames = (snapshot.store.appExtensions ?? []).flatMap((extension) => {
    const { consent, kind } = extension;
    return kind === 'block' ? [] : [{ ...on(extension), kind, consent }];
  });
  return frames.length === 0 ? undefined : { page, frames };
}
