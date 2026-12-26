// What the admin reads of a theme's manifest: its sections, blocks and settings, with their text in
// the admin's language.
import { ManifestSettings, ManifestStructure } from '@sb/contracts';
import { translatePresets } from '@sb/theme-sdk/document';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useLocale } from 'use-intl';

import { type AdminApi, type ThemeManifestAnswer, themeManifestQuery } from '../api.ts';
import { labelOf } from './settings-values.ts';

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
    if (!manifest.success || !theme.success) return null;
    const { messages } = data;
    return {
      // What is added from a preset begins with text the merchant can read (THM-013).
      manifest: translatePresets(manifest.data, (key) => {
        const label = labelOf(messages, key);
        return label === key ? null : label;
      }),
      theme: theme.data,
      messages,
    };
  }, [data]);
  return text === undefined ? { query } : { query, text };
}
