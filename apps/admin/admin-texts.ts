// One catalog holds the texts of the admin, of stores, of emails and more. The admin shows only some
// groups of it, so its build leaves the others out of the first script (NFR-PERF-05).
// src/admin-texts.test.ts fails when a screen names a group that is not kept.
import type { Plugin } from 'vite';

const CATALOGS = /\/packages\/i18n\/src\/messages\/[a-z]+\.json$/;

export const ADMIN_TEXT_GROUPS: readonly string[] = ['address', 'admin', 'ui'];

/** A catalog with the admin's groups alone. */
export function adminTexts(catalog: string): string {
  const groups = Object.entries(JSON.parse(catalog) as Readonly<Record<string, unknown>>);
  return JSON.stringify(
    Object.fromEntries(groups.filter(([group]) => ADMIN_TEXT_GROUPS.includes(group))),
  );
}

export function onlyAdminTexts(): Plugin {
  return {
    name: 'sb:admin-texts',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      return CATALOGS.test(id) ? { code: adminTexts(code), map: null } : null;
    },
  };
}
