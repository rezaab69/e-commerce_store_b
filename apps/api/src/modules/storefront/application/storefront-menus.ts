// Menus for a storefront (P3-WP6; API design §10.3): a menu of the content module with every link
// resolved to where it goes. The catalog and the content decide what shoppers may see: an
// item that links to something they cannot see is left out with its children.
import type { Uuid } from '@sb/core';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { ShownContent, ShownMenuItem, ShownMenus } from '../../content/index.ts';

type InStore = <T>(context: StoreContext, fn: () => Promise<T>) => Promise<T>;

type MenuReference = Parameters<ShownMenus['menu']>[0];

interface Handled {
  readonly id: Uuid;
  readonly handle: string;
}

export interface StorefrontMenuDependencies {
  readonly inStore: InStore;
  readonly menus: Pick<ShownMenus, 'menu'>;
  readonly content: Pick<ShownContent, 'pages' | 'blogs'>;
  /** What shoppers may see, as `StorefrontCatalog` decides it. */
  readonly catalog: {
    productsByIds(ids: readonly Uuid[]): Promise<readonly Handled[]>;
    collectionsByIds(ids: readonly Uuid[]): Promise<readonly Handled[]>;
  };
}

export interface ResolvedMenuItem {
  readonly title: string;
  readonly href: string;
  readonly items: readonly ResolvedMenuItem[];
}

export interface ResolvedMenu {
  readonly id: Uuid;
  readonly handle: string;
  readonly title: string;
  readonly items: readonly ResolvedMenuItem[];
  /** Every product and collection the menu links to, shown or not: their changes change it. */
  readonly products: readonly Uuid[];
  readonly collections: readonly Uuid[];
  readonly pages: readonly Uuid[];
  readonly blogs: readonly Uuid[];
}

const FIXED_PATHS = { home: '/', search: '/search', collections: '/collections' } as const;

function linked(
  items: readonly ShownMenuItem[],
  type: 'product' | 'collection' | 'page' | 'blog',
): Uuid[] {
  return items.flatMap((item) => [
    ...(item.link.type === type ? [item.link.id] : []),
    ...linked(item.items, type),
  ]);
}

export class StorefrontMenus {
  readonly #deps: StorefrontMenuDependencies;

  constructor(deps: StorefrontMenuDependencies) {
    this.#deps = deps;
  }

  /** The menu, resolved for shoppers; `null` when the store has none by that reference. */
  menu(context: StoreContext, reference: MenuReference): Promise<ResolvedMenu | null> {
    return this.#deps.inStore(context, async () => {
      const menu = await this.#deps.menus.menu(reference);
      if (menu === null) return null;
      const products = [...new Set(linked(menu.items, 'product'))];
      const collections = [...new Set(linked(menu.items, 'collection'))];
      const pages = [...new Set(linked(menu.items, 'page'))];
      const blogs = [...new Set(linked(menu.items, 'blog'))];
      const [shownProducts, shownCollections, shownPages, shownBlogs] = await Promise.all([
        products.length === 0 ? [] : this.#deps.catalog.productsByIds(products),
        collections.length === 0 ? [] : this.#deps.catalog.collectionsByIds(collections),
        this.#deps.content.pages(pages),
        blogs.length === 0 ? [] : this.#deps.content.blogs(),
      ]);
      const paths = new Map<Uuid, string>([
        ...shownProducts.map(
          ({ id, handle }) => [id, `/products/${encodeURIComponent(handle)}`] as const,
        ),
        ...shownCollections.map(
          ({ id, handle }) => [id, `/collections/${encodeURIComponent(handle)}`] as const,
        ),
        ...shownPages.map(
          ({ id, handle }) => [id, `/pages/${encodeURIComponent(handle)}`] as const,
        ),
        ...shownBlogs.map(
          ({ id, handle }) => [id, `/blogs/${encodeURIComponent(handle)}`] as const,
        ),
      ]);
      const resolve = (items: readonly ShownMenuItem[]): ResolvedMenuItem[] =>
        items.flatMap((item) => {
          const { link } = item;
          let href: string | undefined;
          switch (link.type) {
            case 'url':
              href = link.url;
              break;
            case 'home':
            case 'search':
            case 'collections':
              href = FIXED_PATHS[link.type];
              break;
            case 'product':
            case 'collection':
            case 'page':
            case 'blog':
              href = paths.get(link.id);
              break;
          }
          return href === undefined
            ? []
            : [{ title: item.title, href, items: resolve(item.items) }];
        });
      return {
        id: menu.id,
        handle: menu.handle,
        title: menu.title,
        items: resolve(menu.items),
        products,
        collections,
        pages,
        blogs,
      };
    });
  }
}
