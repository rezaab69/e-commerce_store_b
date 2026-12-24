// What the admin reads of a theme's manifest: its sections, blocks and settings, with their text in
// the admin's language.
import { ManifestSettings, ManifestStructure } from '@sb/contracts';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useLocale } from 'use-intl';

import { type AdminApi, type ThemeManifestAnswer, themeManifestQuery } from '../api.ts';

export interface ThemeText {
  readonly manifest: ManifestStructure;
  /** The theme's own settings and color schemes. */
  readonly theme: ManifestSettings;
  readonly messages: Readonly<Record<string, unknown>>;
}

/** The theme's text: `undefined` until it has loaded, `null` when this admin cannot read it. */
export function useThemeText(
  api: AdminApi,
  storeId: string,
  themeId: string,
): { readonly query: UseQueryResult<ThemeManifestAnswer>; readonly text?: ThemeText | null } {
  const query = useQuery(themeManifestQuery(api, storeId, themeId, useLocale()));
  const { data } = query;
  const text = useMemo((): ThemeText | null | undefined => {
    if (data === undefined) return undefined;
    const manifest = ManifestStructure.safeParse(data.manifest);
    const theme = ManifestSettings.safeParse(data.manifest);
    return manifest.success && theme.success
      ? { manifest: manifest.data, theme: theme.data, messages: data.messages }
      : null;
  }, [data]);
  return text === undefined ? { query } : { query, text };
}
