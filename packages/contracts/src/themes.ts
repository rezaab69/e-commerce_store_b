// Themes in the Admin API (API design §10.2; storefront §5, §12.4; THM-001 to THM-003, THM-014): the
// theme catalog, the store's library of theme instances, their global settings and template
// documents, and publishing. Settings and templates are validated against the theme's manifest:
// every problem answers 422 with its path within the request body. Changes to the published
// instance go to its working copy, created on the first change; shoppers see them once published.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { JsonPatchBody } from './json-patch.ts';
import { listOf, pageQuery } from './list.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Themes'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const ThemeId = typeIdSchema('theme');
export const ThemeInstanceId = typeIdSchema('themeInstance');

export const THEME_INSTANCE_ROLES = ['published', 'draft'] as const;

/** The longest name of a theme instance. */
export const THEME_INSTANCE_NAME_MAX = 120;

/**
 * A template's key (storefront §5): a template type with an optional alternate name, such as
 * `product` or `product.gift`, or a section group, `group.header` or `group.footer`.
 */
export const TemplateKey = z
  .string()
  .max(100)
  .regex(
    /^(?:group\.(?:header|footer)|(?:index|product|list-collections|collection|search|page|blog|article|policy|cart|password|404)(?:\.[a-z0-9]+(?:[-_][a-z0-9]+)*)?)$/,
  )
  .meta({
    description: 'A template type, an alternate such as `product.gift`, or a section group.',
  });

const SettingsObject = z.record(z.string(), z.unknown()).meta({
  description:
    'Overrides of the schema’s defaults, by setting key; a setting not named takes its default.',
});

export const TemplateDocument = z.record(z.string(), z.unknown()).meta({
  id: 'TemplateDocument',
  description:
    '`{ schemaVersion, sections, order }` (storefront §5), validated against the theme’s manifest.',
});

export const CatalogTheme = z
  .object({
    id: ThemeId,
    slug: z.string(),
    name: z.string(),
    author: z.string(),
    versions: z
      .array(z.object({ major: z.int().min(0), version: z.string() }))
      .meta({ description: 'The current version of each major version a store can install.' }),
  })
  .meta({ id: 'CatalogTheme', description: 'A theme stores can install (THM-001).' });

export const ThemeCatalog = z.object({ data: z.array(CatalogTheme) }).meta({ id: 'ThemeCatalog' });

export const ThemeInstance = z
  .object({
    id: ThemeInstanceId,
    theme: z.object({ id: ThemeId, slug: z.string(), name: z.string() }),
    major: z.int().min(0).meta({ description: 'The major version of the theme it is pinned to.' }),
    themeVersion: z.string().meta({ description: 'The version of the theme it renders with.' }),
    name: z.string(),
    role: z.enum(THEME_INSTANCE_ROLES).meta({
      description: 'Exactly one instance of a store is `published`: the one shoppers see.',
    }),
    hasUnpublishedChanges: z.boolean().meta({
      description:
        'For the published instance: whether its working copy holds changes not yet published.',
    }),
    version: z.int().positive(),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  })
  .meta({ id: 'ThemeInstance', description: 'A theme installed in the store (THM-009).' });

export const ThemeInstanceList = listOf(ThemeInstance).meta({ id: 'ThemeInstanceList' });

export const InstallThemeRequest = z
  .strictObject({
    themeId: ThemeId,
    major: z.int().min(0).optional().meta({ description: 'The newest major when omitted.' }),
    name: z.string().trim().min(1).max(THEME_INSTANCE_NAME_MAX).optional().meta({
      description: 'The theme’s name when omitted.',
    }),
  })
  .meta({ id: 'InstallThemeRequest' });

export const UpdateThemeInstanceRequest = z
  .strictObject({ name: z.string().trim().min(1).max(THEME_INSTANCE_NAME_MAX) })
  .meta({ id: 'UpdateThemeInstanceRequest' });

export const ThemeSettings = z
  .object({ settings: SettingsObject, version: z.int().positive() })
  .meta({
    id: 'ThemeSettings',
    description:
      'The global settings of an instance (THM-004): only those that differ from defaults.',
  });

export const UpdateThemeSettingsRequest = z
  .strictObject({ settings: SettingsObject })
  .meta({ id: 'UpdateThemeSettingsRequest' });

export const ThemeTemplateSummary = z
  .object({ key: TemplateKey, version: z.int().positive(), updatedAt: Timestamp })
  .meta({ id: 'ThemeTemplateSummary' });

export const ThemeTemplateList = z
  .object({ data: z.array(ThemeTemplateSummary) })
  .meta({ id: 'ThemeTemplateList', description: 'Every template of the instance, by key.' });

export const ThemeTemplate = z
  .object({
    key: TemplateKey,
    document: TemplateDocument,
    version: z.int().positive(),
    updatedAt: Timestamp,
  })
  .meta({ id: 'ThemeTemplate' });

export const ThemeManifestAnswer = z
  .object({
    manifest: z.record(z.string(), z.unknown()).meta({
      description:
        'The theme’s manifest at the version the instance renders with (storefront §2): its ' +
        'global settings with their kinds, defaults and limits, style presets, color schemes, ' +
        'sections and blocks.',
    }),
    locale: z.string().meta({ description: 'The language of `messages`.' }),
    messages: z.record(z.string(), z.unknown()).meta({
      description:
        'The theme’s text in that language: a label of the manifest, such as ' +
        '`settings.colorAccent`, is a dotted path into it; a label it does not have is text.',
    }),
  })
  .meta({
    id: 'ThemeManifestAnswer',
    description: 'What an editor needs to show a form for every setting (P3.6.3).',
  });

export const UpdateThemeTemplateRequest = z
  .strictObject({ document: TemplateDocument })
  .meta({ id: 'UpdateThemeTemplateRequest' });

export const PatchThemeSettingsRequest = z
  .strictObject({ patch: JsonPatchBody })
  .meta({ id: 'PatchThemeSettingsRequest' });

export const PatchThemeTemplateRequest = z
  .strictObject({ patch: JsonPatchBody })
  .meta({ id: 'PatchThemeTemplateRequest' });

export const ThemePreviewSession = z
  .object({
    token: z.string().meta({
      description:
        'Goes in the `preview` parameter of the store’s addresses, or in `X-Preview-Token`.',
    }),
    expiresAt: Timestamp,
  })
  .meta({
    id: 'ThemePreviewSession',
    description: 'Shows one theme with its unpublished changes.',
  });

const storeParams = z.object({ storeId: StoreId });
const instanceParams = storeParams.extend({ themeId: ThemeInstanceId });
const templateParams = instanceParams.extend({ key: TemplateKey });

const THEMES_PATH = '/admin/v1/stores/{storeId}/themes';
const ONE_THEME_PATH = `${THEMES_PATH}/{themeId}`;

const EDITS_GO_TO_THE_WORKING_COPY =
  'For the published instance, this is its working copy when it has one: changes to it are kept ' +
  'there, created on the first change, until it is published.';

export const getThemeCatalog = defineRoute({
  operationId: 'getThemeCatalog',
  surface: 'admin',
  method: 'GET',
  path: `${THEMES_PATH}/catalog`,
  summary: 'List the theme catalog',
  description: 'The themes the store can install, with the current version of each major.',
  tags,
  permission: 'themes:read',
  params: storeParams,
  responses: { 200: ThemeCatalog, 401: Problem, 403: Problem, 404: Problem },
});

export const listThemes = defineRoute({
  operationId: 'listThemes',
  surface: 'admin',
  method: 'GET',
  path: THEMES_PATH,
  summary: 'List the store’s themes',
  description: 'The library of theme instances, oldest first. Working copies are not listed.',
  tags,
  permission: 'themes:read',
  params: storeParams,
  query: z.object({ ...pageQuery }),
  responses: { 200: ThemeInstanceList, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const installTheme = defineRoute({
  operationId: 'installTheme',
  surface: 'admin',
  method: 'POST',
  path: THEMES_PATH,
  summary: 'Install a theme',
  description:
    'Adds a theme of the catalog to the library as a draft, with its default templates. Beyond ' +
    'the plan’s number of themes, 403 `plan_limit_exceeded`.',
  tags,
  permission: 'themes:write',
  audit: 'theme.installed',
  params: storeParams,
  body: InstallThemeRequest,
  responses: { 201: ThemeInstance, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const getTheme = defineRoute({
  operationId: 'getTheme',
  surface: 'admin',
  method: 'GET',
  path: ONE_THEME_PATH,
  summary: 'Get a theme',
  tags,
  permission: 'themes:read',
  versioned: true,
  params: instanceParams,
  responses: { 200: ThemeInstance, 401: Problem, 403: Problem, 404: Problem },
});

export const updateTheme = defineRoute({
  operationId: 'updateTheme',
  surface: 'admin',
  method: 'PATCH',
  path: ONE_THEME_PATH,
  summary: 'Rename a theme',
  description: 'Needs `If-Match`.',
  tags,
  permission: 'themes:write',
  audit: 'theme.renamed',
  versioned: true,
  params: instanceParams,
  body: UpdateThemeInstanceRequest,
  responses: {
    200: ThemeInstance,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(ThemeInstance),
    422: Problem,
  },
});

export const deleteTheme = defineRoute({
  operationId: 'deleteTheme',
  surface: 'admin',
  method: 'DELETE',
  path: ONE_THEME_PATH,
  summary: 'Delete a theme',
  description:
    'Needs `If-Match`. Removes a draft with its templates and history. The published theme ' +
    'cannot be deleted: 409.',
  tags,
  permission: 'themes:write',
  audit: 'theme.deleted',
  versioned: true,
  params: instanceParams,
  responses: {
    204: null,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    412: versionConflictOf(ThemeInstance),
  },
});

export const getThemeSettings = defineRoute({
  operationId: 'getThemeSettings',
  surface: 'admin',
  method: 'GET',
  path: `${ONE_THEME_PATH}/settings`,
  summary: 'Get a theme’s settings',
  description: EDITS_GO_TO_THE_WORKING_COPY,
  tags,
  permission: 'themes:read',
  versioned: true,
  params: instanceParams,
  responses: { 200: ThemeSettings, 401: Problem, 403: Problem, 404: Problem },
});

export const updateThemeSettings = defineRoute({
  operationId: 'updateThemeSettings',
  surface: 'admin',
  method: 'PUT',
  path: `${ONE_THEME_PATH}/settings`,
  summary: 'Replace a theme’s settings',
  description:
    `Needs \`If-Match\`. Every value is checked against the theme’s schema: 422 with each ` +
    `problem’s path. ${EDITS_GO_TO_THE_WORKING_COPY}`,
  tags,
  permission: 'themes:write',
  audit: 'theme.settings_updated',
  versioned: true,
  params: instanceParams,
  body: UpdateThemeSettingsRequest,
  responses: {
    200: ThemeSettings,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(ThemeSettings),
    422: Problem,
  },
});

const A_PATCH =
  'Needs `If-Match`: the version the patch was made for. The outcome is checked as a whole and ' +
  'problems are named by their path in it; an operation that cannot be applied is 422 at ' +
  '`patch[n]`, with the code `cannot_apply` or `test_failed`.';

export const patchThemeSettings = defineRoute({
  operationId: 'patchThemeSettings',
  surface: 'admin',
  method: 'PATCH',
  path: `${ONE_THEME_PATH}/settings`,
  summary: 'Change a theme’s settings',
  description: `Applies a JSON Patch to \`settings\`. ${A_PATCH} ${EDITS_GO_TO_THE_WORKING_COPY}`,
  tags,
  permission: 'themes:write',
  audit: 'theme.settings_changed',
  versioned: true,
  params: instanceParams,
  body: PatchThemeSettingsRequest,
  responses: {
    200: ThemeSettings,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(ThemeSettings),
    422: Problem,
  },
});

export const getThemeManifest = defineRoute({
  operationId: 'getThemeManifest',
  surface: 'admin',
  method: 'GET',
  path: `${ONE_THEME_PATH}/manifest`,
  summary: 'Get a theme’s manifest',
  description:
    'The schemas of the instance’s theme version, and its text in the language asked for, or in ' +
    'the theme’s own language when it has no catalog in that one.',
  tags,
  permission: 'themes:read',
  params: instanceParams,
  query: z.object({
    locale: z.string().trim().min(2).max(35).optional().meta({
      description: 'A BCP 47 tag, such as `de` or `pt-BR`; its language is used when needed.',
    }),
  }),
  responses: { 200: ThemeManifestAnswer, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const listThemeTemplates = defineRoute({
  operationId: 'listThemeTemplates',
  surface: 'admin',
  method: 'GET',
  path: `${ONE_THEME_PATH}/templates`,
  summary: 'List a theme’s templates',
  description: EDITS_GO_TO_THE_WORKING_COPY,
  tags,
  permission: 'themes:read',
  params: instanceParams,
  responses: { 200: ThemeTemplateList, 401: Problem, 403: Problem, 404: Problem },
});

export const getThemeTemplate = defineRoute({
  operationId: 'getThemeTemplate',
  surface: 'admin',
  method: 'GET',
  path: `${ONE_THEME_PATH}/templates/{key}`,
  summary: 'Get a template',
  description: EDITS_GO_TO_THE_WORKING_COPY,
  tags,
  permission: 'themes:read',
  versioned: true,
  params: templateParams,
  responses: { 200: ThemeTemplate, 401: Problem, 403: Problem, 404: Problem },
});

export const updateThemeTemplate = defineRoute({
  operationId: 'updateThemeTemplate',
  surface: 'admin',
  method: 'PUT',
  path: `${ONE_THEME_PATH}/templates/{key}`,
  summary: 'Replace a template',
  description:
    'Needs `If-Match`. The document is checked against the theme’s manifest and the limits ' +
    '(THM-014): 422 with each problem’s path, such as ' +
    '`document.sections.hero.settings.height`, and its code. ' +
    EDITS_GO_TO_THE_WORKING_COPY,
  tags,
  permission: 'themes:write',
  audit: 'theme.template_updated',
  versioned: true,
  params: templateParams,
  body: UpdateThemeTemplateRequest,
  responses: {
    200: ThemeTemplate,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(ThemeTemplate),
    422: Problem,
  },
});

export const patchThemeTemplate = defineRoute({
  operationId: 'patchThemeTemplate',
  surface: 'admin',
  method: 'PATCH',
  path: `${ONE_THEME_PATH}/templates/{key}`,
  summary: 'Change a template',
  description: `Applies a JSON Patch to \`document\`. ${A_PATCH} ${EDITS_GO_TO_THE_WORKING_COPY}`,
  tags,
  permission: 'themes:write',
  audit: 'theme.template_changed',
  versioned: true,
  params: templateParams,
  body: PatchThemeTemplateRequest,
  responses: {
    200: ThemeTemplate,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(ThemeTemplate),
    422: Problem,
  },
});

export const createThemePreviewSession = defineRoute({
  operationId: 'createThemePreviewSession',
  surface: 'admin',
  method: 'POST',
  path: `${ONE_THEME_PATH}/preview-session`,
  summary: 'Start a preview session',
  description:
    'A token with which the store’s own addresses show this theme, its unpublished changes ' +
    'included, for an hour. It is made for the caller and stored nowhere.',
  tags,
  permission: 'themes:read',
  changesNothing: true,
  idempotency: 'never',
  params: instanceParams,
  responses: { 200: ThemePreviewSession, 401: Problem, 403: Problem, 404: Problem },
});

export const publishTheme = defineRoute({
  operationId: 'publishTheme',
  surface: 'admin',
  method: 'POST',
  path: `${ONE_THEME_PATH}/publish`,
  summary: 'Publish a theme',
  description:
    'For a draft: it becomes the published theme, and the one published before becomes a draft. ' +
    'For the published theme: its working copy replaces it, and is removed. In one transaction, ' +
    'with a revision recorded and `theme.published` sent. Nothing to publish answers 409; a ' +
    'template or setting no longer valid against the theme answers 422 with its path.',
  tags,
  permission: 'themes:publish',
  audit: 'theme.published',
  params: instanceParams,
  responses: {
    200: ThemeInstance,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const THEME_ROUTES = Object.freeze([
  getThemeCatalog,
  listThemes,
  installTheme,
  getTheme,
  updateTheme,
  deleteTheme,
  getThemeSettings,
  updateThemeSettings,
  patchThemeSettings,
  getThemeManifest,
  listThemeTemplates,
  getThemeTemplate,
  updateThemeTemplate,
  patchThemeTemplate,
  createThemePreviewSession,
  publishTheme,
] as const);
