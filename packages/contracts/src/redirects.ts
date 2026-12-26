// Redirects in the Admin API (API design §10.2; CNT-004): where an address that no longer exists
// leads, permanently. The platform makes one whenever the handle of a product, collection, page, blog
// or article changes; the merchant adds others by hand or from a CSV file. An address that shows
// something is never redirected: the page comes first.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery, searchParam } from './list.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Redirects'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const RedirectId = typeIdSchema('redirect');

export const REDIRECT_PATH_MAX_LENGTH = 1_024;
/** The most redirects one import may hold, and of one store. */
export const REDIRECT_IMPORT_ROWS_MAX = 5_000;
export const REDIRECTS_MAX = 100_000;
const REDIRECT_CSV_MAX_LENGTH = 1_000_000;

export const Redirect = z
  .object({
    id: RedirectId,
    from: z.string().meta({
      description:
        'The old address: a path of the store as shoppers read it, in lower case, without a query.',
    }),
    to: z.string().meta({ description: 'A path of the store, or an `https` address elsewhere.' }),
    kind: z.enum(['auto', 'manual']).meta({
      description: '`auto`: made by the platform when a handle changed.',
    }),
    createdAt: Timestamp,
  })
  .meta({ id: 'Redirect', description: 'A permanent redirect (CNT-004).' });

const address = z.string().trim().min(1).max(REDIRECT_PATH_MAX_LENGTH);

export const CreateRedirectRequest = z
  .strictObject({ from: address, to: address })
  .meta({ id: 'CreateRedirectRequest' });

export const ImportRedirectsRequest = z
  .strictObject({
    csv: z
      .string()
      .max(REDIRECT_CSV_MAX_LENGTH)
      .meta({
        description:
          `Two columns, the old address and the new one, at most ` +
          `${String(REDIRECT_IMPORT_ROWS_MAX)} rows. A first row of \`from,to\` is taken as headings.`,
      }),
  })
  .meta({ id: 'ImportRedirectsRequest' });

export const RedirectImport = z
  .object({
    created: z.int().nonnegative(),
    updated: z.int().nonnegative().meta({ description: 'Whose old address had one already.' }),
    problems: z
      .array(z.object({ line: z.int().positive(), code: z.string(), message: z.string() }))
      .meta({ description: 'The rows left out, by their line in the file.' }),
  })
  .meta({ id: 'RedirectImport' });

const storeParams = z.object({ storeId: StoreId });
const REDIRECTS_PATH = '/admin/v1/stores/{storeId}/redirects';
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const listRedirects = defineRoute({
  operationId: 'listRedirects',
  surface: 'admin',
  method: 'GET',
  path: REDIRECTS_PATH,
  summary: 'List redirects',
  description: 'By the old address.',
  tags,
  permission: 'content:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    q: searchParam.meta({ description: 'Part of either address.' }),
  }),
  responses: { 200: listOf(Redirect).meta({ id: 'RedirectList' }), ...refusals, 422: Problem },
});

export const createRedirect = defineRoute({
  operationId: 'createRedirect',
  surface: 'admin',
  method: 'POST',
  path: REDIRECTS_PATH,
  summary: 'Create a redirect',
  description:
    'An old address that has one already answers 409; one that would lead to itself, 422.',
  tags,
  permission: 'content:write',
  audit: 'redirect.created',
  params: storeParams,
  body: CreateRedirectRequest,
  responses: { 201: Redirect, ...refusals, 409: Problem, 422: Problem },
});

export const deleteRedirect = defineRoute({
  operationId: 'deleteRedirect',
  surface: 'admin',
  method: 'DELETE',
  path: `${REDIRECTS_PATH}/{redirectId}`,
  summary: 'Delete a redirect',
  tags,
  permission: 'content:write',
  audit: 'redirect.deleted',
  params: storeParams.extend({ redirectId: RedirectId }),
  responses: { 204: null, ...refusals },
});

export const importRedirects = defineRoute({
  operationId: 'importRedirects',
  surface: 'admin',
  method: 'POST',
  path: `${REDIRECTS_PATH}/import`,
  summary: 'Import redirects',
  description:
    'Adds the redirects of a CSV file and replaces those whose old address has one. Rows that ' +
    'cannot be used are left out and named; the others are kept.',
  tags,
  permission: 'content:write',
  audit: 'redirect.imported',
  params: storeParams,
  body: ImportRedirectsRequest,
  responses: { 200: RedirectImport, ...refusals, 409: Problem, 422: Problem },
});

export const REDIRECT_ROUTES = Object.freeze([
  listRedirects,
  createRedirect,
  deleteRedirect,
  importRedirects,
] as const);
