// A theme with two majors for integration tests (THM-015). The platform's own themes have one each,
// so the catalog of a running API is given this one beside them.
import type { INestApplicationContext } from '@nestjs/common';
import { encodeTypeId, ID_PREFIXES, invariant } from '@sb/core';
import { BASE_THEME } from '@sb/theme-base/package';
import type { ThemeInstanceData, ThemePackage } from '@sb/theme-sdk/document';
import { vi } from 'vitest';

import { PostgresThemeCatalog } from '../src/modules/themes/infrastructure/theme-catalog.ts';
import { CLOCK, DATABASE } from '../src/runtime/tokens.ts';

const SLUG = 'updatable';

const { colorAccent, ...otherSettings } = BASE_THEME.manifest.settings;
if (colorAccent === undefined) throw new Error('The base theme has an accent color');

const FIRST: ThemePackage = {
  ...BASE_THEME,
  slug: SLUG,
  name: 'Updatable',
  manifest: { ...BASE_THEME.manifest, name: SLUG },
};

/** Its second major calls the accent color `colorBrand`. */
const SECOND: ThemePackage = {
  ...FIRST,
  manifest: {
    ...FIRST.manifest,
    version: '2.0.0',
    major: 2,
    settings: { ...otherSettings, colorBrand: colorAccent },
    stylePresets: [],
    migrations: [2],
  },
  migrations: {
    2: ({ settings, templates }: ThemeInstanceData): ThemeInstanceData => {
      const { colorAccent: color, ...rest } = settings;
      return { settings: color === undefined ? rest : { ...rest, colorBrand: color }, templates };
    },
  },
};

/** Has `api` ship the theme with two majors too; gives its identifier in the catalog. */
export const shipUpdatableTheme = (api: INestApplicationContext): Promise<string> =>
  shipTheme(api, [FIRST, SECOND]);

/** Has `api` ship one more theme, in each of its majors; gives its identifier in the catalog. */
export async function shipTheme(
  api: INestApplicationContext,
  packages: readonly ThemePackage[],
): Promise<string> {
  const shipped = api.get(PostgresThemeCatalog, { strict: false });
  const more = new PostgresThemeCatalog(
    api.get(DATABASE, { strict: false }),
    api.get(CLOCK, { strict: false }),
    { packages },
  );
  const [added] = await more.sync();
  invariant(added !== undefined, 'The catalog has the theme it was given');
  vi.spyOn(shipped, 'sync').mockResolvedValue([...(await shipped.sync()), added]);
  return encodeTypeId(ID_PREFIXES.theme, added.id);
}
