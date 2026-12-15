// The parts of a page of products a shopper narrows (SFR-004, SFR-005): the filter form, the
// filters applied and the links between pages, shared by the collection and search pages. Every
// choice is in the page's address (`readListing`, `listingUrl`), and the form submits with GET,
// so filtering, sorting and paging work without JavaScript and their pages can be shared.
import {
  Form,
  hasFilters,
  LISTING_FIELDS,
  Link,
  listingUrl,
  formatMoney,
  optionFieldValue,
  priceFieldValue,
  type ProductListing,
  type ProductSort,
  type RouteContext,
  type StorefrontFacets,
  storeMoney,
  withoutFilters,
} from '@sb/theme-sdk';
import { type JSX, useId } from 'react';

import { t } from '../text.ts';

type FacetValue = StorefrontFacets['vendors'][number];

/** How each sort is named; `null` is the page's own order: relevance, or the collection's. */
const SORT_LABELS = {
  title: 'listing.sorts.titleAscending',
  '-title': 'listing.sorts.titleDescending',
  price: 'listing.sorts.priceAscending',
  '-price': 'listing.sorts.priceDescending',
  createdAt: 'listing.sorts.oldest',
  '-createdAt': 'listing.sorts.newest',
} as const satisfies Record<ProductSort, string>;

/** The order sorts are offered in. */
const SORTS: readonly ProductSort[] = ['-createdAt', 'price', '-price', 'title', '-title'];

function FacetGroup({
  legend,
  name,
  values,
  chosen,
  fieldValue = (value) => value,
}: {
  readonly legend: string;
  readonly name: string;
  readonly values: readonly FacetValue[];
  readonly chosen: readonly string[];
  readonly fieldValue?: (value: string) => string;
}): JSX.Element | null {
  if (values.length === 0) return null;
  return (
    <fieldset className="filters__group">
      <legend className="filters__legend">{legend}</legend>
      <ul className="filters__values">
        {values.map(({ value, count }) => (
          <li key={value}>
            <label className="filters__choice">
              <input
                type="checkbox"
                name={name}
                value={fieldValue(value)}
                defaultChecked={chosen.includes(value)}
              />
              <span>{t('listing.facetValue', { value, count })}</span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

function PriceField({
  label,
  name,
  amount,
}: {
  readonly label: string;
  readonly name: string;
  readonly amount: number | null;
}): JSX.Element {
  const id = useId();
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <input
        className="input"
        id={id}
        name={name}
        inputMode="decimal"
        autoComplete="off"
        defaultValue={priceFieldValue(amount)}
      />
    </div>
  );
}

function SortField({
  listing,
  relevance,
}: {
  readonly listing: ProductListing;
  readonly relevance: boolean;
}): JSX.Element {
  const id = useId();
  return (
    <div className="field filters__sort">
      <label className="field__label" htmlFor={id}>
        {t('listing.sortBy')}
      </label>
      <select
        className="select"
        id={id}
        name={LISTING_FIELDS.sort}
        defaultValue={listing.sort ?? ''}
      >
        <option value="">
          {t(relevance ? 'listing.sorts.relevance' : 'listing.sorts.featured')}
        </option>
        {SORTS.map((sort) => (
          <option key={sort} value={sort}>
            {t(SORT_LABELS[sort])}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * The filter form: the sort, then each facet with its counts. Without facets (search is
 * unavailable, or the section shows none) only the sort is offered. On the search page the words
 * go along in a hidden field.
 */
export function ListingFilters({
  route,
  listing,
  facets,
  words = null,
}: {
  readonly route: RouteContext;
  readonly listing: ProductListing;
  readonly facets: StorefrontFacets | null;
  readonly words?: string | null;
}): JSX.Element {
  const headingId = useId();
  const { availability } = facets ?? { availability: null };
  return (
    // A route's path starts with `/` (`RouteContext.path`).
    <Form action={route.path as `/${string}`} className="filters" aria-labelledby={headingId}>
      <h2 className="visually-hidden" id={headingId}>
        {t('listing.filters')}
      </h2>
      {words === null ? null : <input type="hidden" name={LISTING_FIELDS.q} value={words} />}
      <SortField listing={listing} relevance={words !== null} />
      {facets === null ? null : (
        <details className="filters__panel" open={hasFilters(listing)}>
          <summary className="filters__summary">{t('listing.filters')}</summary>
          {availability !== null && availability.available > 0 ? (
            <fieldset className="filters__group">
              <legend className="filters__legend">{t('listing.availability')}</legend>
              <label className="filters__choice">
                <input
                  type="checkbox"
                  name={LISTING_FIELDS.available}
                  value="true"
                  defaultChecked={listing.available === true}
                />
                <span>
                  {t('listing.facetValue', {
                    value: t('listing.inStockOnly'),
                    count: availability.available,
                  })}
                </span>
              </label>
            </fieldset>
          ) : null}
          {facets.price === null ? null : (
            <fieldset className="filters__group filters__price">
              <legend className="filters__legend">{t('listing.price')}</legend>
              <PriceField
                label={t('listing.minPrice')}
                name={LISTING_FIELDS.minPrice}
                amount={listing.price.min}
              />
              <PriceField
                label={t('listing.maxPrice')}
                name={LISTING_FIELDS.maxPrice}
                amount={listing.price.max}
              />
            </fieldset>
          )}
          {facets.options.map((option) => (
            <FacetGroup
              key={option.name}
              legend={option.name}
              name={LISTING_FIELDS.options}
              values={option.values}
              chosen={
                listing.options.find(({ name }) => name.toLowerCase() === option.name.toLowerCase())
                  ?.values ?? []
              }
              fieldValue={(value) => optionFieldValue(option.name, value)}
            />
          ))}
          <FacetGroup
            legend={t('listing.vendor')}
            name={LISTING_FIELDS.vendors}
            values={facets.vendors}
            chosen={listing.vendors}
          />
          <FacetGroup
            legend={t('listing.productType')}
            name={LISTING_FIELDS.productTypes}
            values={facets.productTypes}
            chosen={listing.productTypes}
          />
          <FacetGroup
            legend={t('listing.tag')}
            name={LISTING_FIELDS.tags}
            values={facets.tags}
            chosen={listing.tags}
          />
        </details>
      )}
      <button type="submit" className="button">
        {t('listing.apply')}
      </button>
    </Form>
  );
}

interface AppliedFilter {
  readonly key: string;
  readonly text: string;
  readonly without: ProductListing;
}

/** Each filter applied, with the listing as it would be without it, from the first page. */
function appliedFilters(listing: ProductListing): AppliedFilter[] {
  const from = { ...listing, cursor: null };
  const each = (kind: 'vendors' | 'productTypes' | 'tags'): AppliedFilter[] =>
    listing[kind].map((value) => ({
      key: `${kind}:${value}`,
      text: value,
      without: { ...from, [kind]: listing[kind].filter((other) => other !== value) },
    }));
  const options = listing.options.flatMap(({ name, values }) =>
    values.map((value) => ({
      key: `option:${name}:${value}`,
      text: `${name}: ${value}`,
      without: {
        ...from,
        options: listing.options.map((option) =>
          option.name === name
            ? { name, values: option.values.filter((other) => other !== value) }
            : option,
        ),
      },
    })),
  );
  const available =
    listing.available === null
      ? []
      : [
          {
            key: 'available',
            text: t(listing.available ? 'listing.inStock' : 'listing.soldOut'),
            without: { ...from, available: null },
          },
        ];
  const { min, max } = listing.price;
  const price = (bound: 'min' | 'max', amount: number | null): AppliedFilter[] => {
    if (amount === null) return [];
    const message = bound === 'min' ? 'listing.priceAtLeast' : 'listing.priceAtMost';
    const text = t(message, { price: formatMoney(storeMoney(amount)) });
    return [
      {
        key: `price:${bound}`,
        text,
        without: { ...from, price: { ...listing.price, [bound]: null } },
      },
    ];
  };
  return [
    ...available,
    ...price('min', min),
    ...price('max', max),
    ...options,
    ...each('vendors'),
    ...each('productTypes'),
    ...each('tags'),
  ];
}

/** The filters applied, each a link that removes it, and one that removes them all. */
export function ActiveFilters({
  route,
  listing,
}: {
  readonly route: RouteContext;
  readonly listing: ProductListing;
}): JSX.Element | null {
  const applied = appliedFilters(listing);
  if (applied.length === 0) return null;
  return (
    <nav className="active-filters" aria-label={t('listing.activeFilters')}>
      <ul>
        {applied.map(({ key, text, without }) => (
          <li key={key}>
            <Link
              to={listingUrl(route, without)}
              className="chip"
              aria-label={t('listing.removeFilter', { label: text })}
            >
              {text}
              <span aria-hidden="true"> ×</span>
            </Link>
          </li>
        ))}
        <li>
          <Link to={listingUrl(route, withoutFilters(listing))} className="active-filters__clear">
            {t('listing.clearAll')}
          </Link>
        </li>
      </ul>
    </nav>
  );
}

/** Links to the next page, and back to the first: cursors only go forward. */
export function Pagination({
  route,
  listing,
  nextCursor,
}: {
  readonly route: RouteContext;
  readonly listing: ProductListing;
  readonly nextCursor: string | null;
}): JSX.Element | null {
  if (nextCursor === null && listing.cursor === null) return null;
  return (
    <nav className="pagination" aria-label={t('listing.pages')}>
      {listing.cursor === null ? null : (
        <Link
          to={listingUrl(route, { ...listing, cursor: null })}
          className="button button--secondary"
        >
          {t('listing.firstPage')}
        </Link>
      )}
      {nextCursor === null ? null : (
        <Link to={listingUrl(route, { ...listing, cursor: nextCursor })} className="button">
          {t('listing.nextPage')}
        </Link>
      )}
    </nav>
  );
}
