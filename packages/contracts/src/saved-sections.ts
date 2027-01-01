// Saved sections (P5-WP11; THM-018): sections a merchant made, kept under a name to be put into any
// page of any theme of the store that has their types. Using one copies it: neither the saved one
// nor a page changes with the other. They are the team's, as saved views are.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Themes'];

export const SAVED_SECTION_NAME_MAX = 80;
/** How many a store may keep. */
export const SAVED_SECTIONS_MAX = 100;
/** How many sections are saved as one: all of a page. */
export const SAVED_SECTION_ITEMS_MAX = 25;
/** The most that one takes as JSON, in characters. */
export const SAVED_SECTION_SIZE_MAX = 200_000;

const SavedSectionId = typeIdSchema('savedSection');

const Sections = z
  .array(z.record(z.string(), z.unknown()))
  .min(1)
  .max(SAVED_SECTION_ITEMS_MAX)
  .meta({
    description:
      'Sections as a template document holds them (`type`, `settings`, `style`, `blocks`, ' +
      '`blockOrder`), in order. They are checked against a theme when they are put into it.',
  });

const Name = z.string().trim().min(1).max(SAVED_SECTION_NAME_MAX);

export const SavedSection = z
  .object({
    id: SavedSectionId,
    name: z.string(),
    themeSlug: z.string().meta({ description: 'The theme they were made in.' }),
    sections: Sections,
    createdAt: z.iso.datetime({ offset: false, precision: 3 }),
  })
  .meta({ id: 'SavedSection', description: 'Sections kept to be used again (THM-018).' });

const storeParams = z.object({ storeId: StoreId });
const oneParams = storeParams.extend({ savedSectionId: SavedSectionId });
const SAVED_SECTIONS_PATH = '/admin/v1/stores/{storeId}/saved-sections';

export const listSavedSections = defineRoute({
  operationId: 'listSavedSections',
  surface: 'admin',
  method: 'GET',
  path: SAVED_SECTIONS_PATH,
  summary: 'List the saved sections',
  description: 'All of them, by name.',
  tags,
  permission: 'themes:read',
  params: storeParams,
  responses: {
    200: z.object({ data: z.array(SavedSection) }).meta({ id: 'SavedSectionList' }),
    401: Problem,
    403: Problem,
    404: Problem,
  },
});

export const createSavedSection = defineRoute({
  operationId: 'createSavedSection',
  surface: 'admin',
  method: 'POST',
  path: SAVED_SECTIONS_PATH,
  summary: 'Save sections to use again',
  description:
    'One section, or several that belong together. 409 for a name that is taken, case aside, and ' +
    `beyond ${String(SAVED_SECTIONS_MAX)}.`,
  tags,
  permission: 'themes:write',
  audit: 'saved_section.created',
  params: storeParams,
  body: z
    .strictObject({
      name: Name,
      themeSlug: z
        .string()
        .max(100)
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      sections: Sections,
    })
    .meta({ id: 'CreateSavedSectionRequest' }),
  responses: {
    201: SavedSection,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const renameSavedSection = defineRoute({
  operationId: 'renameSavedSection',
  surface: 'admin',
  method: 'PATCH',
  path: `${SAVED_SECTIONS_PATH}/{savedSectionId}`,
  summary: 'Rename a saved section',
  description: '409 for a name that is taken, case aside.',
  tags,
  permission: 'themes:write',
  audit: 'saved_section.renamed',
  params: oneParams,
  body: z.strictObject({ name: Name }).meta({ id: 'RenameSavedSectionRequest' }),
  responses: {
    200: SavedSection,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const deleteSavedSection = defineRoute({
  operationId: 'deleteSavedSection',
  surface: 'admin',
  method: 'DELETE',
  path: `${SAVED_SECTIONS_PATH}/{savedSectionId}`,
  summary: 'Delete a saved section',
  description: 'Pages it was put into keep their copies.',
  tags,
  permission: 'themes:write',
  audit: 'saved_section.deleted',
  params: oneParams,
  responses: { 204: null, 401: Problem, 403: Problem, 404: Problem },
});

export const SAVED_SECTION_ROUTES = Object.freeze([
  listSavedSections,
  createSavedSection,
  renameSavedSection,
  deleteSavedSection,
] as const);
