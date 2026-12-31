import { ArrowIcon, colorScheme } from '@sb/theme-base/kit';
import {
  css,
  defineSection,
  editable,
  editableAttributes,
  Link,
  s,
  type StorefrontClient,
  type StorefrontCollection,
  type StorefrontProductSummary,
} from '@sb/theme-sdk';
import type { JSX } from 'react';

import { Rail, type RailLabels } from '../client/rail.tsx';
import { Tabs } from '../client/tabs.tsx';
import { PieceRow } from '../components/piece-card.tsx';
import { t } from '../text.ts';

const TABS_MAX = 4;
/** How many collections a store that picked none starts with. */
const FIRST_COLLECTIONS = 3;

interface Shelf {
  readonly collection: StorefrontCollection;
  readonly products: readonly StorefrontProductSummary[];
}

/** The collections that have something to show, with it. */
async function shelvesOf(
  storefront: StorefrontClient,
  { collections, count }: { readonly collections: readonly string[]; readonly count: number },
): Promise<Shelf[]> {
  const chosen =
    collections.length === 0
      ? await storefront.collections.all({ limit: FIRST_COLLECTIONS })
      : await storefront.collections.list(collections);
  const shelves = await Promise.all(
    chosen.map(async (collection) => ({
      collection,
      products: await storefront.collections.products(collection.id, { limit: count }),
    })),
  );
  return shelves.filter(({ products }) => products.length > 0);
}

const railLabels = (): RailLabels => ({
  previous: t('rail.previous'),
  next: t('rail.next'),
});

function ShelfRow({
  shelf: { collection, products },
  showVendor,
}: {
  readonly shelf: Shelf;
  readonly showVendor: boolean;
}): JSX.Element {
  return (
    <>
      <Rail className="rail--pieces" labels={railLabels()}>
        <PieceRow products={products} showVendor={showVendor} />
      </Rail>
      <p className="rail__all">
        <Link to={`/collections/${encodeURIComponent(collection.handle)}`} className="quiet-link">
          <span>{t('rail.all', { title: collection.title })}</span> <ArrowIcon />
        </Link>
      </p>
    </>
  );
}

/** Pieces of up to four collections, each behind its tab, in a row to swipe through. */
export const productRail = defineSection({
  type: 'product-rail',
  name: 'sections.productRail.name',
  category: 'products',
  maxPerTemplate: 4,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    collections: s.collectionList({
      label: 'settings.collections',
      info: 'sections.productRail.settings.collectionsInfo',
      max: TABS_MAX,
    }),
    count: s.range({ label: 'settings.productCount', min: 4, max: 12, step: 1, default: 8 }),
    showVendor: s.checkbox({ label: 'settings.showVendor' }),
    colorScheme: colorScheme(),
  },
  presets: [
    { name: 'sections.productRail.name' },
    { name: 'presets.newArrivals', settings: { heading: 'placeholders.newArrivals' } },
  ],
  loader: ({ settings, storefront }) => shelvesOf(storefront, settings),
  Component: ({ settings, data }) => {
    const [first, ...others] = data ?? [];
    if (first === undefined) return null;
    const heading = settings.heading ?? t('rail.heading');
    return (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width">
          <div className="section__header">
            <h2 {...editable('heading')}>{heading}</h2>
          </div>
          {others.length === 0 ? (
            <ShelfRow shelf={first} showVendor={settings.showVendor} />
          ) : (
            <Tabs
              label={heading}
              tabs={[first, ...others].map((shelf) => ({
                id: shelf.collection.id,
                label: shelf.collection.title,
                panel: <ShelfRow shelf={shelf} showVendor={settings.showVendor} />,
              }))}
            />
          )}
        </div>
      </section>
    );
  },
  styles: css`
    .rail {
      position: relative;
    }
    .rail__track {
      overflow-x: auto;
      overscroll-behavior-x: contain;
      scroll-snap-type: x mandatory;
      scrollbar-width: none;
      /* Room for the focus rings of the cards in it. */
      margin-block: -0.5rem;
      margin-inline: calc(-1 * var(--gutter));
      padding-block: 0.5rem;
      padding-inline: var(--gutter);
      scroll-padding-inline: var(--gutter);
    }
    .rail__track::-webkit-scrollbar {
      display: none;
    }
    .rail__items {
      display: grid;
      grid-auto-columns: min(62%, 17rem);
      grid-auto-flow: column;
      gap: 1rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .rail__items > li {
      scroll-snap-align: start;
    }
    .rail__buttons {
      display: none;
    }
    .rail__button--previous .icon {
      transform: scaleX(-1);
    }
    [dir='rtl'] .rail__button--previous .icon {
      transform: none;
    }
    .rail__button[aria-disabled='true'],
    .slides__arrow[aria-disabled='true'] {
      opacity: 0.35;
      cursor: default;
    }
    .rail__all {
      margin-block: 2rem 0;
      text-align: center;
    }
    @media (min-width: 48em) {
      .rail__items {
        grid-auto-columns: calc((100% - 3rem) / 3);
        gap: 1.5rem;
      }
      .rail__buttons {
        display: flex;
        position: absolute;
        inset-block-end: calc(100% + 1.5rem);
        inset-inline-end: 0;
      }
    }
    @media (min-width: 60em) {
      .rail__items {
        grid-auto-columns: calc((100% - 4.5rem) / 4);
      }
    }
    .tabs__list {
      display: flex;
      gap: 0 2rem;
      margin-block-end: 1.5rem;
      margin-inline: calc(-1 * var(--gutter));
      padding-inline: var(--gutter);
      overflow-x: auto;
      scrollbar-width: none;
    }
    .tabs__list [role='tab'] {
      flex: none;
      min-block-size: 2.75rem;
      padding: 0;
      border: 0;
      border-block-end: 2px solid transparent;
      background: none;
      color: inherit;
      font: inherit;
      cursor: pointer;
    }
    .tabs__list [role='tab']:hover {
      border-block-end-color: var(--c-line);
    }
    .tabs__list [aria-selected='true'],
    .tabs__list [aria-selected='true']:hover {
      border-block-end-color: currentColor;
    }
    .tabs__list [role='tab']:focus-visible {
      outline-offset: -2px;
    }
    @media (min-width: 48em) {
      .tabs__list {
        padding-inline-end: 8rem;
      }
    }
  `,
});
