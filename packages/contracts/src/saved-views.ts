// Saved views of the admin's lists (P8.7.5): a search, filters and a sort under a name. They are the
// team's: whoever may see a list sees its views and may add one; the person who saved a view, or
// somebody who may manage the store, deletes it.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Saved views'];

export const SAVED_VIEW_LISTS = ['products', 'orders', 'customers'] as const;
export const SAVED_VIEW_NAME_MAX = 60;
/** How many views each list of a store may have. */
export const SAVED_VIEWS_MAX = 30;
const VIEW_FIELDS_MAX = 20;

const SavedViewId = typeIdSchema('savedView');

const ViewQuery = z
  .record(z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,39}$/), z.string().min(1).max(255))
  .refine((query) => Object.keys(query).length <= VIEW_FIELDS_MAX, {
    error: `At most ${String(VIEW_FIELDS_MAX)} fields.`,
  })
  .meta({ description: 'The search of the list’s address in the admin, without its page.' });

export const SavedView = z
  .object({
    id: SavedViewId,
    list: z.enum(SAVED_VIEW_LISTS),
    name: z.string(),
    query: ViewQuery,
    deletable: z.boolean().meta({ description: 'Whether the caller may delete it.' }),
    createdAt: z.iso.datetime({ offset: false, precision: 3 }),
  })
  .meta({ id: 'SavedView' });

const storeParams = z.object({ storeId: StoreId });
const VIEWS_PATH = '/admin/v1/stores/{storeId}/saved-views';

export const listSavedViews = defineRoute({
  operationId: 'listSavedViews',
  surface: 'admin',
  method: 'GET',
  path: VIEWS_PATH,
  summary: 'List the saved views of a list',
  description: 'By name. Needs the permission to read what the list shows, too.',
  tags,
  permission: 'store:read',
  params: storeParams,
  query: z.object({ list: z.enum(SAVED_VIEW_LISTS) }),
  responses: {
    200: z.object({ data: z.array(SavedView) }).meta({ id: 'SavedViewList' }),
    401: Problem,
    403: Problem,
    404: Problem,
    422: Problem,
  },
});

export const createSavedView = defineRoute({
  operationId: 'createSavedView',
  surface: 'admin',
  method: 'POST',
  path: VIEWS_PATH,
  summary: 'Save a view of a list',
  description:
    'Everybody who may see the list sees it. 409 for a name the list has, case aside, and beyond ' +
    `${String(SAVED_VIEWS_MAX)} views.`,
  tags,
  permission: 'store:read',
  audit: 'saved_view.created',
  params: storeParams,
  body: z
    .strictObject({
      list: z.enum(SAVED_VIEW_LISTS),
      name: z.string().trim().min(1).max(SAVED_VIEW_NAME_MAX),
      query: ViewQuery,
    })
    .meta({ id: 'CreateSavedViewRequest' }),
  responses: {
    201: SavedView,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const deleteSavedView = defineRoute({
  operationId: 'deleteSavedView',
  surface: 'admin',
  method: 'DELETE',
  path: `${VIEWS_PATH}/{savedViewId}`,
  summary: 'Delete a saved view',
  description: 'By the person who saved it, or with `store:manage`; 403 for others.',
  tags,
  permission: 'store:read',
  audit: 'saved_view.deleted',
  params: storeParams.extend({ savedViewId: SavedViewId }),
  responses: { 204: null, 401: Problem, 403: Problem, 404: Problem },
});

export const SAVED_VIEW_ROUTES = Object.freeze([
  listSavedViews,
  createSavedView,
  deleteSavedView,
] as const);
