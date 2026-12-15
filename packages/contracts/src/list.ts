// The list conventions of API design §6.1, as building blocks of a list route's contract: cursor
// pagination, sorting by documented fields, expansion of related resources, range filters, free-text
// search, and the envelope every list answers with.
//
//   query: z.object({ ...pageQuery, sort: sortParam(['createdAt', 'title'], '-createdAt'),
//                     expand: expandParam(['variants', 'media']), ...rangeFilter('createdAt',
//                     z.iso.datetime()), q: searchParam }),
//   responses: { 200: listOf(Product), … }
import { z } from 'zod';

export const LIST_LIMIT_DEFAULT = 25;
export const LIST_LIMIT_MAX = 100;
/** Cursors are opaque: the API reads only those it issued, and none is longer than this. */
export const CURSOR_MAX_LENGTH = 512;
export const SEARCH_MAX_LENGTH = 200;

export const PageInfo = z
  .object({
    nextCursor: z.string().nullable().meta({
      description: 'Pass it as `cursor` to get the next page; `null` on the last page.',
    }),
    hasMore: z.boolean(),
  })
  .meta({ id: 'PageInfo', description: 'Where a page of a list ends (API design §6.1).' });

export type PageInfo = z.output<typeof PageInfo>;

/** The envelope of a list: one page of items, and where it ends. */
export function listOf<T extends z.ZodType>(
  item: T,
): z.ZodObject<{ data: z.ZodArray<T>; page: typeof PageInfo }> {
  return z.object({ data: z.array(item), page: PageInfo });
}

/** `limit` and `cursor`, the pagination of every list. */
export const pageQuery = Object.freeze({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(LIST_LIMIT_MAX)
    .default(LIST_LIMIT_DEFAULT)
    .meta({ description: `Items per page, at most ${String(LIST_LIMIT_MAX)}.` }),
  cursor: z
    .string()
    .min(1)
    .max(CURSOR_MAX_LENGTH)
    .optional()
    .meta({
      description:
        'The `page.nextCursor` of the previous page. Cursors are opaque and stay valid while the ' +
        'list changes; a cursor belongs to the sort it was issued for.',
    }),
});

/** A sort as a request writes it: `field` ascending, `-field` descending. */
export type SortValue<F extends string> = F | `-${F}`;

export interface SortOrder<F extends string> {
  readonly field: F;
  readonly direction: 'asc' | 'desc';
}

/** `field` → ascending, `-field` → descending. */
export function sortOrderOf<F extends string>(value: SortValue<F>): SortOrder<F> {
  return value.startsWith('-')
    ? // Verified boundary: a value with the prefix is `-${F}`.
      { field: value.slice(1) as F, direction: 'desc' }
    : { field: value as F, direction: 'asc' };
}

/** The schema of `sort`; `optin` lets a caller leave the parameter out, as its default allows. */
type SortParam<F extends string> = z.ZodType<
  SortOrder<F>,
  SortValue<F> | undefined,
  z.core.$ZodTypeInternals<SortOrder<F>, SortValue<F> | undefined> & { optin: 'optional' }
>;

/**
 * `sort`: one of the documented `fields`, ascending, or descending with a leading `-`. The handler
 * receives the parsed `SortOrder`.
 */
export function sortParam<const F extends string>(
  fields: readonly [F, ...F[]],
  defaultSort: NoInfer<SortValue<F>>,
): SortParam<F> {
  const values = fields.flatMap((field): string[] => [field, `-${field}`]);
  const schema = z
    // Verified boundary: `values` holds at least the two sorts of the first field.
    .enum(values as [string, ...string[]])
    .default(defaultSort)
    // Verified boundary: the enum admits only the sorts of `fields`.
    .transform((value) => sortOrderOf<F>(value as SortValue<F>))
    .meta({
      description: `\`field\` sorts ascending, \`-field\` descending. Default: \`${defaultSort}\`.`,
    });
  // Verified boundary: the input is a sort of `fields` or absent; the output its SortOrder.
  return schema as unknown as SortParam<F>;
}

/**
 * `expand`: a comma-separated subset of `names`, the related resources to include instead of
 * references (`expand=variants,media`). The handler receives the names, without repetitions.
 */
export function expandParam<const E extends string>(
  names: readonly [E, ...E[]],
): z.ZodType<readonly E[], string | undefined> {
  return z
    .string()
    .max(names.join(',').length * 2 + 16)
    .optional()
    .transform((value) =>
      value === undefined || value.trim() === ''
        ? []
        : [...new Set(value.split(',').map((name) => name.trim()))],
    )
    .pipe(z.array(z.enum(names)))
    .meta({ description: `Comma-separated, from: ${names.map((n) => `\`${n}\``).join(', ')}.` });
}

/** The most identifiers `ids` may name. */
export const IDS_FILTER_MAX = 100;

/**
 * `ids`: a comma-separated list of identifiers, for a picker that shows what was chosen. The
 * handler receives them without repetitions; they combine with the other filters.
 */
export function idsFilter(id: z.ZodString): z.ZodOptional<z.ZodType<readonly string[], string>> {
  // Optional outermost, so that the key is optional in the request as well as in the answer.
  return z
    .string()
    .max(IDS_FILTER_MAX * 64)
    .transform((value) => [...new Set(value.split(',').map((item) => item.trim()))])
    .pipe(z.array(id).min(1).max(IDS_FILTER_MAX))
    .optional()
    .meta({
      description: `Comma-separated identifiers, at most ${String(IDS_FILTER_MAX)}: only these.`,
    });
}

export const RANGE_OPERATORS = ['gte', 'gt', 'lte', 'lt'] as const;

export type RangeOperator = (typeof RANGE_OPERATORS)[number];

type RangeShape<N extends string, S extends z.ZodType> = Readonly<
  Record<`${N}[${RangeOperator}]`, z.ZodOptional<S>>
>;

/**
 * The range filter of a field, written with brackets: `createdAt[gte]=2026-01-01`. Spread it into
 * the query's shape; `rangeOf(query, 'createdAt')` reads it back.
 */
export function rangeFilter<const N extends string, S extends z.ZodType>(
  name: N,
  schema: S,
): RangeShape<N, S> {
  const shape: Partial<Record<`${N}[${RangeOperator}]`, z.ZodOptional<S>>> = {};
  for (const operator of RANGE_OPERATORS) shape[`${name}[${operator}]`] = schema.optional();
  // Verified boundary: the loop set one key per operator, as RangeShape lists them.
  return Object.freeze(shape) as RangeShape<N, S>;
}

/** The bounds a validated query gives a range filter; absent bounds are absent. */
export type Range<T> = Partial<Readonly<Record<RangeOperator, T>>>;

export function rangeOf<N extends string, T>(
  query: Readonly<Partial<Record<`${N}[${RangeOperator}]`, T | undefined>>>,
  name: N,
): Range<T> {
  const range: Partial<Record<RangeOperator, T>> = {};
  for (const operator of RANGE_OPERATORS) {
    const value = query[`${name}[${operator}]`];
    if (value !== undefined) range[operator] = value;
  }
  return range;
}

/** `q`: free-text search, where a list supports it. */
export const searchParam = z
  .string()
  .trim()
  .min(1)
  .max(SEARCH_MAX_LENGTH)
  .optional()
  .meta({ description: 'Free-text search.' });
