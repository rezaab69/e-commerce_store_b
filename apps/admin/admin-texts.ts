// One catalog holds the texts of the admin, of stores, of emails and more. The admin shows only some
// groups of it, so its build leaves the others out of the first script (NFR-PERF-05).
// src/admin-texts.test.ts fails when a screen names a group that is not kept.
import type { Plugin } from 'vite';

const CATALOGS = /\/packages\/i18n\/src\/messages\/[a-z]+\.json(?:\?editor)?$/;

export const ADMIN_TEXT_GROUPS: readonly string[] = ['address', 'admin', 'ui'];

/**
 * The texts of `admin.editor` that pages outside the visual editor show too, such as what publishing
 * changes. The others are the longest of any screen and come with the editor
 * (`src/i18n/editor-texts.tsx`), from the same catalog under `?editor`.
 */
export const SHARED_EDITOR_TEXTS: readonly string[] = [
  'alternate',
  'footerGroup',
  'headerGroup',
  'templates',
  'themeSettings',
];

type Group = Readonly<Record<string, unknown>>;

const pick = (group: Group, keeps: (key: string) => boolean): Group =>
  Object.fromEntries(Object.entries(group).filter(([key]) => keeps(key)));

const editorOf = (catalog: string): Group =>
  (JSON.parse(catalog) as { readonly admin: { readonly editor: Group } }).admin.editor;

/** A catalog with what only the editor names. */
export function editorTexts(catalog: string): string {
  return JSON.stringify(pick(editorOf(catalog), (key) => !SHARED_EDITOR_TEXTS.includes(key)));
}

/** A catalog with the admin's groups alone, without what comes with the editor. */
export function adminTexts(catalog: string): string {
  const groups = pick(JSON.parse(catalog) as Group, (key) => ADMIN_TEXT_GROUPS.includes(key));
  const editor = pick(editorOf(catalog), (key) => SHARED_EDITOR_TEXTS.includes(key));
  return JSON.stringify({ ...groups, admin: { ...(groups.admin as Group), editor } });
}

export function onlyAdminTexts(): Plugin {
  return {
    name: 'sb:admin-texts',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      if (!CATALOGS.test(id)) return null;
      if (!id.endsWith('?editor')) return { code: adminTexts(code), map: null };
      // With a query, the bundler does not take it for JSON by its name.
      return { code: `export default ${editorTexts(code)};`, map: null, moduleType: 'js' };
    },
  };
}
